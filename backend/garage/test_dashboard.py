"""Story 5.1 : API du tableau de bord garage et libellés des tâches en retard."""
import datetime

from django.contrib.auth.models import Permission
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from api.models import Beneficiary, Contract

from .alerts import (
    _due_in_days, add_months, compute_open_signalements, compute_task_statuses, get_blocking_conditions, get_config,
    get_fleet_alerts, get_vehicle_alert_level, load_alert_data, load_mileage_rates,
)
from .models import InspectionSheet, InterventionSheet, InterventionTask, MileageEntry, TaskCatalog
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
                                     'open_intervention_id', 'label', 'mad_end_date', 'to_plan'})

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


# ── Story 5.2 : extension de l'API pour l'écran du garagiste ─────────────────

class DashboardBase52(DashboardBase):

    def maintenance(self, vehicle=None):
        vehicle = vehicle or self.vehicle
        vehicle.status = 'maintenance'
        vehicle.save(update_fields=['status'])
        return vehicle

    def item(self, imat='AA-401-AA'):
        return self.by_imat(self.get())[imat]

    def rate(self, per_day, vehicle=None, days=30):
        """Deux relevés sur `days` jours : moyenne de `per_day` km par jour, arrivée au kilométrage du véhicule."""
        vehicle = vehicle or self.vehicle
        self.entry(vehicle.kilometer - per_day * days, self.today - days * DAY, source='intervention', vehicle=vehicle)
        self.entry(vehicle.kilometer, self.today, source='intervention', vehicle=vehicle)

    def wear_posed(self, level, task=None, date=None):
        sheet = self.intervention(date or self.today - 10 * DAY, 9000)
        InterventionTask.objects.create(sheet=sheet, type='done', catalog_task=task or self.pads, wear_level=level)
        return sheet


class TriggerActionTestCase(DashboardBase52):
    """Chaque déclencheur porte l'action à faire ; clés et libellés inchangés."""

    def trigger(self):
        [trigger] = get_vehicle_alert_level(self.vehicle)['triggers']
        return trigger

    def test_blocking_trigger_takes_the_condition_action(self):
        self.measure(self.today - 3 * DAY, 1)
        [condition] = get_blocking_conditions(self.vehicle)
        trigger = self.trigger()
        self.assertEqual({k: trigger[k] for k in ('code', 'key', 'label')},
                         {k: condition[k] for k in ('code', 'key', 'label')})
        self.assertEqual(trigger['action'], condition['action'])

    def test_ct_expiring_soon(self):
        self.ct(add_months(self.today, -24) + 5 * DAY)
        self.assertEqual(self.trigger()['action'], 'Prendre rendez-vous au centre de contrôle.')

    def test_ct_counter_visit_pending_alert(self):
        self.ct(self.today - 10 * DAY, result='major_defects')
        config = get_config()
        config.ct_major_defects_block = False
        config.save()
        self.assertEqual(self.trigger()['action'], 'Réparer les défaillances puis faire la contre-visite.')

    def test_wear_alert(self):
        self.measure(self.today - 3 * DAY, 4)
        self.assertEqual(self.trigger()['action'], 'Prévoir le remplacement à la prochaine intervention.')

    def test_task_overdue(self):
        self.overdue_oil(km=10200)
        trigger = self.trigger()
        self.assertEqual(trigger['action'], "Réaliser la tâche et valider l'intervention.")
        self.assertEqual((trigger['key'], trigger['label']), (f'task_overdue:{self.oil.id}', 'Vidange : dépassée de 1\u202f200 km.'))

    def test_open_sheet_then_stale(self):
        sheet = self.intervention(None, None, status='open')
        self.assertEqual(self.trigger()['action'], 'Reprendre la fiche depuis la fiche véhicule.')
        InterventionSheet.objects.filter(pk=sheet.pk).update(created_at=timezone.now() - datetime.timedelta(days=30))
        self.assertEqual(self.trigger()['action'], "Finir et valider la fiche, ou l'abandonner.")

    def test_action_in_api(self):
        self.overdue_oil(km=10200)
        [trigger] = self.item()['triggers']
        self.assertEqual(trigger['action'], "Réaliser la tâche et valider l'intervention.")


