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

from .models import GaragePhoto, IdempotentRequest, InspectionDamage, InspectionSheet, InspectionTask, MileageEntry, TaskCatalog
from . import test_blocking, tests as garage_tests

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


@override_settings(MEDIA_ROOT=MEDIA_ROOT, MEDIA_X_ACCEL=False)
class OfflineFinishTestCase(APITestCase):
    """Story 6.1, lot C : contrôle terminé hors ligne (en-tête `X-Finished-At`), validé à l'heure du clic (D3), rangé à sa
    date (D4)."""
    _url = garage_tests.InspectionSheetAPITestCase._url
    _open_sheet = garage_tests.InspectionSheetAPITestCase._open_sheet
    _measure_missing = garage_tests.InspectionSheetAPITestCase._measure_missing

    def setUp(self):
        garage_tests.InspectionSheetAPITestCase.setUp(self)

    def _ready_sheet(self, hours_old=0, **kwargs):
        kwargs.setdefault('start_mileage', 10500)
        kwargs.setdefault('start_date', timezone.localdate())
        sheet = self._open_sheet(hours_old=hours_old, **kwargs)
        self._measure_missing(sheet)
        return sheet

    def _send(self, sheet, method, suffix, data, finished, key=None):
        headers = {'HTTP_IDEMPOTENCY_KEY': str(key or uuid.uuid4())}
        if finished is not None:
            headers['HTTP_X_FINISHED_AT'] = finished.isoformat()
        return getattr(self.client, method)(self._url(sheet, suffix), data, format='json', **headers)

    def test_finished_on_time_is_accepted_two_weeks_later_and_validated_at_the_click(self):
        sheet = self._ready_sheet(hours_old=24 * 14)
        click = sheet.created_at + datetime.timedelta(hours=2)
        patch = self._send(sheet, 'patch', '', {'start_mileage': 10600, 'written_at': {'start_mileage': click.isoformat()}}, click)
        self.assertEqual(patch.status_code, 200, patch.data)
        key = uuid.uuid4()
        response = self._send(sheet, 'post', 'validate/', {}, click, key=key)
        self.assertEqual(response.status_code, 200, response.data)
        sheet.refresh_from_db()
        self.assertEqual((sheet.status, sheet.validated_at), ('validated', click))
        entry = MileageEntry.objects.get(source='inspection', source_id=sheet.id)
        self.assertEqual(entry.created_at, click)
        # Réponse perdue : le rejeu renvoie la fiche validée, sans second relevé
        again = self._send(sheet, 'post', 'validate/', {}, click, key=key)
        self.assertEqual(again.status_code, 200, again.data)
        self.assertEqual(MileageEntry.objects.filter(source='inspection', source_id=sheet.id).count(), 1)

    def test_finished_after_24_hours_is_refused(self):
        sheet = self._ready_sheet(hours_old=30)
        late = sheet.created_at + datetime.timedelta(hours=25)
        response = self._send(sheet, 'post', 'validate/', {}, late)
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.data['code'], 'sheet_expired')
        # Sans heure de clic : jugé à l'arrivée, refusé aussi
        self.assertEqual(self._send(sheet, 'patch', '', {'oil_ok': True}, None).status_code, 409)

    def test_click_time_is_bounded_between_opening_and_now(self):
        sheet = self._ready_sheet(hours_old=2)
        future = timezone.now() + datetime.timedelta(days=3)
        response = self._send(sheet, 'post', 'validate/', {}, future)
        self.assertEqual(response.status_code, 200, response.data)
        sheet.refresh_from_db()
        self.assertLessEqual(sheet.validated_at, timezone.now())
        other = self._ready_sheet(vehicle=self.vehicle_b, start_mileage=6000)
        before = other.created_at - datetime.timedelta(days=2)
        self.assertEqual(self._send(other, 'post', 'validate/', {}, before).status_code, 200)
        other.refresh_from_db()
        self.assertEqual(other.validated_at, other.created_at)

    def test_validated_elsewhere_is_a_conflict(self):
        sheet = self._ready_sheet()
        self.assertEqual(self.client.post(self._url(sheet, 'validate/'), {}, format='json').status_code, 200)
        response = self._send(sheet, 'post', 'validate/', {}, timezone.now())
        self.assertEqual((response.status_code, response.data['code']), (409, 'sheet_validated'))

    def test_same_day_mileage_is_ordered_by_click_time(self):
        """D4 : contrôle à 9 h (10 500 km) arrivé après une intervention à 11 h (10 800 km) du même jour : accepté, le
        kilométrage du véhicule reste celui de 11 h."""
        today = timezone.localdate()
        nine = timezone.make_aware(datetime.datetime.combine(today, datetime.time(9)))
        eleven = nine + datetime.timedelta(hours=2)
        sheet = self._open_sheet(start_date=today)
        self._measure_missing(sheet)
        InspectionSheet.objects.filter(pk=sheet.pk).update(created_at=nine - datetime.timedelta(minutes=30))
        sheet.refresh_from_db()
        later = MileageEntry.objects.create(vehicle=self.vehicle, value=10800, date=today, source='intervention',
                                            author=self.garagiste, created_at=eleven)
        self.vehicle.refresh_from_db()
        self.assertEqual(self.vehicle.kilometer, 10800)
        patch = self._send(sheet, 'patch', '', {'start_mileage': 10500, 'written_at': {'start_mileage': nine.isoformat()}}, nine)
        self.assertEqual(patch.status_code, 200, patch.data)
        with mock.patch('django.utils.timezone.now', return_value=eleven + datetime.timedelta(hours=1)):
            response = self._send(sheet, 'post', 'validate/', {}, nine)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual([w['code'] for w in response.data['warnings']], ['mileage_not_applied'])
        self.vehicle.refresh_from_db()
        self.assertEqual(self.vehicle.kilometer, later.value)
        # Sans clé, le relevé du même jour fait après compte toujours (comportement d'avant)
        other = self._open_sheet(vehicle=self.vehicle, start_date=today, status='validated', start_mileage=10500)
        self.assertEqual(self.client.patch(self._url(other), {'start_mileage': 10400}, format='json').status_code, 400)


    def test_reading_between_typing_and_click_is_kept(self):
        """D4 (revue de code) : kilométrage tapé à 10 h, retour de contrat à 11 h (10 800 km), « Terminer » à 12 h. Le
        relevé du contrôle est daté de 10 h : le kilométrage du véhicule ne recule pas ; la validation reste à 12 h."""
        today = timezone.localdate()
        ten = timezone.make_aware(datetime.datetime.combine(today, datetime.time(10)))
        sheet = self._open_sheet(start_date=today)
        self._measure_missing(sheet)
        InspectionSheet.objects.filter(pk=sheet.pk).update(created_at=ten - datetime.timedelta(minutes=30))
        sheet.refresh_from_db()
        with mock.patch('django.utils.timezone.now', return_value=ten):
            patch = self._send(sheet, 'patch', '', {'start_mileage': 10500, 'written_at': {'start_mileage': ten.isoformat()}}, None)
        self.assertEqual(patch.status_code, 200, patch.data)
        MileageEntry.objects.create(vehicle=self.vehicle, value=10800, date=today, source='intervention',
                                    author=self.garagiste, created_at=ten + datetime.timedelta(hours=1))
        click = ten + datetime.timedelta(hours=2)
        with mock.patch('django.utils.timezone.now', return_value=click + datetime.timedelta(hours=1)):
            response = self._send(sheet, 'post', 'validate/', {}, click)
        self.assertEqual(response.status_code, 200, response.data)
        self.vehicle.refresh_from_db()
        self.assertEqual(self.vehicle.kilometer, 10800)
        entry = MileageEntry.objects.get(source='inspection', source_id=sheet.id)
        self.assertEqual(entry.created_at, ten)
        sheet.refresh_from_db()
        self.assertEqual(sheet.validated_at, click)

    def test_date_alone_uses_the_stored_mileage_time(self):
        """Date changée seule après coup : l'heure de saisie du kilométrage en base vaut toujours (D4, revue de code)."""
        today = timezone.localdate()
        ten = timezone.make_aware(datetime.datetime.combine(today, datetime.time(10)))
        sheet = self._open_sheet(start_date=today - datetime.timedelta(days=1))
        InspectionSheet.objects.filter(pk=sheet.pk).update(created_at=ten - datetime.timedelta(minutes=30))
        sheet.refresh_from_db()
        with mock.patch('django.utils.timezone.now', return_value=ten):
            self.assertEqual(self._send(sheet, 'patch', '', {'start_mileage': 10500, 'written_at': {'start_mileage': ten.isoformat()}}, None).status_code, 200)
        MileageEntry.objects.create(vehicle=self.vehicle, value=10800, date=today, source='intervention',
                                    author=self.garagiste, created_at=ten + datetime.timedelta(hours=1))
        response = self._send(sheet, 'patch', '', {'start_date': today.isoformat(), 'written_at': {'start_date': ten.isoformat()}}, None)
        self.assertEqual(response.status_code, 200, response.data)


