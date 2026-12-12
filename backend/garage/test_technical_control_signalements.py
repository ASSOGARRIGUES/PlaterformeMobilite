"""Story 4.2 : défaillances de CT transformées en signalements (un par tâche, PATCH par id, synthèse, écartement)."""
import datetime

from django.contrib.auth.models import Permission
from django.test.utils import CaptureQueriesContext
from django.db import connection

from .alerts import compute_open_signalements, load_maintenance_data
from .models import (
    InterventionSheet, InterventionTask, TaskCatalog, TechnicalControl, TechnicalControlDefect,
    TechnicalControlSignalement,
)
from .test_technical_control import TechnicalControlAPIBase

D = datetime.date
DISMISSED_AT = datetime.datetime(2026, 1, 1, tzinfo=datetime.timezone.utc)


class TechnicalControlSignalementTestCase(TechnicalControlAPIBase):

    def setUp(self):
        super().setUp()
        self.brakes = TaskCatalog.objects.create(name='Disques et plaquettes', vehicle_types=['voiture'], km_periodicity=30000)
        self.tyres = TaskCatalog.objects.create(name='Pneus', vehicle_types=['voiture'])
        self.scooter_task = TaskCatalog.objects.create(name='Courroie scooter', vehicle_types=['scouter'])
        self.archived = TaskCatalog.objects.create(name='Ancienne', vehicle_types=['voiture'], archived=True)
        self.ct_date = self.today - datetime.timedelta(days=10)

    # ── helpers ──

    def create_unfavorable(self, defects, **extra):
        # Un CT par date et par véhicule (pas de doublon) : les suivants reculent d'un jour
        date = self.ct_date
        while TechnicalControl.objects.filter(vehicle=extra.get('vehicle', self.vehicle), kind='periodic', date=date).exists():
            date -= datetime.timedelta(days=1)
        return self.create_ct(result='major_defects', date=date.isoformat(), defects=defects, **extra)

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

    def dismiss_url(self, control, signalement):
        return f'{self.URL}{control.id}/signalements/{signalement.id}/dismiss/'

    def task(self, task):
        return {'catalog_task': task.id}

    FREE = {'name': 'Refaire le freinage'}
    MAJOR = {'severity': 'major', 'label': 'Disque usé AVG, AVD', 'code': '1.1.14.a.2'}
    MINOR = {'severity': 'minor', 'label': 'Feu de brouillard mal orienté', 'code': '4.5.2.a.1'}

    def sig(self, control):
        return TechnicalControlSignalement.objects.get(technical_control=control)

    # ── création ──

    def test_create_with_signalements(self):
        control = self.create_unfavorable([
            {**self.MAJOR, 'signalements': [self.task(self.brakes), self.task(self.tyres)]},
            {'severity': 'critical', 'label': 'Freinage inefficace', 'code': '1.2.1.a.3', 'signalements': [self.FREE]},
            self.MINOR,
        ])
        defects = list(control.defects.order_by('id'))
        self.assertEqual([d.signalements.count() for d in defects], [2, 1, 0])
        self.assertEqual({s.catalog_task for s in defects[0].signalements.all()}, {self.brakes, self.tyres})
        free = defects[1].signalements.get()
        self.assertEqual((free.catalog_task, free.name), (None, 'Refaire le freinage'))
        response = self.client.get(f'{self.URL}{control.id}/')
        sigs = response.data['defects'][0]['signalements']
        self.assertEqual({s['catalog_task_name'] for s in sigs}, {'Disques et plaquettes', 'Pneus'})
        self.assertTrue(all(s['dismissed_at'] is None and s['name'] == '' for s in sigs))

    def test_signalement_refused_on_minor_defect(self):
        response = self.post(result='major_defects', defects=[{**self.MINOR, 'signalements': [self.FREE]}])
        self.assertEqual(response.status_code, 400)
        self.assertIn('signalement', str(response.data))

    def test_signalement_needs_task_or_explicit_free_name(self):
        cases = (
            ({}, 'nommez'),
            ({'name': '   '}, 'nommez'),
            ({'catalog_task': None}, 'nommez'),
            ({'catalog_task': self.brakes.id, 'name': 'Freins'}, 'pas les deux'),
        )
        for sig, needle in cases:
            with self.subTest(sig=sig):
                response = self.post(result='major_defects', defects=[{**self.MAJOR, 'signalements': [sig]}])
                self.assertEqual(response.status_code, 400, response.data)
                self.assertIn(needle, str(response.data))

    def test_new_signalement_needs_applicable_active_task_once(self):
        for tasks, needle in (
            ([self.scooter_task], 'type de véhicule'), ([self.archived], 'archivée'), ([self.brakes, self.brakes], 'deux fois'),
        ):
            with self.subTest(needle=needle):
                defect = {**self.MAJOR, 'signalements': [self.task(t) for t in tasks]}
                response = self.post(result='major_defects', defects=[defect])
                self.assertEqual(response.status_code, 400, response.data)
                self.assertIn(needle, str(response.data))

    def test_create_refuses_defect_ids(self):
        other = self.create_unfavorable([self.MAJOR])
        response = self.post(result='major_defects', defects=[{**self.MAJOR, 'id': other.defects.get().id}])
        self.assertEqual(response.status_code, 400)

    # ── PATCH par id (D7) ──

    def test_patch_keeps_ids_and_dismissal_and_adds_signalements(self):
        control = self.create_unfavorable([{**self.MAJOR, 'signalements': [self.FREE]}, self.MINOR])
        major, minor = control.defects.order_by('id')
        free = major.signalements.get()
        TechnicalControlSignalement.objects.filter(pk=free.pk).update(dismissed_at=DISMISSED_AT)
        response = self.patch(control, {'defects': [
            {'id': major.id, **self.MAJOR, 'label': 'Disque usé (corrigé)',
             'signalements': [{'id': free.id}, self.task(self.brakes)]},
            {'id': minor.id, **self.MINOR},
            {'severity': 'major', 'label': 'Pneu entaillé', 'code': '5.2.3.d.2', 'signalements': [self.task(self.tyres)]},
        ]})
        self.assertEqual(response.status_code, 200, response.data)
        major.refresh_from_db()
        free.refresh_from_db()
        self.assertEqual(major.label, 'Disque usé (corrigé)')
        self.assertIsNotNone(free.dismissed_at)
        self.assertEqual(major.signalements.count(), 2)
        self.assertEqual(control.defects.count(), 3)
        self.assertTrue(TechnicalControlDefect.objects.filter(pk=minor.pk).exists())

    def test_patch_without_signalements_keeps_them(self):
        control = self.create_unfavorable([{**self.MAJOR, 'signalements': [self.task(self.brakes)]}])
        defect = control.defects.get()
        response = self.patch(control, {'defects': [{'id': defect.id, 'label': 'Disque usé (corrigé)'}]})
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(defect.signalements.count(), 1)

    def test_patch_removes_open_signalement_but_keeps_dismissed_one(self):
        control = self.create_unfavorable([{**self.MAJOR, 'signalements': [self.FREE, self.task(self.brakes)]}])
        defect = control.defects.get()
        free, brakes = defect.signalements.order_by('id')
        TechnicalControlSignalement.objects.filter(pk=brakes.pk).update(dismissed_at=DISMISSED_AT)
        response = self.patch(control, {'defects': [{'id': defect.id, **self.MAJOR, 'signalements': []}]})
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(list(defect.signalements.values_list('id', flat=True)), [brakes.id])
        # La tâche d'un signalement écarté gardé ne peut pas être reprise sur la même défaillance
        response = self.patch(control, {'defects': [{'id': defect.id, 'signalements': [self.task(self.brakes)]}]})
        self.assertEqual(response.status_code, 400)
        self.assertIn('écarté', str(response.data))

    def test_patch_cannot_turn_defect_with_signalement_minor(self):
        control = self.create_unfavorable([{**self.MAJOR, 'signalements': [self.FREE]}])
        defect = control.defects.get()
        response = self.patch(control, {'defects': [{'id': defect.id, 'severity': 'minor'}]})
        self.assertEqual(response.status_code, 400)

    def test_patch_refuses_defect_or_signalement_of_another_control(self):
        control = self.create_unfavorable([self.MAJOR])
        other = self.create_ct(defects=[self.MINOR], vehicle=self.scooter, mileage=200)
        response = self.patch(control, {'defects': [{'id': other.defects.get().id, **self.MINOR}]})
        self.assertEqual(response.status_code, 400)
        third = self.create_unfavorable([{**self.MAJOR, 'signalements': [self.FREE]}], mileage=10600)
        defect = control.defects.get()
        response = self.patch(control, {'defects': [{'id': defect.id, 'signalements': [{'id': self.sig(third).id}]}]})
        self.assertEqual(response.status_code, 400)

    def test_patch_deletes_defect_and_open_signalements_but_keeps_dismissed_ones(self):
        control = self.create_unfavorable([{**self.MAJOR, 'signalements': [self.FREE]}, self.MINOR])
        major, minor = control.defects.order_by('id')
        response = self.patch(control, {'defects': [{'id': minor.id, **self.MINOR}]})
        self.assertEqual(response.status_code, 200, response.data)
        self.assertFalse(TechnicalControlDefect.objects.filter(pk=major.pk).exists())
        self.assertFalse(TechnicalControlSignalement.objects.filter(technical_control=control).exists())

        control = self.create_unfavorable([{**self.MAJOR, 'signalements': [self.FREE]}], vehicle=self.vehicle, mileage=10600)
        sig = self.sig(control)
        TechnicalControlSignalement.objects.filter(pk=sig.pk).update(dismissed_at=DISMISSED_AT)
        response = self.patch(control, {'defects': []})
        self.assertEqual(response.status_code, 200, response.data)
        self.assertFalse(control.defects.exists())
        sig.refresh_from_db()
        self.assertIsNone(sig.defect)  # trace de l'écartement gardée
        self.assertIsNotNone(sig.dismissed_at)
        self.assertEqual(self.signalements(), [])
        response = self.client.get(f'/api/garage/maintenance/{self.vehicle.id}/')
        self.assertEqual(response.status_code, 200)

    def test_patch_keeps_archived_or_inapplicable_task_of_saved_signalement(self):
        control = self.create_unfavorable([{**self.MAJOR, 'signalements': [self.task(self.brakes)]}])
        defect = control.defects.get()
        sig = self.sig(control)
        TaskCatalog.objects.filter(pk=self.brakes.pk).update(archived=True, vehicle_types=['scouter'])
        response = self.patch(control, {'center': 'Autre centre', 'defects': [
            {'id': defect.id, **self.MAJOR, 'signalements': [{'id': sig.id, 'catalog_task': self.brakes.id}]},
        ]})
        self.assertEqual(response.status_code, 200, response.data)

    def test_patch_cannot_change_saved_signalement(self):
        control = self.create_unfavorable([{**self.MAJOR, 'signalements': [self.task(self.brakes)]}])
        defect = control.defects.get()
        sig = self.sig(control)
        for change in ({'catalog_task': self.tyres.id}, {'catalog_task': None}, {'name': 'Autre'}):
            with self.subTest(change=change):
                response = self.patch(control, {'defects': [{'id': defect.id, 'signalements': [{'id': sig.id, **change}]}]})
                self.assertEqual(response.status_code, 400, response.data)

    def test_patch_refuses_saved_task_chosen_again(self):
        control = self.create_unfavorable([{**self.MAJOR, 'signalements': [self.task(self.brakes)]}])
        defect = control.defects.get()
        response = self.patch(control, {'defects': [
            {'id': defect.id, 'signalements': [{'id': self.sig(control).id}, self.task(self.brakes)]},
        ]})
        self.assertEqual(response.status_code, 400)
        self.assertIn('deux fois', str(response.data))

    def test_partial_patch_uses_existing_severity_and_new_defect_needs_fields(self):
        control = self.create_unfavorable([self.MINOR])
        minor = control.defects.get()
        response = self.patch(control, {'defects': [{'id': minor.id, 'signalements': [self.FREE]}]})
        self.assertEqual(response.status_code, 400)
        response = self.patch(control, {'defects': [{'id': minor.id}, {'signalements': [self.FREE]}]})
        self.assertEqual(response.status_code, 400)
        self.assertIn('gravité et un libellé', str(response.data))

    # ── synthèse d'entretien (D9) ──

    def test_open_signalements_from_technical_control(self):
        control = self.create_unfavorable([
            {**self.MAJOR, 'signalements': [self.task(self.brakes), self.task(self.tyres)]},
            {'severity': 'critical', 'label': 'Freinage inefficace', 'code': '1.2.1.a.3', 'signalements': [self.FREE]},
            {'severity': 'major', 'label': 'Non signalée', 'code': '5.2.3.d.2'},
        ])
        sigs = self.signalements()
        self.assertEqual(len(sigs), 3)
        self.assertTrue(all(s['sheet_kind'] == 'technical_control' and s['sheet_id'] == control.id for s in sigs))
        self.assertEqual(
            {s['task_id'] for s in sigs}, set(TechnicalControlSignalement.objects.values_list('id', flat=True)),
        )
        by_name = {s['name']: s for s in sigs}
        self.assertEqual(by_name['Disques et plaquettes']['description'], 'Disque usé AVG, AVD — Défaillance majeure (1.1.14.a.2)')
        self.assertEqual(by_name['Refaire le freinage']['description'], 'Freinage inefficace — Défaillance critique (1.2.1.a.3)')
        self.assertEqual(by_name['Refaire le freinage']['author_display'], 'g Test')

        response = self.client.get(f'/api/garage/maintenance/{self.vehicle.id}/')
        self.assertEqual(response.status_code, 200)
        kinds = {s['sheet_kind'] for s in response.data['signalements']}
        kinds |= {s['sheet_kind'] for t in response.data['tasks'] for s in t['signalements']}
        self.assertIn('technical_control', kinds)

    def test_each_task_closed_by_its_own_intervention(self):
        self.create_unfavorable([{**self.MAJOR, 'signalements': [self.task(self.brakes), self.task(self.tyres)]}])
        self.validated_intervention(self.ct_date, self.brakes)
        self.assertEqual([s['name'] for s in self.signalements()], ['Pneus'])

    def test_closed_by_later_or_same_day_intervention_not_by_earlier(self):
        self.create_unfavorable([{**self.MAJOR, 'signalements': [self.task(self.brakes)]}])
        self.validated_intervention(self.ct_date - datetime.timedelta(days=1), self.brakes, mileage=10400)
        self.assertEqual(len(self.signalements()), 1, "une intervention antérieure ne clôt pas")
        self.validated_intervention(self.ct_date, self.brakes)
        self.assertEqual(self.signalements(), [], 'une intervention le jour du CT clôt (CT avant fiche, D9)')

    def test_free_signalement_never_closed_by_a_realization(self):
        self.create_unfavorable([{**self.MAJOR, 'signalements': [self.FREE]}])
        self.validated_intervention(self.ct_date + datetime.timedelta(days=1), self.brakes, mileage=10700)
        self.assertEqual(len(self.signalements()), 1)

    def test_load_maintenance_data_constant_queries(self):
        def count():
            with CaptureQueriesContext(connection) as ctx:
                load_maintenance_data([self.vehicle])
            return len(ctx.captured_queries)
        self.create_unfavorable([{**self.MAJOR, 'signalements': [self.task(self.brakes)]}])
        one = count()
        for i in range(4):
            self.create_unfavorable([{**self.MAJOR, 'signalements': [self.FREE]}], mileage=10600 + i)
        self.assertEqual(count(), one)

    def test_maintenance_endpoint_constant_queries(self):
        def count():
            with CaptureQueriesContext(connection) as ctx:
                self.assertEqual(self.client.get(f'/api/garage/maintenance/{self.vehicle.id}/').status_code, 200)
            return len(ctx.captured_queries)
        self.create_unfavorable([{**self.MAJOR, 'signalements': [self.task(self.brakes)]}])
        one = count()
        for i in range(4):
            self.create_unfavorable([{**self.MAJOR, 'signalements': [self.FREE]}], mileage=10600 + i)
        self.assertEqual(count(), one)

    # ── écartement (D10) ──

    def test_dismiss(self):
        control = self.create_unfavorable([{**self.MAJOR, 'signalements': [self.FREE]}])
        sig = self.sig(control)
        self.client.force_authenticate(user=self.responsable)  # dismiss_signalement : Responsable garagiste
        response = self.client.post(self.dismiss_url(control, sig))
        self.assertEqual(response.status_code, 204)
        sig.refresh_from_db()
        self.assertIsNotNone(sig.dismissed_at)
        self.assertEqual(sig.dismissed_by, self.responsable)
        self.assertEqual(self.signalements(), [])
        self.assertEqual(self.client.post(self.dismiss_url(control, sig)).status_code, 400, 'déjà écarté')

    def test_dismiss_one_signalement_of_a_defect(self):
        control = self.create_unfavorable([{**self.MAJOR, 'signalements': [self.task(self.brakes), self.task(self.tyres)]}])
        brakes = TechnicalControlSignalement.objects.get(catalog_task=self.brakes)
        self.client.force_authenticate(user=self.responsable)
        self.assertEqual(self.client.post(self.dismiss_url(control, brakes)).status_code, 204)
        self.assertEqual([s['name'] for s in self.signalements()], ['Pneus'])

    def test_dismiss_permission_only_dismiss_signalement(self):
        control = self.create_unfavorable([{**self.MAJOR, 'signalements': [self.FREE]}])
        sig = self.sig(control)
        self.client.force_authenticate(user=self.nobody)
        self.assertEqual(self.client.post(self.dismiss_url(control, sig)).status_code, 403)
        # Peut écarter sans voir les CT : seule dismiss_signalement compte (comme pour les fiches)
        user = self.nobody
        user.user_permissions.add(Permission.objects.get(codename='dismiss_signalement'))
        user = type(user).objects.get(pk=user.pk)  # vide le cache des permissions
        self.assertFalse(user.has_perm('garage.view_technicalcontrol'))
        self.client.force_authenticate(user=user)
        self.assertEqual(self.client.post(self.dismiss_url(control, sig)).status_code, 204)

    def test_dismiss_refused_when_closed_or_of_another_control(self):
        control = self.create_unfavorable([{**self.MAJOR, 'signalements': [self.task(self.brakes)]}])
        other = self.create_unfavorable([{**self.MAJOR, 'signalements': [self.FREE]}], mileage=10600)
        self.client.force_authenticate(user=self.responsable)
        self.assertEqual(self.client.post(self.dismiss_url(control, self.sig(other))).status_code, 404)
        self.validated_intervention(self.ct_date, self.brakes, mileage=10700)
        response = self.client.post(self.dismiss_url(control, self.sig(control)))
        self.assertEqual(response.status_code, 400)
        self.assertIn('clos', str(response.data))

    def test_dismiss_out_of_scope_is_404(self):
        self.client.force_authenticate(user=self.responsable)
        control = TechnicalControl.objects.create(
            vehicle=self.vehicle_c, created_by=self.garagiste, date=self.ct_date, result='major_defects', mileage=8100,
            scan='garage/technical_control/x.pdf',
        )
        defect = TechnicalControlDefect.objects.create(technical_control=control, **self.MAJOR)
        sig = TechnicalControlSignalement.objects.create(technical_control=control, defect=defect, name='Freins')
        self.assertEqual(self.client.post(self.dismiss_url(control, sig)).status_code, 404)