class TriggerTextTestCase(DashboardBase52):
    """Texte court de chaque déclencheur (`title`, `detail`), propre au tableau de bord."""

    def text(self):
        [alert] = get_fleet_alerts([self.vehicle])
        [trigger] = alert['triggers']
        return trigger['title'], trigger['detail']

    def date(self, value):
        return value.strftime('%d/%m/%Y')

    def test_technical_control(self):
        control = self.ct(self.today - 800 * DAY)
        self.assertEqual(self.text(), ('Contrôle technique', f"expiré le {self.date(add_months(control.date, 24) - DAY)}"))
        control.delete()
        control = self.ct(add_months(self.today, -24) + 5 * DAY)
        self.assertEqual(self.text(), ('Contrôle technique', f"valable jusqu'au {self.date(add_months(control.date, 24) - DAY)}"))
        control.delete()
        control = self.ct(self.today - 10 * DAY, result='major_defects')
        self.assertEqual(self.text(), ('Contre-visite', f"avant le {self.date(add_months(control.date, 2) - DAY)}"))
        control.delete()
        control = self.ct(self.today - 100 * DAY, result='major_defects')
        self.assertEqual(self.text(), ('Contrôle technique complet',
                                       f"contre-visite non faite avant le {self.date(add_months(control.date, 2) - DAY)}"))
        control.delete()
        control = self.ct(self.today - 3 * DAY, result='critical_defects')
        self.assertEqual(self.text(), ('Contre-visite', f"défaillances critiques le {self.date(control.date)}"))

    def test_wear(self):
        self.measure(self.today - 3 * DAY, 4)
        self.assertEqual(self.text(), ('Plaquettes', 'usure 4/10'))
        self.measure(self.today - 2 * DAY, 1)
        self.assertEqual(self.text(), ('Plaquettes', 'usure 1/10'))

    def test_task_overdue(self):
        self.overdue_oil(km=10200)
        self.assertEqual(self.text(), ('Vidange', 'en retard de 1\u202f200 km'))

    def test_task_exactly_due(self):
        self.overdue_oil(km=9000)
        self.assertEqual(self.text(), ('Vidange', "à l'échéance"))

    def test_task_overdue_by_date(self):
        task = TaskCatalog.objects.create(name='Climatisation', vehicle_types=['voiture'], month_periodicity=1)
        self.intervention(self.today - 60 * DAY, 9000, [task])
        self.assertEqual(self.text(), ('Climatisation', f"depuis le {self.date(add_months(self.today - 60 * DAY, 1))}"))

    def test_task_overdue_on_both_axes(self):
        """Les deux retards : celui qui donne son rang à la tâche n'est jamais caché."""
        task = TaskCatalog.objects.create(name='Filtre', vehicle_types=['voiture'], km_periodicity=500, month_periodicity=1)
        self.intervention(self.today - 60 * DAY, 9000, [task])
        self.assertEqual(self.text(), ('Filtre', f"en retard de 500 km, depuis le {self.date(add_months(self.today - 60 * DAY, 1))}"))

    def test_critical_task_overdue(self):
        self.vehicle.kilometer = 10300
        self.vehicle.save(update_fields=['kilometer'])
        self.intervention(self.today - 30 * DAY, 4000, [self.belt])
        self.assertEqual(self.text(), ('Courroie', 'en retard de 1\u202f300 km'))

    def test_technical_control_last_valid_day(self):
        self.ct(datetime.date(2024, 12, 20))
        [alert] = get_fleet_alerts([self.vehicle], datetime.date(2026, 12, 19))
        [trigger] = alert['triggers']
        self.assertEqual((trigger['detail'], trigger['due_in_days']), ("valable jusqu'au 19/12/2026", 0))

    def test_km_without_any_intervention(self):
        self.entry(1000, self.today - 100 * DAY, source='creation')
        self.assertEqual(self.text(), ("Intervention d'entretien", 'aucune depuis 9\u202f000 km'))

    def test_km_without_intervention(self):
        self.intervention(self.today - 30 * DAY, 1500, [self.pads])
        self.assertIn(("Intervention d'entretien", 'dernière il y a 8\u202f500 km'),
                      [(t['title'], t['detail']) for t in get_fleet_alerts([self.vehicle])[0]['triggers']])

    def test_open_sheet_then_stale(self):
        sheet = self.intervention(None, None, status='open')
        self.assertEqual(self.text(), ("Fiche d'intervention", 'en cours'))
        created = timezone.now() - datetime.timedelta(days=30)
        InterventionSheet.objects.filter(pk=sheet.pk).update(created_at=created)
        self.assertEqual(self.text(), ("Fiche d'intervention", f"ouverte depuis le {self.date(timezone.localtime(created).date())}"))


