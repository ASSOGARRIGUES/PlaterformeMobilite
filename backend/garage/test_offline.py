"""Envois de la saisie hors ligne d'une fiche de contrôle (story 6.1, lot A) : clé d'idempotence, refus 409, saisie la plus
récente (D5). La concurrence réelle (deux requêtes simultanées, `select_for_update`) se vérifie sur PostgreSQL : SQLite
ignore le verrou ; ici, la course est simulée."""
import datetime
import shutil
import tempfile
import uuid
from io import StringIO
from unittest import mock

from django.core.management import call_command
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APITestCase

from .models import GaragePhoto, IdempotentRequest, InspectionDamage, InspectionSheet, InspectionTask
from . import tests as garage_tests

MEDIA_ROOT = tempfile.mkdtemp()


@override_settings(MEDIA_ROOT=MEDIA_ROOT, MEDIA_X_ACCEL=False)
class OfflineSendTestCase(APITestCase):
    # Mêmes données que les tests de la fiche de contrôle, sans en hériter les tests
    IMAGE_B64 = garage_tests.InspectionSheetAPITestCase.IMAGE_B64
    _url = garage_tests.InspectionSheetAPITestCase._url
    _open_sheet = garage_tests.InspectionSheetAPITestCase._open_sheet
    _validated_sheet = garage_tests.InspectionSheetAPITestCase._validated_sheet

    @classmethod
    def tearDownClass(cls):
        super().tearDownClass()
        shutil.rmtree(MEDIA_ROOT, ignore_errors=True)

    def setUp(self):
        garage_tests.InspectionSheetAPITestCase.setUp(self)
        self.sheet = self._open_sheet()

    # ── helpers ──

    def _send(self, method, suffix='', data=None, key=None, sheet=None):
        key = key or uuid.uuid4()
        call = getattr(self.client, method)
        return call(self._url(sheet or self.sheet, suffix), data or {}, format='json', HTTP_IDEMPOTENCY_KEY=str(key))

    @staticmethod
    def _at(minutes):
        return (timezone.now() - datetime.timedelta(minutes=minutes)).isoformat()

    def _photos(self, item):
        return GaragePhoto.objects.filter(object_id=item.pk, content_type__model=type(item).__name__.lower()).count()

    # ── une seule fois ──

    def test_patch_replayed_returns_first_result(self):
        key = uuid.uuid4()
        first = self._send('patch', data={'start_mileage': 10500, 'current_step': 2}, key=key)
        self.assertEqual(first.status_code, 200, first.data)
        self.assertEqual(first.data['ignored_fields'], [])
        self.assertIn('damages', first.data)  # fiche complète
        # Changé depuis par un autre envoi : le rejeu renvoie la fiche telle qu'elle est, sans réappliquer
        self._send('patch', data={'start_mileage': 10600})
        again = self._send('patch', data={'start_mileage': 10500}, key=key)
        self.assertEqual(again.status_code, 200)
        self.sheet.refresh_from_db()
        self.assertEqual(self.sheet.start_mileage, 10600)
        self.assertEqual(IdempotentRequest.objects.filter(key=key).count(), 1)

    def test_damage_created_once_with_its_photo_once(self):
        key = uuid.uuid4()
        first = self._send('post', 'damages/', {'description': 'Rayure'}, key=key)
        second = self._send('post', 'damages/', {'description': 'Rayure'}, key=key)
        self.assertEqual((first.status_code, second.status_code), (201, 201))
        self.assertEqual(first.data['id'], second.data['id'])
        self.assertEqual(InspectionDamage.objects.filter(sheet=self.sheet).count(), 1)
        damage = InspectionDamage.objects.get()
        photo_key = uuid.uuid4()
        for _ in range(2):
            response = self._send('patch', f'damages/{damage.id}/', {'add_photos': [self.IMAGE_B64]}, key=photo_key)
            self.assertEqual(response.status_code, 200, response.data)
            self.assertEqual(len(response.data['photos']), 1)
        self.assertEqual(self._photos(damage), 1)

    def test_task_created_once_and_delete_replayed(self):
        key = uuid.uuid4()
        for _ in range(2):
            response = self._send('post', 'tasks/', {'catalog_task': self.oil.id}, key=key)
            self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(InspectionTask.objects.filter(sheet=self.sheet).count(), 1)
        task = InspectionTask.objects.get()
        delete_key = uuid.uuid4()
        self.assertEqual(self._send('delete', f'tasks/{task.id}/', key=delete_key).status_code, 204)
        self.assertEqual(self._send('delete', f'tasks/{task.id}/', key=delete_key).status_code, 204)
        # Autre clé : l'objet n'existe plus (l'envoi le prend pour un succès)
        self.assertEqual(self._send('delete', f'tasks/{task.id}/').status_code, 404)

    def test_replay_of_deleted_object_is_404(self):
        key = uuid.uuid4()
        damage_id = self._send('post', 'damages/', {'description': 'Rayure'}, key=key).data['id']
        InspectionDamage.objects.filter(pk=damage_id).delete()
        self.assertEqual(self._send('post', 'damages/', {'description': 'Rayure'}, key=key).status_code, 404)

    def test_no_url_nor_body_kept(self):
        key = uuid.uuid4()
        self._send('post', 'damages/', {'description': 'Rayure', 'photos': [self.IMAGE_B64]}, key=key)
        row = IdempotentRequest.objects.get(key=key)
        self.assertEqual((row.kind, row.status_code, row.user_id), ('damage', 201, self.garagiste.id))
        self.assertEqual({f.name for f in IdempotentRequest._meta.fields},
                         {'id', 'user', 'key', 'kind', 'object_id', 'status_code', 'ignored_fields', 'created_at'})
        self.assertEqual(row.ignored_fields, [])  # des noms de champs seulement, jamais de valeurs

    def test_refused_request_keeps_no_key(self):
        key = uuid.uuid4()
        refused = self._send('patch', data={'start_mileage': 9000}, key=key)
        self.assertEqual(refused.status_code, 400)
        self.assertIn('start_mileage', refused.data)
        self.assertFalse(IdempotentRequest.objects.filter(key=key).exists())
        # Même clé, saisie corrigée : traitée comme nouvelle (l'envoi change de clé, mais rien ne casse sinon)
        self.assertEqual(self._send('patch', data={'start_mileage': 10200}, key=key).status_code, 200)

    def test_same_key_for_two_users(self):
        key = uuid.uuid4()
        self._send('post', 'damages/', {'description': 'A'}, key=key)
        other = self._open_sheet(vehicle=self.vehicle_b)
        self.client.force_authenticate(user=self.responsable_like())
        response = self._send('post', 'damages/', {'description': 'B'}, key=key, sheet=other)
        self.assertEqual(response.status_code, 201)
        self.assertEqual(InspectionDamage.objects.count(), 2)

    def responsable_like(self):
        from django.contrib.auth.models import Group
        from django.contrib.auth import get_user_model
        user = get_user_model().objects.create_user(username='g2@test.com', email='g2@test.com', password='pass',
                                                     phone='0600000029')
        user.actions.set([self.action_a, self.action_b])
        user.current_action = self.action_b
        user.save()
        user.groups.add(Group.objects.get(name='Garagiste'))
        return user

    def test_malformed_key(self):
        response = self.client.patch(self._url(self.sheet), {'start_mileage': 10500}, format='json',
                                     HTTP_IDEMPOTENCY_KEY='pas-un-uuid')
        self.assertEqual(response.status_code, 400)
        self.assertIn('idempotency_key', response.data)

    def test_concurrent_same_key_reads_first_result(self):
        """Seconde requête avec la même clé arrivée pendant la première : l'insertion échoue sur la contrainte unique,
        puis la réponse de la première est relue (course simulée : la première lecture ne voit pas encore la clé)."""
        key = uuid.uuid4()
        first = self._send('post', 'damages/', {'description': 'Rayure'}, key=key)
        from . import idempotency
        real = idempotency._replayed
        calls = []

        def first_read_misses(request, key_, replay):
            calls.append(key_)
            return None if len(calls) == 1 else real(request, key_, replay)
        with mock.patch.object(idempotency, '_replayed', side_effect=first_read_misses):
            second = self._send('post', 'damages/', {'description': 'Rayure'}, key=key)
        self.assertEqual(len(calls), 2)
        self.assertEqual(second.status_code, 201)
        self.assertEqual(second.data['id'], first.data['id'])
        self.assertEqual(InspectionDamage.objects.count(), 1)

    # ── fiche qui n'accepte plus de saisies ──

    def test_replay_accepted_after_validation_new_request_refused(self):
        key = uuid.uuid4()
        self._send('post', 'damages/', {'description': 'Rayure'}, key=key)
        InspectionSheet.objects.filter(pk=self.sheet.pk).update(
            status='validated', start_mileage=10500, start_date=datetime.date.today(), validated_at=timezone.now())
        self.assertEqual(self._send('post', 'damages/', {'description': 'Rayure'}, key=key).status_code, 201)
        refused = self._send('post', 'damages/', {'description': 'Autre'})
        self.assertEqual(refused.status_code, 409)
        self.assertEqual(refused.data['code'], 'sheet_validated')
        self.assertEqual(self._send('patch', data={'lights_notes': 'x'}).data['code'], 'sheet_validated')
        self.assertEqual(InspectionDamage.objects.count(), 1)

    def test_expired_sheet_refused(self):
        expired = self._open_sheet(vehicle=self.vehicle_b, hours_old=25)
        response = self._send('patch', data={'start_mileage': 6000}, sheet=expired)
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.data['code'], 'sheet_expired')
        self.assertTrue(response.data['message'])

    def test_validated_sheet_edit_without_key_unchanged(self):
        sheet = self._validated_sheet(vehicle=self.vehicle_b, start_mileage=5500, validated_at=timezone.now())
        response = self.client.patch(self._url(sheet), {'lights_notes': 'Feu arrière'}, format='json')
        self.assertEqual(response.status_code, 200)
        sheet.refresh_from_db()
        self.assertEqual(sheet.lights_notes, 'Feu arrière')
        self.assertIn('lights_notes', sheet.written_at)  # heure du serveur

    def test_deleted_sheet_is_404(self):
        sheet_id = self.sheet.id
        self.sheet.delete()
        response = self.client.patch(f'/api/garage/inspection/{sheet_id}/', {'start_mileage': 10500}, format='json',
                                     HTTP_IDEMPOTENCY_KEY=str(uuid.uuid4()))
        self.assertEqual(response.status_code, 404)

    # ── saisie la plus récente (D5) ──

    def test_older_write_ignored_newer_accepted(self):
        self._send('patch', data={'start_mileage': 10800, 'written_at': {'start_mileage': self._at(5)}})
        late = self._send('patch', data={'start_mileage': 10500, 'oil_ok': True,
                                         'written_at': {'start_mileage': self._at(10), 'oil_ok': self._at(10)}})
        self.assertEqual(late.status_code, 200)
        self.assertEqual(late.data['ignored_fields'], ['start_mileage'])
        self.assertEqual(late.data['start_mileage'], 10800)
        self.assertTrue(late.data['oil_ok'])
        newer = self._send('patch', data={'start_mileage': 10900, 'written_at': {'start_mileage': self._at(1)}})
        self.assertEqual(newer.data['ignored_fields'], [])
        self.assertEqual(newer.data['start_mileage'], 10900)

    def test_replay_keeps_ignored_fields(self):
        """Réponse perdue d'un envoi dont un champ a été ignoré : le rejeu le dit encore (revue de code)."""
        self._send('patch', data={'start_mileage': 10800, 'written_at': {'start_mileage': self._at(5)}})
        key = uuid.uuid4()
        body = {'start_mileage': 10500, 'written_at': {'start_mileage': self._at(10)}}
        self.assertEqual(self._send('patch', data=body, key=key).data['ignored_fields'], ['start_mileage'])
        again = self._send('patch', data=body, key=key)
        self.assertEqual(again.data['ignored_fields'], ['start_mileage'])
        self.assertEqual(again.data['start_mileage'], 10800)

    def test_unreadable_times_do_not_fail(self):
        """Heure sans fuseau ou date impossible : jamais une erreur 500, renvoyée sans fin (revue de code)."""
        for when in ('2026-12-28T10:00:00', '2026-02-30T10:00:00Z', 'pas une date'):
            response = self._send('patch', data={'oil_ok': True, 'written_at': {'oil_ok': when}})
            self.assertEqual(response.status_code, 200, (when, response.data))

    def test_body_not_an_object_is_400(self):
        response = self.client.patch(self._url(self.sheet), [1, 2], format='json', HTTP_IDEMPOTENCY_KEY=str(uuid.uuid4()))
        self.assertEqual(response.status_code, 400)

    def test_ignored_field_is_not_validated(self):
        """Une valeur ancienne n'est pas refusée (400) : elle est ignorée, l'envoi ne boucle pas."""
        self._send('patch', data={'start_mileage': 10800, 'written_at': {'start_mileage': self._at(5)}})
        late = self._send('patch', data={'start_mileage': 9000, 'written_at': {'start_mileage': self._at(10)}})
        self.assertEqual(late.status_code, 200)
        self.assertEqual(late.data['ignored_fields'], ['start_mileage'])

    def test_all_wear_counts_as_one_field(self):
        self._send('patch', data={'wear_measurements': [{'catalog_task': self.brakes.id, 'level': 4}],
                                  'written_at': {'wear_measurements': self._at(2)}})
        late = self._send('patch', data={'wear_measurements': [{'catalog_task': self.tires.id, 'level': 9}],
                                         'written_at': {'wear_measurements': self._at(20)}})
        self.assertEqual(late.data['ignored_fields'], ['wear_measurements'])
        self.assertEqual([(m['catalog_task'], m['level']) for m in late.data['wear_measurements']], [(self.brakes.id, 4)])

    def test_future_time_clamped_to_now(self):
        future = (timezone.now() + datetime.timedelta(days=1)).isoformat()
        self._send('patch', data={'start_mileage': 10800, 'written_at': {'start_mileage': future}})
        self.sheet.refresh_from_db()
        stored = datetime.datetime.fromisoformat(self.sheet.written_at['start_mileage'])
        self.assertLessEqual(stored, timezone.now())
        # Une saisie faite juste après, à l'heure juste, n'est donc pas ignorée
        response = self._send('patch', data={'start_mileage': 10900, 'written_at': {'start_mileage': timezone.now().isoformat()}})
        self.assertEqual(response.data['ignored_fields'], [])

    def test_time_compared_as_datetime_not_text(self):
        """« Z » (JavaScript) et « +00:00 » (Python) : comparés en date et heure."""
        self._send('patch', data={'start_mileage': 10800,
                                  'written_at': {'start_mileage': '2026-01-01T10:00:00+00:00'}})
        response = self._send('patch', data={'start_mileage': 10900,
                                             'written_at': {'start_mileage': '2026-01-01T10:00:01.000Z'}})
        self.assertEqual(response.data['ignored_fields'], [])

    def test_damage_text_newest_wins_photos_always_applied(self):
        damage = InspectionDamage.objects.get(pk=self._send(
            'post', 'damages/', {'description': 'A', 'written_at': {'description': self._at(40)}}).data['id'])
        self._send('patch', f'damages/{damage.id}/', {'description': 'Récent', 'written_at': {'description': self._at(1)}})
        late = self._send('patch', f'damages/{damage.id}/', {
            'description': 'Ancien', 'add_photos': [self.IMAGE_B64], 'written_at': {'description': self._at(30)},
        })
        self.assertEqual(late.status_code, 200)
        self.assertEqual(late.data['ignored_fields'], ['description'])
        self.assertEqual(late.data['description'], 'Récent')
        self.assertEqual(len(late.data['photos']), 1)

    def test_online_edit_writes_server_time(self):
        """Requête sans clé : l'heure du serveur, et une saisie hors ligne plus ancienne arrivée ensuite est ignorée."""
        self.client.patch(self._url(self.sheet), {'oil_ok': False}, format='json')
        self.sheet.refresh_from_db()
        self.assertIn('oil_ok', self.sheet.written_at)
        late = self._send('patch', data={'oil_ok': True, 'written_at': {'oil_ok': self._at(5)}})
        self.assertEqual(late.data['ignored_fields'], ['oil_ok'])

    # ── purge ──

    def test_daily_check_purges_old_keys(self):
        old = IdempotentRequest.objects.create(user=self.garagiste, key=uuid.uuid4(), kind='sheet', status_code=200)
        IdempotentRequest.objects.filter(pk=old.pk).update(created_at=timezone.now() - datetime.timedelta(days=91))
        recent = IdempotentRequest.objects.create(user=self.garagiste, key=uuid.uuid4(), kind='sheet', status_code=200)
        call_command('garage_daily_check', stdout=StringIO(), stderr=StringIO())
        self.assertFalse(IdempotentRequest.objects.filter(pk=old.pk).exists())
        self.assertTrue(IdempotentRequest.objects.filter(pk=recent.pk).exists())
