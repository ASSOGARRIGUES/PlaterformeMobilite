"""Story 5.6 : supprimer une fiche en cours (intervention ou contrôle), et sa trace dans le journal d'audit."""
import datetime
import shutil
import tempfile
from unittest import mock

from django.contrib.auth.models import Group
from django.contrib.contenttypes.models import ContentType
from django.core.files.base import ContentFile
from django.core.files.storage import default_storage
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APITestCase

from api.models import Parking, Vehicle
from core.models import Action, User
from .models import (
    AuditLog, GaragePhoto, InspectionDamage, InspectionSheet, InspectionTask, InterventionSheet, InterventionTask,
    InterventionTaskPart, MileageEntry,
)

MEDIA_ROOT = tempfile.mkdtemp(prefix='media-tests-')


@override_settings(MEDIA_ROOT=MEDIA_ROOT)
class DeleteSheetTestCase(APITestCase):
    @classmethod
    def tearDownClass(cls):
        super().tearDownClass()
        shutil.rmtree(MEDIA_ROOT, ignore_errors=True)

    @classmethod
    def setUpTestData(cls):
        from garage.apps import _setup_garage_groups
        _setup_garage_groups(sender=None)
        cls.action = Action.objects.create(name='Action A')
        cls.other_action = Action.objects.create(name='Action C')
        cls.parking = Parking.objects.create(name='Dépôt')
        cls.garagiste = cls._user('garagiste', 'Claire', 'Martin', 'Garagiste')
        cls.colleague = cls._user('collegue', 'Paul', 'Durand', 'Garagiste')
        cls.referent = cls._user('referent', 'Marie', 'Référent', 'Référents')
        cls.superuser = User.objects.create_superuser(
            username='su@test.com', email='su@test.com', password='pass', phone='0600000099',
        )
        cls.vehicle = cls._vehicle('EF-456-GH', 1, cls.action)
        cls.out_of_scope = cls._vehicle('ZZ-999-ZZ', 2, cls.other_action)

    @classmethod
    def _user(cls, slug, first_name, last_name, group):
        user = User.objects.create_user(
            username=f'{slug}@test.com', email=f'{slug}@test.com', password='pass', phone='0600000011',
            first_name=first_name, last_name=last_name,
        )
        user.actions.set([cls.action])
        user.current_action = cls.action
        user.save()
        user.groups.add(Group.objects.get(name=group))
        return user

    @classmethod
    def _vehicle(cls, imat, fleet_id, action):
        return Vehicle.objects.create(
            brand='Dacia', modele='Sandero', year=2020, imat=imat, fleet_id=fleet_id, kilometer=10000,
            status='available', parking=cls.parking, action=action, fuel_type='essence', transmission='manuelle',
            type='voiture',
        )

    def setUp(self):
        self.client.force_authenticate(user=self.garagiste)

    KINDS = (('intervention', InterventionSheet), ('inspection', InspectionSheet))

    def _sheet(self, model, **kwargs):
        kwargs.setdefault('vehicle', self.vehicle)
        return model.objects.create(created_by=self.colleague, **kwargs)

    def _validated(self, model):
        return self._sheet(
            model, status='validated', start_mileage=10100, start_date=datetime.date(2026, 12, 1),
            validated_at=timezone.now(),
        )

    def _photo(self, obj, object_id=None):
        return GaragePhoto.objects.create(
            image=ContentFile(b'\x89PNG\r\n', name='p.png'),
            content_type=ContentType.objects.get_for_model(obj), object_id=object_id or obj.pk,
        )

    def _delete(self, kind, sheet):
        return self.client.delete(f'/api/garage/{kind}/{sheet.pk}/')

    # ── Règles ──

    def test_open_sheet_is_deleted_and_vehicle_is_untouched(self):
        for kind, model in self.KINDS:
            with self.subTest(kind):
                sheet = self._sheet(model, start_mileage=12000)
                self.assertEqual(self._delete(kind, sheet).status_code, 204)
                self.assertFalse(model.objects.filter(pk=sheet.pk).exists())
                self.vehicle.refresh_from_db()
                self.assertEqual((self.vehicle.status, self.vehicle.kilometer), ('available', 10000))
                created = self.client.post(f'/api/garage/{kind}/', {'vehicle': self.vehicle.pk}, format='json')
                self.assertEqual(created.status_code, 201)

    def test_validated_sheet_is_refused_and_intact(self):
        for kind, model in self.KINDS:
            with self.subTest(kind):
                sheet = self._validated(model)
                extra = {'type': 'done'} if kind == 'intervention' else {}
                task = sheet.tasks.create(name='Vidange', **extra)
                photo = self._photo(task)
                entry = MileageEntry.objects.create(
                    vehicle=self.vehicle, value=10100, source=kind, date=datetime.date(2026, 12, 1),
                    author=self.garagiste,
                )
                with self.captureOnCommitCallbacks(execute=True):
                    self.assertEqual(self._delete(kind, sheet).status_code, 400)
                self.assertTrue(model.objects.filter(pk=sheet.pk).exists())
                self.assertTrue(sheet.tasks.filter(pk=task.pk).exists())
                self.assertTrue(default_storage.exists(photo.image.name))
                self.assertTrue(MileageEntry.objects.filter(pk=entry.pk).exists())
                self.assertFalse(AuditLog.objects.filter(action='sheet_deleted').exists())

    def test_right_and_scope(self):
        for kind, model in self.KINDS:
            with self.subTest(kind):
                sheet = self._sheet(model)
                self.client.force_authenticate(user=self.referent)
                self.assertEqual(self._delete(kind, sheet).status_code, 403)
                self.client.force_authenticate(user=self.garagiste)
                self.assertEqual(self._delete(kind, self._sheet(model, vehicle=self.out_of_scope)).status_code, 404)
                self.assertTrue(model.objects.filter(pk=sheet.pk).exists())
        self.assertFalse(AuditLog.objects.exists())

    def test_expired_inspection_can_be_deleted(self):
        sheet = self._sheet(InspectionSheet)
        InspectionSheet.objects.filter(pk=sheet.pk).update(created_at=timezone.now() - datetime.timedelta(days=5))
        self.assertEqual(self._delete('inspection', sheet).status_code, 204)

    # ── Course avec une validation ──

    def test_sheet_validated_after_the_first_read_is_not_deleted(self):
        """La fiche lue « ouverte » est validée juste avant le verrou : la relecture sous verrou décide."""
        for kind, model in self.KINDS:
            with self.subTest(kind):
                sheet = self._sheet(model, start_mileage=10100, start_date=datetime.date(2026, 12, 1))
                stale = model.objects.get(pk=sheet.pk)
                model.objects.filter(pk=sheet.pk).update(status='validated', validated_at=timezone.now())
                with mock.patch('garage.mixins.GarageMultiActionMixin.get_object', return_value=stale, create=True):
                    self.assertEqual(self._delete(kind, sheet).status_code, 400)
                self.assertTrue(model.objects.filter(pk=sheet.pk).exists())

    def test_sheet_deleted_after_the_first_read_gives_404(self):
        for kind, model in self.KINDS:
            with self.subTest(kind):
                sheet = self._sheet(model, start_mileage=10100, start_date=datetime.date(2026, 12, 1))
                stale = model.objects.get(pk=sheet.pk)
                sheet.delete()
                with mock.patch('garage.mixins.GarageMultiActionMixin.get_object', return_value=stale, create=True):
                    self.assertEqual(self._delete(kind, stale).status_code, 404)
                    response = self.client.post(f'/api/garage/{kind}/{stale.pk}/validate/', {}, format='json')
                self.assertEqual(response.status_code, 404)

    # ── Photos ──

    def test_photos_and_files_are_deleted_only_for_this_sheet(self):
        intervention = self._sheet(InterventionSheet)
        done = InterventionTask.objects.create(sheet=intervention, type='done', name='Vidange')
        planned = InterventionTask.objects.create(sheet=intervention, type='planned', name='Pneus')
        inspection = self._sheet(InspectionSheet)
        damage = InspectionDamage.objects.create(sheet=inspection, description='Rayure')
        operation = InspectionTask.objects.create(sheet=inspection, name='Phares')
        cases = (
            ('intervention', intervention, [self._photo(done), self._photo(planned)],
             self._photo(InspectionTask(), object_id=done.pk)),  # même id, autre type
            ('inspection', inspection, [self._photo(damage), self._photo(operation)],
             self._photo(InterventionTask(), object_id=operation.pk + 1000)),
        )
        for kind, sheet, photos, kept in cases:
            with self.subTest(kind):
                names = [photo.image.name for photo in photos]
                with self.captureOnCommitCallbacks(execute=True):
                    self.assertEqual(self._delete(kind, sheet).status_code, 204)
                self.assertFalse(GaragePhoto.objects.filter(pk__in=[p.pk for p in photos]).exists())
                self.assertEqual([default_storage.exists(name) for name in names], [False, False])
                self.assertTrue(GaragePhoto.objects.filter(pk=kept.pk).exists())
                self.assertTrue(default_storage.exists(kept.image.name))

    def test_failed_deletion_keeps_files_and_leaves_no_trace(self):
        self.client.raise_request_exception = False
        for kind, model in self.KINDS:
            with self.subTest(kind):
                sheet = self._sheet(model)
                task = sheet.tasks.create(name='Vidange', **({'type': 'done'} if kind == 'intervention' else {}))
                photo = self._photo(task)
                with mock.patch.object(model, 'delete', side_effect=RuntimeError), \
                        self.captureOnCommitCallbacks(execute=True):
                    self.assertEqual(self._delete(kind, sheet).status_code, 500)
                self.assertTrue(GaragePhoto.objects.filter(pk=photo.pk).exists())
                self.assertTrue(default_storage.exists(photo.image.name))
                self.assertFalse(AuditLog.objects.exists())

    # ── Trace ──

    def _describe(self):
        from .audit import describe_audit_entry
        return describe_audit_entry(AuditLog.objects.get(action='sheet_deleted'))

    def test_intervention_trace(self):
        sheet = self._sheet(InterventionSheet, current_step=2, start_date=datetime.date(2026, 12, 21), start_mileage=84350)
        done = InterventionTask.objects.create(sheet=sheet, type='done', name='Vidange', description='Huile propre')
        InterventionTaskPart.objects.create(task=done, name='Filtre', unit_price='12.50', quantity=2)
        InterventionTask.objects.create(sheet=sheet, type='planned', name='Pneus avant')
        self._photo(done)
        self._delete('intervention', sheet)
        d = self._describe()
        self.assertEqual((d['author'], d['action']), ('Claire Martin', "Suppression d'une fiche"))
        self.assertEqual((d['sheet_kind'], d['sheet_label'], d['sheet']), ('Intervention', 'EF-456-GH — 21/12/2026', None))
        for text in ('par Paul Durand', 'étape 2', '84350 km', 'Vidange', 'Huile propre', 'Filtre (2 × 12.50 €)',
                     'À prévoir : Pneus avant', '1 photo'):
            self.assertIn(text, d['change'])
        self.assertNotIn('EF-456-GH', d['change'])

    def test_inspection_trace_keeps_the_whole_description(self):
        sheet = self._sheet(InspectionSheet, current_step=5)
        description = 'Rayure profonde sur toute la longueur de la porte avant droite et du rétroviseur'
        damage = InspectionDamage.objects.create(sheet=sheet, description=description)
        InspectionTask.objects.create(sheet=sheet, name='Phares')
        self._photo(damage)
        self._photo(damage)
        self._delete('inspection', sheet)
        d = self._describe()
        self.assertEqual(d['sheet_kind'], 'Contrôle')
        self.assertEqual(d['sheet_label'], f'EF-456-GH — {timezone.localdate():%d/%m/%Y}')  # pas de date de début
        self.assertTrue(d['change'].startswith('Commencé le '))
        for text in (f'Dégâts : {description}', 'À prévoir : Phares', '2 photos', 'étape 5'):
            self.assertIn(text, d['change'])

    def test_trace_in_admin(self):
        sheet = self._sheet(InterventionSheet)
        InterventionTask.objects.create(sheet=sheet, type='done', name='<b>Vidange</b>')
        self._delete('intervention', sheet)
        self.client.force_authenticate(user=None)
        self.client.force_login(self.superuser)
        url = '/admin/garage/auditlog/'

        def found(query):
            response = self.client.get(url + query)
            self.assertEqual(response.status_code, 200)
            return response.context['cl'].result_count

        content = self.client.get(url).content.decode()
        self.assertIn('Intervention EF-456-GH', content)
        self.assertNotIn('objet supprimé', content)
        self.assertIn('étape 1<br>Réalisées : &lt;b&gt;Vidange&lt;/b&gt;', content)
        self.assertEqual([found(q) for q in (
            '?q=EF-456', '?q=AA-000', '?sheet_kind=intervention', '?sheet_kind=inspection', '?audit_action=sheet_deleted',
        )], [1, 0, 1, 0, 1])
        entry = AuditLog.objects.get()
        self.assertEqual(self.client.get(f'{url}{entry.pk}/change/').status_code, 200)