class ToPlanTestCase(DashboardBase52):
    """« À prévoir » des véhicules en maintenance : même calcul que l'onglet Entretien."""

    def setUp(self):
        super().setUp()
        self.oil.soon_km = 1000
        self.oil.save(update_fields=['soon_km'])
        sheet = self.intervention(self.today - 30 * DAY, 5500, [self.oil])  # échéance 10 500 km, véhicule à 10 000
        self.sheet_date = sheet.start_date
        self.wear_posed(4)  # plaquettes posées à 4/10 : au seuil d'alerte
        self.note = InterventionTask.objects.create(sheet=sheet, type='planned', name='Rétroviseur fissuré')
        InterventionTask.objects.create(sheet=sheet, type='planned', name='Antenne', dismissed_at=timezone.now())

    def test_maintenance_vehicle_lists_to_plan_and_comes_last(self):
        self.maintenance()
        self.intervention(None, None, status='open', vehicle=self.vehicle_b)
        items = self.get()
        self.assertEqual([(item['imat'], item['level']) for item in items], [('BB-402-BB', 'ongoing'), ('AA-401-AA', 'to_plan')])
        item = items[1]
        self.assertEqual(item['triggers'], [])
        by_key = {element['key']: element for element in item['to_plan']}
        pads_date = (self.today - 10 * DAY).strftime('%d/%m/%Y')
        self.assertEqual(by_key, {
            f'to_plan:{self.oil.id}': {'code': 'to_plan', 'key': f'to_plan:{self.oil.id}',
                                       'label': 'Vidange : à faire dans 500 km.', 'action': None, 'due_in_days': None,
                                       'title': 'Vidange', 'detail': 'dans 500 km'},
            f'to_plan:{self.pads.id}': {'code': 'to_plan', 'key': f'to_plan:{self.pads.id}',
                                        'label': f'Plaquettes : usure 4/10 mesurée le {pads_date}.', 'action': None,
                                        'due_in_days': None, 'title': 'Plaquettes', 'detail': 'usure 4/10'},
            f'to_plan_note:intervention:{self.note.id}': {
                'code': 'to_plan', 'key': f'to_plan_note:intervention:{self.note.id}',
                'label': f"Rétroviseur fissuré : noté « À prévoir » le {self.sheet_date.strftime('%d/%m/%Y')}.",
                'action': None, 'due_in_days': None, 'title': 'Rétroviseur fissuré',
                'detail': f"noté le {self.sheet_date.strftime('%d/%m/%Y')}"},
        })

    def test_available_or_rented_vehicle_has_no_to_plan(self):
        self.assertEqual(self.get(), [])
        self.vehicle.status = 'rented'
        self.vehicle.save(update_fields=['status'])
        self.assertEqual(self.get(), [])
        self.intervention(None, None, status='open')
        self.assertEqual(self.item()['to_plan'], [])

    def test_to_plan_alongside_alerts(self):
        self.maintenance()
        self.measure(self.today - 3 * DAY, 1, task=self.belt)  # usure critique : bloquant
        item = self.item()
        self.assertEqual(item['level'], 'blocking')
        self.assertEqual(len(item['to_plan']), 3)

    def test_wear_already_alerted_is_not_repeated(self):
        """Une usure mesurée au seuil d'alerte est déjà un déclencheur `wear_alert` : pas une seconde ligne."""
        self.maintenance()
        self.measure(self.today - 3 * DAY, 4)
        item = self.item()
        self.assertEqual([t['code'] for t in item['triggers']], ['wear_alert'])
        self.assertNotIn(f'to_plan:{self.pads.id}', {element['key'] for element in item['to_plan']})
        self.assertEqual(len(item['to_plan']), 2)

    def test_signalement_on_catalog_task(self):
        self.maintenance()
        sheet = self.intervention(self.today - 5 * DAY, 9800)
        InterventionTask.objects.create(sheet=sheet, type='planned', catalog_task=self.belt)
        element = {element['key']: element for element in self.item()['to_plan']}[f'to_plan:{self.belt.id}']
        noted = (self.today - 5 * DAY).strftime('%d/%m/%Y')
        self.assertEqual(element['label'], f"Courroie : noté « À prévoir » le {noted}.")
        self.assertEqual((element['title'], element['detail']), ('Courroie', f"noté le {noted}"))

    def test_detail_with_km_and_date(self):
        self.maintenance()
        task = TaskCatalog.objects.create(name='Filtre', vehicle_types=['voiture'], km_periodicity=5000, soon_km=1000,
                                          month_periodicity=2, soon_months=1)
        self.intervention(self.today - 40 * DAY, 5800, [task])  # échéance à 10 800 km, véhicule à 10 000
        element = {element['key']: element for element in self.item()['to_plan']}[f'to_plan:{task.id}']
        due = add_months(self.today - 40 * DAY, 2).strftime('%d/%m/%Y')
        self.assertEqual(element['detail'], f'dans 800 km, avant le {due}')
        self.assertEqual(element['label'], f'Filtre : à faire dans 800 km, avant le {due}.')


