"""Story 4.2 : défaillances de CT transformées en signalements (modèle, PATCH par id, synthèse, écartement)."""
import datetime

from django.contrib.auth.models import Permission
from django.test.utils import CaptureQueriesContext
from django.db import connection

from .alerts import compute_open_signalements, load_maintenance_data
from .models import InterventionSheet, InterventionTask, TaskCatalog, TechnicalControl, TechnicalControlDefect
from .test_technical_control import TechnicalControlAPIBase

D = datetime.date
DISMISSED_AT = datetime.datetime(2026, 1, 1, tzinfo=datetime.timezone.utc)


class TechnicalControlSignalementTestCase(TechnicalControlAPIBase):

    def setUp(self):
        super().setUp()
        self.brakes = TaskCatalog.objects.create(name='Disques et plaquettes', vehicle_types=['voiture'], km_periodicity=30000)
        self.scooter_task = TaskCatalog.objects.create(name='Courroie scooter', vehicle_types=['scouter'])
        self.archived = TaskCatalog.objects.create(name='Ancienne', vehicle_types=['voiture'], archived=True)
        self.ct_date = self.today - datetime.timedelta(days=10)

    # ── helpers ──

    def create_unfavorable(self, defects, **extra):
        return self.create_ct(result='major_defects', date=self.ct_date.isoformat(), defects=defects, **extra)

    def signalements(self, vehicle=None):
        vehicle = vehicle or self.vehicle
        data = load_maintenance_data([vehicle])
        result = compute_open_signalements(data, vehicle)
        return [s for sigs in result['by_task'].values() for s in sigs] + result['standalone']

    def validated_intervention(self, start_date, catalog_task, mileage=10600):
        sheet = InterventionSheet.objects.create(
            vehicle=self.vehicle, created_by=self.garagiste, status='validated', start_date=start_date,
            start_mileage=mileage,
        )
        InterventionTask.objects.create(sheet=sheet, type='done', catalog_task=catalog_task)
        return sheet

    def dismiss_url(self, control, defect):
        return f'{self.URL}{control.id}/defects/{defect.id}/dismiss/'

    MAJOR = {'severity': 'major', 'label': 'Disque usé AVG, AVD', 'code': '1.1.14.a.2'}
    MINOR = {'severity': 'minor', 'label': 'Feu de brouillard mal orienté', 'code': '4.5.2.a.1'}

    # ── création ──

    def test_create_with_signalements(self):
        control = self.create_unfavorable([
            {**self.MAJOR, 'signalement': True, 'catalog_task': self.brakes.id},
            {'severity': 'critical', 'label': 'Freinage inefficace', 'code': '1.2.1.a.3', 'signalement': True},
            self.MINOR,
        ])
        defects = list(control.defects.order_by('id'))
        self.assertEqual([d.signalement for d in defects], [True, True, False])
        self.assertEqual(defects[0].catalog_task, self.brakes)
        response = self.client.get(f'{self.URL}{control.id}/')
        self.assertEqual(response.data['defects'][0]['catalog_task_name'], 'Disques et plaquettes')
        self.assertIsNone(response.data['defects'][0]['dismissed_at'])

    def test_signalement_refused_on_minor_defect(self):
        response = self.post(result='major_defects', defects=[{**self.MINOR, 'signalement': True}])
        self.assertEqual(response.status_code, 400)
        self.assertIn('signalement', str(response.data))

    def test_catalog_task_requires_signalement_and_applicable_active_task(self):
        for task, needle in ((self.brakes, 'signalement'), (self.scooter_task, 'type de véhicule'), (self.archived, 'archivée')):
            with self.subTest(task=task.name):
                defect = {**self.MAJOR, 'catalog_task': task.id, 'signalement': task != self.brakes}
                response = self.post(result='major_defects', defects=[defect])
                self.assertEqual(response.status_code, 400, response.data)
                self.assertIn(needle, str(response.data))

    def test_create_refuses_defect_ids(self):
        other = self.create_unfavorable([self.MAJOR])
        response = self.post(result='major_defects', defects=[{**self.MAJOR, 'id': other.defects.get().id}])
        self.assertEqual(response.status_code, 400)

    # ── PATCH par id (D7) ──

    def test_patch_keeps_ids_and_dismissal(self):
        control = self.create_unfavorable([{**self.MAJOR, 'signalement': True}, self.MINOR])
        major, minor = control.defects.order_by('id')
        TechnicalControlDefect.objects.filter(pk=major.pk).update(dismissed_at=DISMISSED_AT)
        response = self.patch(control, {'defects': [
            {'id': major.id, **self.MAJOR, 'label': 'Disque usé (corrigé)', 'signalement': True},
            {'id': minor.id, **self.MINOR},
            {'severity': 'major', 'label': 'Pneu entaillé', 'code': '5.2.3.d.2', 'signalement': True},
        ]})
        self.assertEqual(response.status_code, 200, response.data)
        major.refresh_from_db()
        self.assertEqual(major.label, 'Disque usé (corrigé)')
        self.assertIsNotNone(major.dismissed_at)
        self.assertEqual(control.defects.count(), 3)
        self.assertTrue(TechnicalControlDefect.objects.filter(pk=minor.pk).exists())

    def test_patch_cannot_uncheck_signalement(self):
        control = self.create_unfavorable([{**self.MAJOR, 'signalement': True}])
        defect = control.defects.get()
        response = self.patch(control, {'defects': [{'id': defect.id, **self.MAJOR, 'signalement': False}]})
        self.assertEqual(response.status_code, 400)
        self.assertIn('Entretien', str(response.data))

    def test_patch_refuses_defect_of_another_control(self):
        control = self.create_unfavorable([self.MAJOR])
        other = self.create_ct(defects=[self.MINOR], vehicle=self.scooter, mileage=200)
        response = self.patch(control, {'defects': [{'id': other.defects.get().id, **self.MINOR}]})
        self.assertEqual(response.status_code, 400)

    def test_patch_deletes_open_signalement_but_not_dismissed_one(self):
        control = self.create_unfavorable([{**self.MAJOR, 'signalement': True}, self.MINOR])
        major, minor = control.defects.order_by('id')
        response = self.patch(control, {'defects': [{'id': minor.id, **self.MINOR}]})
        self.assertEqual(response.status_code, 200, response.data)
        self.assertFalse(TechnicalControlDefect.objects.filter(pk=major.pk).exists())

        control = self.create_unfavorable([{**self.MAJOR, 'signalement': True}], vehicle=self.vehicle, mileage=10600)
        defect = control.defects.get()
        TechnicalControlDefect.objects.filter(pk=defect.pk).update(dismissed_at=DISMISSED_AT)
        response = self.patch(control, {'defects': []})
        self.assertEqual(response.status_code, 400)
        self.assertIn('écarté', str(response.data))

    def test_patch_keeps_archived_or_inapplicable_task_of_saved_signalement(self):
        control = self.create_unfavorable([{**self.MAJOR, 'signalement': True, 'catalog_task': self.brakes.id}])
        defect = control.defects.get()
        TaskCatalog.objects.filter(pk=self.brakes.pk).update(archived=True, vehicle_types=['scouter'])
        response = self.patch(control, {'center': 'Autre centre', 'defects': [
            {'id': defect.id, **self.MAJOR, 'signalement': True, 'catalog_task': self.brakes.id},
        ]})
        self.assertEqual(response.status_code, 200, response.data)

    def test_patch_cannot_change_task_of_saved_signalement(self):
        other = TaskCatalog.objects.create(name='Pneus', vehicle_types=['voiture'])
        control = self.create_unfavorable([{**self.MAJOR, 'signalement': True, 'catalog_task': self.brakes.id}])
        defect = control.defects.get()
        for task in (other.id, None):
            response = self.patch(control, {'defects': [{'id': defect.id, 'signalement': True, 'catalog_task': task}]})
            self.assertEqual(response.status_code, 400, response.data)

    def test_partial_patch_uses_existing_severity_and_new_defect_needs_fields(self):
        control = self.create_unfavorable([self.MINOR])
        minor = control.defects.get()
        response = self.patch(control, {'defects': [{'id': minor.id, 'signalement': True}]})
        self.assertEqual(response.status_code, 400)
        response = self.patch(control, {'defects': [{'id': minor.id}, {'signalement': True}]})
        self.assertEqual(response.status_code, 400)
        self.assertIn('gravité et un libellé', str(response.data))

    # ── synthèse d'entretien (D9) ──

    def test_open_signalements_from_technical_control(self):
        control = self.create_unfavorable([
            {**self.MAJOR, 'signalement': True, 'catalog_task': self.brakes.id},
            {'severity': 'critical', 'label': 'Freinage inefficace', 'code': '1.2.1.a.3', 'signalement': True},
            {'severity': 'major', 'label': 'Non signalée', 'code': '5.2.3.d.2'},
        ])
        sigs = self.signalements()
        self.assertEqual(len(sigs), 2)
        self.assertTrue(all(s['sheet_kind'] == 'technical_control' and s['sheet_id'] == control.id for s in sigs))
        by_name = {s['name']: s for s in sigs}
        self.assertEqual(by_name['Disques et plaquettes']['description'], 'Disque usé AVG, AVD — Défaillance majeure (1.1.14.a.2)')
        self.assertEqual(by_name['Freinage inefficace']['description'], 'Défaillance critique (1.2.1.a.3)')
        self.assertEqual(by_name['Freinage inefficace']['author_display'], 'g Test')

        response = self.client.get(f'/api/garage/maintenance/{self.vehicle.id}/')
        self.assertEqual(response.status_code, 200)
        kinds = {s['sheet_kind'] for s in response.data['signalements']}
        kinds |= {s['sheet_kind'] for t in response.data['tasks'] for s in t['signalements']}
        self.assertIn('technical_control', kinds)

    def test_closed_by_later_or_same_day_intervention_not_by_earlier(self):
        self.create_unfavorable([{**self.MAJOR, 'signalement': True, 'catalog_task': self.brakes.id}])
        self.validated_intervention(self.ct_date - datetime.timedelta(days=1), self.brakes, mileage=10400)
        self.assertEqual(len(self.signalements()), 1, "une intervention antérieure ne clôt pas")
        self.validated_intervention(self.ct_date, self.brakes)
        self.assertEqual(self.signalements(), [], 'une intervention le jour du CT clôt (CT avant fiche, D9)')

    def test_free_signalement_never_closed_by_a_realization(self):
        self.create_unfavorable([{**self.MAJOR, 'signalement': True}])
        self.validated_intervention(self.ct_date + datetime.timedelta(days=1), self.brakes, mileage=10700)
        self.assertEqual(len(self.signalements()), 1)

    def test_load_maintenance_data_constant_queries(self):
        def count():
            with CaptureQueriesContext(connection) as ctx:
                load_maintenance_data([self.vehicle])
            return len(ctx.captured_queries)
        self.create_unfavorable([{**self.MAJOR, 'signalement': True, 'catalog_task': self.brakes.id}])
        one = count()
        for i in range(4):
            self.create_unfavorable([{**self.MAJOR, 'signalement': True}], mileage=10600 + i)
        self.assertEqual(count(), one)

    def test_maintenance_endpoint_constant_queries(self):
        def count():
            with CaptureQueriesContext(connection) as ctx:
                self.assertEqual(self.client.get(f'/api/garage/maintenance/{self.vehicle.id}/').status_code, 200)
            return len(ctx.captured_queries)
        self.create_unfavorable([{**self.MAJOR, 'signalement': True, 'catalog_task': self.brakes.id}])
        one = count()
        for i in range(4):
            self.create_unfavorable([{**self.MAJOR, 'signalement': True}], mileage=10600 + i)
        self.assertEqual(count(), one)

    # ── écartement (D10) ──

    def test_dismiss(self):
        control = self.create_unfavorable([{**self.MAJOR, 'signalement': True}])
        defect = control.defects.get()
        self.client.force_authenticate(user=self.responsable)  # dismiss_signalement : Responsable garagiste
        response = self.client.post(self.dismiss_url(control, defect))
        self.assertEqual(response.status_code, 204)
        defect.refresh_from_db()
        self.assertIsNotNone(defect.dismissed_at)
        self.assertEqual(defect.dismissed_by, self.responsable)
        self.assertEqual(self.signalements(), [])
        self.assertEqual(self.client.post(self.dismiss_url(control, defect)).status_code, 400, 'déjà écarté')

    def test_dismiss_permission_only_dismiss_signalement(self):
        control = self.create_unfavorable([{**self.MAJOR, 'signalement': True}])
        defect = control.defects.get()
        self.client.force_authenticate(user=self.nobody)
        self.assertEqual(self.client.post(self.dismiss_url(control, defect)).status_code, 403)
        # Peut écarter sans voir les CT : seule dismiss_signalement compte (comme pour les fiches)
        user = self.nobody
        user.user_permissions.add(Permission.objects.get(codename='dismiss_signalement'))
        user = type(user).objects.get(pk=user.pk)  # vide le cache des permissions
        self.assertFalse(user.has_perm('garage.view_technicalcontrol'))
        self.client.force_authenticate(user=user)
        self.assertEqual(self.client.post(self.dismiss_url(control, defect)).status_code, 204)

    def test_dismiss_refused_when_not_signalement_closed_or_out_of_scope(self):
        control = self.create_unfavorable([{**self.MAJOR, 'signalement': True, 'catalog_task': self.brakes.id}, self.MINOR])
        signalement, minor = control.defects.order_by('id')
        self.client.force_authenticate(user=self.responsable)
        self.assertEqual(self.client.post(self.dismiss_url(control, minor)).status_code, 400)
        self.validated_intervention(self.ct_date, self.brakes)
        response = self.client.post(self.dismiss_url(control, signalement))
        self.assertEqual(response.status_code, 400)
        self.assertIn('clos', str(response.data))

    def test_dismiss_out_of_scope_is_404(self):
        self.client.force_authenticate(user=self.responsable)
        control = TechnicalControl.objects.create(
            vehicle=self.vehicle_c, created_by=self.garagiste, date=self.ct_date, result='major_defects', mileage=8100,
            scan='garage/technical_control/x.pdf',
        )
        defect = TechnicalControlDefect.objects.create(technical_control=control, signalement=True, **self.MAJOR)
        self.assertEqual(self.client.post(self.dismiss_url(control, defect)).status_code, 404)