class OfflineMaintenanceTestCase(test_blocking.GuardsBase):
    """D8 : une validation envoyée en retard qui demande la confirmation de maintenance n'est pas faite, et sa clé n'est pas
    gardée : la confirmation repart avec une nouvelle clé."""
    open_inspection = test_blocking.ValidationWarningTestCase.open_inspection

    def setUp(self):
        super().setUp()
        TaskCatalog.objects.filter(pk=self.pads.pk).update(measured_in_inspection=True)
        self.client.force_authenticate(user=self.garagiste)

    def _validate(self, sheet, key, **data):
        return self.client.post(f'/api/garage/inspection/{sheet.id}/validate/', data, format='json',
                                HTTP_IDEMPOTENCY_KEY=str(key), HTTP_X_FINISHED_AT=timezone.now().isoformat())

    def test_confirmation_requested_keeps_the_sheet_open_and_the_key_unused(self):
        sheet = self.open_inspection(1)
        key = uuid.uuid4()
        first = self._validate(sheet, key)
        self.assertEqual(first.status_code, 200, first.data)
        self.assertTrue(first.data['requires_confirmation'])
        sheet.refresh_from_db()
        self.vehicle.refresh_from_db()
        self.assertEqual((sheet.status, self.vehicle.status), ('open', 'available'))
        self.assertFalse(IdempotentRequest.objects.filter(key=key).exists())
        # La même clé redemande (rien n'a été fait) ; la confirmation part avec une nouvelle clé
        self.assertTrue(self._validate(sheet, key).data['requires_confirmation'])
        keys = [condition['key'] for condition in first.data['blocking_conditions']]
        confirmed = self._validate(sheet, uuid.uuid4(), confirmed_conditions=keys)
        self.assertEqual(confirmed.status_code, 200, confirmed.data)
        sheet.refresh_from_db()
        self.vehicle.refresh_from_db()
        self.assertEqual((sheet.status, self.vehicle.status), ('validated', 'maintenance'))