class DueInDaysTestCase(DashboardBase52):

    def due(self, code):
        item = self.item()
        return {element['code']: element['due_in_days'] for element in item['triggers'] + item['to_plan']}[code]

    def test_pure_function(self):
        self.assertIsNone(_due_in_days(self.today, None, None, None))
        self.assertEqual(_due_in_days(self.today, self.today - 5 * DAY, None, None), -5)
        self.assertEqual(_due_in_days(self.today, self.today + 4 * DAY, None, None), 4)
        self.assertEqual(_due_in_days(self.today, None, -1200, 30), -40)
        self.assertEqual(_due_in_days(self.today, None, 100, 30), 3)
        self.assertIsNone(_due_in_days(self.today, None, 500, None))
        self.assertEqual(_due_in_days(self.today, self.today + 10 * DAY, 60, 30), 2)  # le plus proche
        self.assertEqual(_due_in_days(self.today, self.today + 1 * DAY, 600, 30), 1)

    def test_date_overdue(self):
        task = TaskCatalog.objects.create(name='Climatisation', vehicle_types=['voiture'], month_periodicity=1)
        sheet = self.intervention(self.today - 40 * DAY, 9000, [task])
        self.assertEqual(self.due('task_overdue'), (add_months(sheet.start_date, 1) - self.today).days)

    def test_date_to_come(self):
        control = self.ct(add_months(self.today, -24) + 5 * DAY)
        from .alerts import effective_ct_expiry, get_ct_rule
        from .models import TechnicalControlRule
        expiry = effective_ct_expiry(control, get_ct_rule('voiture', list(TechnicalControlRule.objects.all())))
        self.assertEqual(self.due('ct_expiring_soon'), (expiry - self.today).days)

    def test_km_with_known_average(self):
        self.overdue_oil(km=10200)  # 1 200 km de retard
        self.rate(30)
        self.assertEqual(self.due('task_overdue'), -40)

    def test_km_without_readings(self):
        self.overdue_oil(km=10200)
        self.assertIsNone(self.due('task_overdue'))
        self.entry(10200, self.today, source='intervention')  # un seul relevé
        self.assertIsNone(self.due('task_overdue'))

    def test_old_readings_are_ignored_and_corrections_apply(self):
        self.overdue_oil(km=10200)
        self.entry(1000, self.today - 200 * DAY, source='intervention')  # hors des 90 jours
        first = self.entry(9000, self.today - 30 * DAY, source='intervention')
        self.entry(10200, self.today, source='intervention')
        self.assertEqual(self.due('task_overdue'), -30)  # 1 200 km en 30 j : 40 km/j
        first.is_corrected = True
        first.save(update_fields=['is_corrected'])
        MileageEntry.objects.create(vehicle=self.vehicle, value=9300, date=self.today, source='correction',
                                    corrects=first, author=self.garagiste)
        self.assertEqual(load_mileage_rates([self.vehicle.id], self.today), {self.vehicle.id: 30})  # 900 km en 30 j

    def test_both_axes_take_the_closest(self):
        task = TaskCatalog.objects.create(name='Filtre', vehicle_types=['voiture'], km_periodicity=500, month_periodicity=1)
        sheet = self.intervention(self.today - 60 * DAY, 9000, [task])  # 500 km de retard ; date dépassée
        self.rate(10)  # 500 km : 50 jours de retard
        by_date = (add_months(sheet.start_date, 1) - self.today).days
        self.assertEqual(self.due('task_overdue'), min(by_date, -50))

    def test_km_since_last_intervention(self):
        self.entry(1000, self.today - 100 * DAY, source='creation')  # 9 000 km : 1 000 au-delà ; hors des 90 jours
        self.rate(50)
        self.assertEqual(self.due('km_since_last_intervention'), -20)

    def test_wear_and_open_sheet_have_none(self):
        self.measure(self.today - 3 * DAY, 4)
        self.assertIsNone(self.due('wear_alert'))
        self.measure(self.today - 3 * DAY, 4, task=self.belt)
        self.intervention(None, None, status='open', vehicle=self.vehicle_b)
        self.assertIsNone(self.by_imat(self.get())['BB-402-BB']['triggers'][0]['due_in_days'])

    def test_to_plan_due_date(self):
        self.maintenance()
        self.oil.soon_km = 1000
        self.oil.save(update_fields=['soon_km'])
        self.intervention(self.today - 30 * DAY, 5500, [self.oil])  # 500 km restants
        self.rate(25)
        self.assertEqual(self.due('to_plan'), 20)


