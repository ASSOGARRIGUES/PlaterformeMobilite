"""Story 5.1 : API du tableau de bord garage et libellés des tâches en retard."""
import datetime

from django.contrib.auth.models import Permission
from django.db import connection
from django.test.utils import CaptureQueriesContext

from .alerts import (
    add_months, compute_open_signalements, compute_task_statuses, get_blocking_conditions, get_config,
    get_vehicle_alert_level, load_alert_data,
)
from .models import InspectionSheet, InterventionTask, TaskCatalog
from .test_blocking import BlockingBase, DAY

URL = '/api/garage/dashboard/'


class DashboardBase(BlockingBase):

    def get(self, user=None):
        if user is not None:
            self.client.force_authenticate(user=user)
        response = self.client.get(URL)
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()

    def by_imat(self, items):
        return {item['imat']: item for item in items}

    def overdue_oil(self, vehicle=None, km=None):
        """Vidange (5 000 km, non critique) faite à 4 000 km : en retard au-delà de 9 000 km."""
        vehicle = vehicle or self.vehicle
        if km is not None:
            vehicle.kilometer = km
            vehicle.save(update_fields=['kilometer'])
        return self.intervention(self.today - 30 * DAY, 4000, [self.oil], vehicle=vehicle)


class DashboardAccessTestCase(DashboardBase):

    def test_anonymous_401(self):
        self.client.force_authenticate(user=None)
        self.assertEqual(self.client.get(URL).status_code, 401)

    def test_without_permission_403(self):
        self.client.force_authenticate(user=self.nobody)
        self.assertEqual(self.client.get(URL).status_code, 403)

    def test_garagiste_and_referent_allowed(self):
        self.assertEqual(self.get(self.garagiste), [])
        self.assertEqual(self.get(self.referent), [])

    def test_multi_action_with_view_vehicle(self):
        self.overdue_oil(self.vehicle, km=10000)  # Action A
        self.intervention(None, None, status='open', vehicle=self.vehicle_b)  # Action B
        self.intervention(None, None, status='open', vehicle=self.vehicle_c)  # Action C : pas une Action du garagiste
        items = self.by_imat(self.get(self.garagiste))
        self.assertEqual(set(items), {'AA-401-AA', 'BB-402-BB'})
        self.assertEqual(items['BB-402-BB']['action_name'], 'Action B')

    def test_dashboard_only_sees_current_action(self):
        self.nobody.user_permissions.add(Permission.objects.get(codename='view_dashboard'))
        self.nobody.actions.add(self.action_b)
        self.intervention(None, None, status='open', vehicle=self.vehicle)  # Action A, l'Action courante
        self.intervention(None, None, status='open', vehicle=self.vehicle_b)
        self.assertEqual([item['imat'] for item in self.get(self.nobody)], ['AA-401-AA'])

    def test_no_current_action_returns_empty_list(self):
        self.nobody.user_permissions.add(Permission.objects.get(codename='view_dashboard'))
        self.nobody.current_action = None
        self.nobody.save()
        self.intervention(None, None, status='open', vehicle=self.vehicle)
        self.assertEqual(self.get(self.nobody), [])