class DashboardVehicleFieldsTestCase(DashboardBase52):

    def test_label_and_mad_end_date(self):
        self.overdue_oil(km=10200)
        item = self.item()
        self.assertEqual((item['label'], item['mad_end_date']), ('Renault Clio', None))
        beneficiary = Beneficiary.objects.create(
            first_name='Jean', last_name='Dupont', phone='0600000000', address='1 rue Test', email='j@test.com',
            city='Paris', postal_code='75001', action=self.action_a,
        )
        common = dict(vehicle=self.vehicle, beneficiary=beneficiary, start_date=self.today - 40 * DAY, price=500,
                      deposit=100, start_kilometer=5000, referent=self.referent, action=self.action_a)
        Contract.objects.create(end_date=self.today - 10 * DAY, status='over', **common)
        self.assertIsNone(self.item()['mad_end_date'])
        Contract.objects.create(end_date=self.today + 3 * DAY, status='pending', **common)
        self.assertEqual(self.item()['mad_end_date'], (self.today + 3 * DAY).isoformat())

    def test_mad_end_date_waiting_and_latest_contract(self):
        self.overdue_oil(km=10200)
        beneficiary = Beneficiary.objects.create(
            first_name='Jean', last_name='Dupont', phone='0600000000', address='1 rue Test', email='j@test.com',
            city='Paris', postal_code='75001', action=self.action_a,
        )
        common = dict(vehicle=self.vehicle, beneficiary=beneficiary, price=500, deposit=100, start_kilometer=5000,
                      referent=self.referent, action=self.action_a)
        # En attente d'EDL : la MàD n'est pas finie
        Contract.objects.create(start_date=self.today - 20 * DAY, end_date=self.today - 1 * DAY, status='waiting', **common)
        self.assertEqual(self.item()['mad_end_date'], (self.today - 1 * DAY).isoformat())
        # Deux contrats actifs : le plus récent
        Contract.objects.create(start_date=self.today, end_date=self.today + 7 * DAY, status='pending', **common)
        self.assertEqual(self.item()['mad_end_date'], (self.today + 7 * DAY).isoformat())

    def test_constant_number_of_queries_with_new_fields(self):
        beneficiary = Beneficiary.objects.create(
            first_name='Jean', last_name='Dupont', phone='0600000000', address='1 rue Test', email='j@test.com',
            city='Paris', postal_code='75001', action=self.action_a,
        )

        def add(i):
            vehicle = self.make_vehicle(f'ZZ-{i:03d}-ZZ', 100 + i, self.action_a, 20000)
            vehicle.status = 'maintenance' if i % 2 else 'rented'
            vehicle.save(update_fields=['status'])
            sheet = self.intervention(self.today - 30 * DAY, 15000, [self.oil], vehicle=vehicle)
            InterventionTask.objects.create(sheet=sheet, type='planned', name='Note')
            self.rate(20, vehicle=vehicle)
            Contract.objects.create(vehicle=vehicle, beneficiary=beneficiary, start_date=self.today, status='pending',
                                    end_date=self.today + 5 * DAY, price=500, deposit=100, start_kilometer=5000,
                                    referent=self.referent, action=self.action_a)

        def count():
            user = type(self.garagiste).objects.get(pk=self.garagiste.pk)  # droits non mis en cache sur l'objet
            with CaptureQueriesContext(connection) as ctx:
                items = self.get(user)
            return len(ctx.captured_queries), items

        add(0)
        add(1)
        one, _ = count()
        for i in range(2, 21):
            add(i)
        many, items = count()

        self.assertEqual(many, one)
        self.assertEqual(len(items), 21)


VEHICLES_URL = '/api/garage/vehicles/'


class GarageVehiclesTestCase(DashboardBase52):

    def fetch(self, ids, user=None):
        if user is not None:
            self.client.force_authenticate(user=user)
        return self.client.get(VEHICLES_URL, {'ids': ','.join(str(i) for i in ids)})

    def test_multi_action_scope_and_fields(self):
        self.maintenance(self.vehicle_b)
        response = self.fetch([self.vehicle.id, self.vehicle_b.id, self.vehicle_c.id])
        self.assertEqual(response.status_code, 200)
        self.assertEqual(sorted(response.json()['results'], key=lambda v: v['id']), [
            {'id': self.vehicle.id, 'imat': 'AA-401-AA', 'label': 'Renault Clio', 'status': 'available'},
            {'id': self.vehicle_b.id, 'imat': 'BB-402-BB', 'label': 'Renault Clio', 'status': 'maintenance'},
        ])  # véhicule C : Action dont le garagiste n'est pas membre

    def test_archived_absent(self):
        self.vehicle.archived = True
        self.vehicle.save(update_fields=['archived'])
        self.assertEqual(self.fetch([self.vehicle.id]).json()['results'], [])

    def test_empty_and_invalid_ids(self):
        self.assertEqual(self.client.get(VEHICLES_URL).json()['results'], [])
        self.assertEqual(self.client.get(VEHICLES_URL, {'ids': 'a,1'}).status_code, 400)
        self.assertEqual(self.client.get(VEHICLES_URL, {'ids': '99999999999999999999'}).status_code, 400)
        self.assertEqual(self.client.get(VEHICLES_URL, {'ids': '-1'}).status_code, 400)

    def test_more_than_20_ids(self):
        self.assertEqual(self.fetch(range(1, 21)).status_code, 200)
        self.assertEqual(self.fetch(range(1, 22)).status_code, 400)

    def test_without_permission_403(self):
        self.assertEqual(self.fetch([self.vehicle.id], user=self.nobody).status_code, 403)