class DashboardContentTestCase(DashboardBase):

    def test_vehicle_without_alert_and_archived_vehicle_absent(self):
        self.intervention(None, None, status='open', vehicle=self.vehicle_b)
        self.vehicle_b.archived = True
        self.vehicle_b.save(update_fields=['archived'])
        self.assertEqual(self.get(), [])

    def test_blocking_with_open_sheet(self):
        self.measure(self.today - 3 * DAY, 1)
        sheet = self.intervention(None, None, status='open')
        [item] = self.get()
        self.assertEqual(item['level'], 'blocking')
        self.assertEqual(item['open_intervention_id'], sheet.id)
        self.assertEqual(item['triggers'][0]['code'], 'wear_critical')
        self.assertEqual(set(item), {'id', 'imat', 'type', 'status', 'action_name', 'level', 'triggers',
                                     'open_intervention_id'})

    def test_open_intervention_is_ongoing_and_open_inspection_is_absent(self):
        sheet = self.intervention(None, None, status='open', vehicle=self.vehicle_b)
        InspectionSheet.objects.create(vehicle=self.vehicle, created_by=self.garagiste, status='open')
        [item] = self.get()
        self.assertEqual((item['imat'], item['level'], item['open_intervention_id']), ('BB-402-BB', 'ongoing', sheet.id))
        self.assertEqual(item['type'], 'voiture')
        self.assertEqual(item['status'], 'available')

    def test_rented_vehicle_with_alert_is_listed(self):
        self.overdue_oil(self.vehicle, km=10000)
        self.vehicle.status = 'rented'
        self.vehicle.save(update_fields=['status'])
        [item] = self.get()
        self.assertEqual((item['level'], item['status'], item['open_intervention_id']), ('imminent', 'rented', None))

    def test_task_to_plan_and_open_signalement_absent(self):
        """D1 : une tâche « à prévoir » et un signalement ouvert ne font pas entrer le véhicule au tableau de bord."""
        self.oil.soon_km = 1000
        self.oil.save(update_fields=['soon_km'])
        sheet = self.intervention(self.today - 30 * DAY, 5500, [self.oil])  # échéance 10 500 km, véhicule à 10 000
        InterventionTask.objects.create(sheet=sheet, type='planned', catalog_task=self.belt)  # signalement ouvert
        data = load_alert_data([self.vehicle])
        rows = {row['name']: row for row in compute_task_statuses(data, self.vehicle, self.today, get_config())}
        self.assertEqual((rows['Vidange']['status'], rows['Vidange']['source']), ('to_plan', 'echeance'))
        signalements = compute_open_signalements(data, self.vehicle)
        self.assertTrue(signalements['by_task'] or signalements['standalone'])
        self.assertEqual(self.get(), [])

    def test_sorted_by_level_then_imat(self):
        imminent = self.make_vehicle('AB-100-ZZ', 60, self.action_a, 10000)
        self.overdue_oil(imminent)
        self.intervention(None, None, status='open', vehicle=self.vehicle_b)  # BB : en cours
        ongoing = self.make_vehicle('AA-000-AA', 61, self.action_a, 10000)
        self.intervention(None, None, status='open', vehicle=ongoing)  # AA-000 : en cours
        self.measure(self.today - 3 * DAY, 1)  # AA-401 : bloquant
        self.assertEqual(
            [(item['imat'], item['level']) for item in self.get()],
            [('AA-401-AA', 'blocking'), ('AB-100-ZZ', 'imminent'), ('AA-000-AA', 'ongoing'), ('BB-402-BB', 'ongoing')],
        )

    def test_constant_number_of_queries(self):
        """Pour les deux portées (toutes ses Actions, Action courante seule), avec des véhicules de tous les niveaux."""
        self.nobody.user_permissions.add(Permission.objects.get(codename='view_dashboard'))

        def count(user):
            user = type(user).objects.get(pk=user.pk)  # droits non mis en cache sur l'objet
            with CaptureQueriesContext(connection) as ctx:
                items = self.get(user)
            return len(ctx.captured_queries), items

        self.overdue_oil(self.vehicle, km=10000)
        one = {user.pk: count(user)[0] for user in (self.garagiste, self.nobody)}
        for i in range(21):
            vehicle = self.make_vehicle(f'ZZ-{i:03d}-ZZ', 100 + i, self.action_a if i % 2 else self.action_b, 20000)
            if i % 3 == 0:
                self.intervention(None, None, status='open', vehicle=vehicle)  # en cours
            else:  # vidange pile à l'échéance (imminent) ou courroie critique en retard (bloquant)
                self.intervention(self.today - 30 * DAY, 15000, [self.oil if i % 3 == 1 else self.belt], vehicle=vehicle)
        for user in (self.garagiste, self.nobody):
            queries, items = count(user)
            self.assertEqual(queries, one[user.pk])
            if user == self.garagiste:
                self.assertEqual(len(items), 22)
                self.assertEqual({item['level'] for item in items}, {'blocking', 'imminent', 'ongoing'})


class OverdueLabelTestCase(DashboardBase):

    def trigger(self, today=None):
        [trigger] = get_vehicle_alert_level(self.vehicle, today)['triggers']
        return trigger

    def test_km_overrun(self):
        self.overdue_oil(km=10200)
        trigger = self.trigger()
        self.assertEqual(trigger['label'], 'Vidange : dépassée de 1\u202f200 km.')
        self.assertEqual(trigger['key'], f'task_overdue:{self.oil.id}')

    def test_exactly_at_km_due(self):
        self.overdue_oil(km=9000)
        self.assertEqual(self.trigger()['label'], 'Vidange : à son échéance de 9\u202f000 km.')

    def test_date_overrun_and_today(self):
        task = TaskCatalog.objects.create(name='Climatisation', vehicle_types=['voiture'], month_periodicity=12)
        sheet = self.intervention(add_months(self.today, -12) - 5 * DAY, 9000, [task])
        due = add_months(sheet.start_date, 12)
        self.assertEqual(self.trigger()['label'], f"Climatisation : échue depuis le {due.strftime('%d/%m/%Y')}.")
        sheet.start_date = datetime.date(2025, 10, 3)  # date fixe : un 29 février n'a pas d'antécédent à 12 mois
        sheet.save(update_fields=['start_date'])
        self.assertEqual(self.trigger(datetime.date(2026, 10, 3))['label'], "Climatisation : échue aujourd'hui.")

    def test_exactly_at_km_due_and_today(self):
        task = TaskCatalog.objects.create(name='Filtre', vehicle_types=['voiture'], km_periodicity=5000,
                                          month_periodicity=12)
        self.intervention(datetime.date(2025, 10, 3), 4000, [task])
        self.vehicle.kilometer = 9000
        self.vehicle.save(update_fields=['kilometer'])
        self.assertEqual(self.trigger(datetime.date(2026, 10, 3))['label'],
                         "Filtre : à son échéance de 9\u202f000 km, échue aujourd'hui.")

    def test_both_axes(self):
        task = TaskCatalog.objects.create(name='Filtre', vehicle_types=['voiture'], km_periodicity=500,
                                          month_periodicity=1)
        self.intervention(self.today - 60 * DAY, 9000, [task])
        due = add_months(self.today - 60 * DAY, 1)
        self.assertEqual(self.trigger()['label'],
                         f"Filtre : dépassée de 500 km, échue depuis le {due.strftime('%d/%m/%Y')}.")

    def test_critical_task(self):
        self.vehicle.kilometer = 10300
        self.vehicle.save(update_fields=['kilometer'])
        done = self.intervention(self.today - 30 * DAY, 4000, [self.belt])
        [condition] = get_blocking_conditions(self.vehicle)
        self.assertEqual(condition['label'], 'Courroie (tâche critique) : dépassée de 1\u202f300 km.')
        self.assertEqual(condition['key'], f'critical_task_overdue:{self.belt.id}:{done.tasks.get().id}')
