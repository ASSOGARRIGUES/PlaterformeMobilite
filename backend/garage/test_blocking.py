"""Story 4.3 : conditions bloquantes, niveaux d'alerte, garde-fous et outrepassement."""
import datetime
import time

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group, Permission
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework import serializers

from api.models import Beneficiary, Contract
from .alerts import (
    add_months, get_blocking_conditions, get_contract_blocking_conditions, get_fleet_alerts, get_vehicle_alert_level,
    get_config,
)
from .models import (
    InspectionSheet, InspectionWearMeasurement, InterventionSheet, InterventionTask, MaintenanceOverride, MileageEntry,
    TaskCatalog, TechnicalControl, TechnicalControlRule,
)
from .test_technical_control import TechnicalControlAPIBase

User = get_user_model()

D = datetime.date
DAY = datetime.timedelta(days=1)


class BlockingBase(TechnicalControlAPIBase):

    def setUp(self):
        super().setUp()
        self.pads = TaskCatalog.objects.create(name='Plaquettes', vehicle_types=['voiture'], is_wear_task=True)
        self.belt = TaskCatalog.objects.create(name='Courroie', vehicle_types=['voiture'], km_periodicity=5000, is_critical=True)
        self.oil = TaskCatalog.objects.create(name='Vidange', vehicle_types=['voiture'], km_periodicity=5000)

    # ── helpers ──

    def entry(self, value, date, source='creation', vehicle=None):
        return MileageEntry.objects.create(vehicle=vehicle or self.vehicle, value=value, date=date, source=source,
                                           author=self.garagiste)

    def intervention(self, date, mileage, tasks=(), status='validated', vehicle=None):
        sheet = InterventionSheet.objects.create(vehicle=vehicle or self.vehicle, created_by=self.garagiste,
                                                 status=status, start_date=date, start_mileage=mileage)
        for task in tasks:
            InterventionTask.objects.create(sheet=sheet, type='done', catalog_task=task)
        return sheet

    def measure(self, date, level, task=None, mileage=9000):
        sheet = InspectionSheet.objects.create(vehicle=self.vehicle, created_by=self.garagiste, status='validated',
                                               start_date=date, start_mileage=mileage)
        InspectionWearMeasurement.objects.create(sheet=sheet, catalog_task=task or self.pads, level=level)
        return sheet

    def ct(self, date, result='favorable', vehicle=None, **extra):
        return TechnicalControl.objects.create(vehicle=vehicle or self.vehicle, created_by=self.garagiste, date=date,
                                               result=result, mileage=9000, scan='garage/technical_control/x.pdf', **extra)

    def codes(self, vehicle=None):
        return sorted(c['code'] for c in get_blocking_conditions(vehicle or self.vehicle))


class BlockingConditionsTestCase(BlockingBase):

    def test_no_condition_without_data(self):
        self.assertEqual(get_blocking_conditions(self.vehicle), [])
        self.assertEqual(get_vehicle_alert_level(self.vehicle), {'level': 'none', 'triggers': []})

    # ── contrôle technique ──

    def test_ct_expired_is_immobilized_and_never_overridable(self):
        control = self.ct(add_months(self.today, -25))
        [condition] = get_blocking_conditions(self.vehicle)
        self.assertEqual(condition['key'], f'ct_immobilized:{control.id}')
        self.assertFalse(condition['overridable'])
        self.assertIn('CT expiré le', condition['label'])

    def test_ct_critical_defects_from_next_day(self):
        control = self.ct(self.today, result='critical_defects')
        self.assertEqual(self.codes(), ['ct_counter_visit_pending'])  # le jour même : contre-visite attendue
        TechnicalControl.objects.filter(pk=control.pk).update(date=self.today - DAY)
        self.assertEqual(self.codes(), ['ct_immobilized'])  # dès le lendemain

    def test_ct_major_defects_blocks_only_with_setting(self):
        control = self.ct(self.today - 10 * DAY, result='major_defects')
        [condition] = get_blocking_conditions(self.vehicle)
        self.assertEqual(condition['key'], f'ct_counter_visit_pending:{control.id}')
        self.assertTrue(condition['overridable'])
        config = get_config()
        config.ct_major_defects_block = False
        config.save()
        self.assertEqual(get_blocking_conditions(self.vehicle), [])
        level = get_vehicle_alert_level(self.vehicle)
        self.assertEqual(level['level'], 'imminent')
        self.assertEqual(level['triggers'][0]['code'], 'ct_counter_visit_pending')

    def test_no_ct_or_ct_not_required_is_not_a_condition(self):
        self.ct(add_months(self.today, -40), vehicle=self.scooter)
        TechnicalControlRule.objects.filter(vehicle_type='scouter').update(required=False)
        self.assertEqual(get_blocking_conditions(self.scooter), [])
        self.assertEqual(get_blocking_conditions(self.vehicle), [])  # aucun CT enregistré

    # ── usure ──

    def test_wear_critical_even_if_task_not_critical_and_not_lifted_by_higher_measure(self):
        first = self.measure(self.today - 20 * DAY, 1)
        self.measure(self.today - 10 * DAY, 9)
        [condition] = get_blocking_conditions(self.vehicle)
        self.assertEqual(condition['key'], f'wear_critical:{self.pads.id}:{first.id}')
        worse = self.measure(self.today - 5 * DAY, 0)  # aggravation : nouvelle clé, donc nouveau blocage
        self.assertEqual(get_blocking_conditions(self.vehicle)[0]['key'], f'wear_critical:{self.pads.id}:{worse.id}')
        self.assertTrue(condition['overridable'])
        self.assertIn('Plaquettes : usure 1/10', condition['label'])

    def test_wear_critical_lifted_by_fitting_even_same_day(self):
        self.measure(self.today - 10 * DAY, 2)
        self.assertEqual(self.codes(), ['wear_critical'])
        self.intervention(self.today - 10 * DAY, 9100, [self.pads])  # même jour : le contrôle précède la réparation
        self.assertEqual(self.codes(), [])

    # ── kilométrage ──

    def test_km_since_creation_entry(self):
        creation = self.entry(1000, self.today - 400 * DAY)
        [condition] = get_blocking_conditions(self.vehicle)
        self.assertEqual(condition['key'], f'km_since_intervention:entry-{creation.id}')
        self.assertIn('9 000 km', condition['label'])

    def test_km_reference_prefers_migrated_entry_then_intervention(self):
        self.entry(1000, self.today - 400 * DAY)
        migrated = self.entry(1500, self.today - 300 * DAY, source='migration')
        self.assertEqual(get_blocking_conditions(self.vehicle)[0]['key'], f'km_since_intervention:entry-{migrated.id}')
        self.entry(5000, self.today - 200 * DAY, source='contract')
        self.assertEqual(get_blocking_conditions(self.vehicle), [])  # 10 000 − 5 000 ≤ 8 000
        MileageEntry.objects.filter(source='contract').delete()
        sheet = self.intervention(self.today - 5 * DAY, 9000, [self.oil])
        self.assertEqual(get_blocking_conditions(self.vehicle), [])
        sheet.delete()

    def test_km_reference_uses_corrected_value(self):
        entry = self.entry(1000, self.today - 400 * DAY)
        MileageEntry.objects.filter(pk=entry.pk).update(is_corrected=True)
        MileageEntry.objects.create(vehicle=self.vehicle, value=4000, date=entry.date, source='correction',
                                    corrects=entry, author=self.garagiste)
        self.assertEqual(get_blocking_conditions(self.vehicle), [])  # 10 000 − 4 000

    def test_validated_sheet_without_done_task_does_not_reset_km(self):
        self.entry(1000, self.today - 400 * DAY)
        sheet = self.intervention(self.today - 2 * DAY, 9900)  # aucune tâche réalisée
        self.assertEqual(self.codes(), ['km_since_last_intervention'])
        InterventionTask.objects.create(sheet=sheet, type='done', catalog_task=self.oil)
        self.assertEqual(self.codes(), [])

    def test_inspection_never_resets_km(self):
        self.entry(1000, self.today - 400 * DAY)
        self.measure(self.today - 2 * DAY, 9, task=self.pads, mileage=9900)
        self.assertEqual(self.codes(), ['km_since_last_intervention'])

    # ── tâche critique ──

    def test_critical_wear_task_measured_critical_gives_only_wear_critical(self):
        brakes = TaskCatalog.objects.create(name='Disques', vehicle_types=['voiture'], is_wear_task=True,
                                            is_critical=True, km_periodicity=5000)
        self.intervention(self.today - 100 * DAY, 4000, [brakes])  # échéance km dépassée aussi
        self.measure(self.today - 2 * DAY, 1, task=brakes)
        self.assertEqual(self.codes(), ['wear_critical'])

    def test_r_on_control_day_blocks_even_without_major_defects_setting(self):
        config = get_config()
        config.ct_major_defects_block = False
        config.save()
        self.ct(self.today, result='critical_defects')
        self.assertEqual(self.codes(), ['ct_counter_visit_pending'])

    def test_critical_task_overdue_by_due_km(self):
        sheet = self.intervention(self.today - 100 * DAY, 4000, [self.belt])
        task = sheet.tasks.get()
        [condition] = get_blocking_conditions(self.vehicle)
        self.assertEqual(condition['key'], f'critical_task_overdue:{self.belt.id}:{task.id}')

    def test_non_critical_overdue_task_is_only_an_alert(self):
        self.intervention(self.today - 100 * DAY, 4000, [self.oil])
        self.assertEqual(get_blocking_conditions(self.vehicle), [])
        level = get_vehicle_alert_level(self.vehicle)
        self.assertEqual((level['level'], level['triggers'][0]['code']), ('imminent', 'task_overdue'))


class AlertLevelTestCase(BlockingBase):

    def test_ct_expiring_soon(self):
        self.ct(add_months(self.today, -24) + 5 * DAY)
        level = get_vehicle_alert_level(self.vehicle)
        self.assertEqual((level['level'], level['triggers'][0]['code']), ('imminent', 'ct_expiring_soon'))

    def test_wear_alert(self):
        self.measure(self.today - 3 * DAY, 4)
        level = get_vehicle_alert_level(self.vehicle)
        self.assertEqual((level['level'], level['triggers'][0]['code']), ('imminent', 'wear_alert'))

    def test_open_sheet_ongoing_then_stale(self):
        sheet = self.intervention(None, None, status='open')
        self.assertEqual(get_vehicle_alert_level(self.vehicle)['level'], 'ongoing')
        InterventionSheet.objects.filter(pk=sheet.pk).update(created_at=timezone.now() - datetime.timedelta(days=3))
        level = get_vehicle_alert_level(self.vehicle)
        self.assertEqual((level['level'], level['triggers'][0]['code']), ('imminent', 'open_sheet_stale'))

    def test_wear_alert_even_when_due_date_is_close_and_to_plan_alone_is_not_an_alert(self):
        soon = TaskCatalog.objects.create(name='Pneus', vehicle_types=['voiture'], is_wear_task=True,
                                          km_periodicity=6500, soon_km=1000)
        self.intervention(self.today - 50 * DAY, 4000, [soon])  # 500 km restants : « à prévoir » par échéance
        self.assertEqual(get_vehicle_alert_level(self.vehicle), {'level': 'none', 'triggers': []})
        self.measure(self.today - 2 * DAY, 4, task=soon)
        level = get_vehicle_alert_level(self.vehicle)
        self.assertEqual((level['level'], level['triggers'][0]['code']), ('imminent', 'wear_alert'))

    def test_blocking_wins(self):
        self.measure(self.today - 3 * DAY, 1)
        self.intervention(None, None, status='open')
        self.assertEqual(get_vehicle_alert_level(self.vehicle)['level'], 'blocking')

    def test_fleet_constant_queries_and_timing(self):
        def run(vehicles):
            with CaptureQueriesContext(connection) as ctx:
                get_fleet_alerts(vehicles)
            return len(ctx.captured_queries)
        self.measure(self.today - 3 * DAY, 1)
        self.ct(self.today - 10 * DAY, result='major_defects')
        one = run([self.vehicle])
        fleet = [self.make_vehicle(f'ZZ-{i:03d}-ZZ', 1000 + i, self.action_a, 20000) for i in range(19)]
        for vehicle in fleet[:5]:
            self.entry(1000, self.today - 100 * DAY, vehicle=vehicle)
            self.ct(self.today - 20 * DAY, vehicle=vehicle)
        self.assertEqual(run([self.vehicle, *fleet]), one)
        many = [self.make_vehicle(f'YY-{i:03d}-YY', 2000 + i, self.action_a, 20000) for i in range(180)]
        start = time.perf_counter()
        result = get_fleet_alerts([self.vehicle, *fleet, *many])
        elapsed = time.perf_counter() - start
        self.assertEqual(len(result), 200)
        print(f'\n[4.3] get_fleet_alerts sur 200 véhicules : {elapsed * 1000:.0f} ms')
        self.assertLess(elapsed, 2)  # cible 100 ms en production ; marge pour la base de test


class GuardsBase(BlockingBase):

    def setUp(self):
        super().setUp()
        self.beneficiary = Beneficiary.objects.create(
            first_name='Jean', last_name='Dupont', phone='0600000000', address='1 rue Test', email='j@test.com',
            city='Paris', postal_code='75001', action=self.action_a,
        )
        # Outrepasse en faisant l'action elle-même : il faut aussi le droit de l'action (contrat, véhicule)
        self.manager = User.objects.create_user(
            username='rr@test.com', email='rr@test.com', password='pass', phone='0600000106', first_name='rr', last_name='Test',
        )
        self.manager.actions.set([self.action_a])
        self.manager.current_action = self.action_a
        self.manager.save()
        for group in ('Référents', 'Responsable référents'):
            self.manager.groups.add(Group.objects.get(name=group))

    def contract_payload(self, end_in_days=30, vehicle=None):
        return {
            'vehicle': (vehicle or self.vehicle).pk, 'beneficiary': self.beneficiary.pk, 'referent': self.referent.pk,
            'start_date': str(self.today), 'end_date': str(self.today + end_in_days * DAY),
            'price': 500, 'deposit': 100, 'depositPaymentMode': 'cash', 'status': 'pending',
        }

    REASON = 'Pièce commandée, trajet court validé'

    def create_contract(self, reason=None, user=None, **kwargs):
        """reason : outrepassement envoyé avec l'action (par défaut par un responsable)."""
        self.client.force_authenticate(user=user or (self.manager if reason else self.referent))
        payload = self.contract_payload(**kwargs)
        if reason is not None:
            payload['override_reason'] = reason
        return self.client.post('/api/contract/', payload, format='json')

    def set_available(self, reason=None, user=None):
        self.client.force_authenticate(user=user or (self.manager if reason else self.referent))
        data = {'status': 'available'}
        if reason is not None:
            data['override_reason'] = reason
        return self.client.patch(f'/api/vehicle/{self.vehicle.id}/', data, format='json')


class GuardsTestCase(GuardsBase):

    # ── création de contrat ──

    def test_contract_refused_with_explicit_conditions(self):
        self.measure(self.today - 3 * DAY, 1)
        response = self.create_contract()
        self.assertEqual(response.status_code, 400)
        [condition] = response.data['blocking_conditions']
        self.assertEqual(condition['code'], 'wear_critical')
        self.assertIs(condition['overridable'], True)
        self.assertFalse(Contract.objects.exists())

    def test_contract_on_vehicle_in_maintenance(self):
        self.vehicle.status = 'maintenance'
        self.vehicle.save()
        response = self.create_contract()
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.data['blocking_conditions'][0]['key'], f'status_maintenance:{self.vehicle.id}')
        # Avec une condition calculée, « en maintenance » ne s'ajoute pas (D2)
        self.measure(self.today - 2 * DAY, 1)
        self.assertEqual([c['code'] for c in self.create_contract().data['blocking_conditions']], ['wear_critical'])

    def test_contract_checked_with_declared_start_kilometer(self):
        self.entry(5000, self.today - 100 * DAY)
        payload = self.contract_payload()
        payload['start_kilometer'] = 14000  # 9 000 km depuis la référence, au-delà de 8 000
        self.client.force_authenticate(user=self.referent)
        response = self.client.post('/api/contract/', payload, format='json')
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.data['blocking_conditions'][0]['code'], 'km_since_last_intervention')

    def test_contract_moved_to_blocked_vehicle_and_closed_contract_corrected_without_check(self):
        other = self.make_vehicle('EE-405-EE', 45, self.action_a, 5000)
        self.measure(self.today - 2 * DAY, 1)  # le véhicule principal est bloqué
        contract = Contract.objects.create(
            vehicle=other, beneficiary=self.beneficiary, start_date=self.today, end_date=self.today + 20 * DAY,
            price=500, deposit=100, start_kilometer=5000, referent=self.referent, action=self.action_a, status='pending',
        )
        self.client.force_authenticate(user=self.referent)
        response = self.client.patch(f'/api/contract/{contract.id}/', {'vehicle': self.vehicle.id}, format='json')
        self.assertEqual(response.status_code, 400)
        Contract.objects.filter(pk=contract.pk).update(vehicle=self.vehicle, status='over')
        response = self.client.patch(f'/api/contract/{contract.id}/', {'end_date': str(self.today + 40 * DAY)}, format='json')
        self.assertEqual(response.status_code, 200, response.data)

    def test_contract_ct_expiring_before_end_is_never_overridable(self):
        control = self.ct(add_months(self.today, -24) + 11 * DAY)  # valable encore 10 jours (< 14)
        response = self.create_contract(end_in_days=30)
        [condition] = response.data['blocking_conditions']
        self.assertEqual((condition['key'], condition['overridable']), (f'ct_before_contract_end:{control.id}', False))
        self.assertIn('avant la fin du contrat prévue le', condition['label'])
        response = self.create_contract(self.REASON, end_in_days=30)
        self.assertEqual(response.status_code, 400)
        self.assertFalse(MaintenanceOverride.objects.exists())
        # Contrat plus court : seulement « expire bientôt », outrepassable
        response = self.create_contract(end_in_days=5)
        self.assertEqual(response.data['blocking_conditions'][0]['code'], 'ct_expiring_soon')
        response = self.create_contract(self.REASON, end_in_days=5)
        self.assertEqual(response.status_code, 201, response.data)
        override = MaintenanceOverride.objects.get()
        self.assertEqual((override.context, override.contract_id, override.vehicle_status),
                         ('contract_create', response.data['id'], 'available'))

    def test_contract_created_without_condition(self):
        response = self.create_contract()
        self.assertEqual(response.status_code, 201, response.data)
        self.vehicle.refresh_from_db()
        self.assertEqual(self.vehicle.status, 'rented')

    # ── prolongation et renouvellement ──

    def test_extension_and_renewal_checked(self):
        self.ct(add_months(self.today, -24) + 40 * DAY)  # valable encore 39 jours
        contract = Contract.objects.create(
            vehicle=self.vehicle, beneficiary=self.beneficiary, start_date=self.today, end_date=self.today + 20 * DAY,
            price=500, deposit=100, start_kilometer=10000, referent=self.referent, action=self.action_a,
            status='pending',
        )
        self.vehicle.status = 'rented'
        self.vehicle.save()
        self.client.force_authenticate(user=self.referent)
        response = self.client.patch(f'/api/contract/{contract.id}/', {'end_date': str(self.today + 60 * DAY)}, format='json')
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.data['blocking_conditions'][0]['code'], 'ct_before_contract_end')
        response = self.client.patch(f'/api/contract/{contract.id}/', {'end_date': str(self.today + 10 * DAY)}, format='json')
        self.assertEqual(response.status_code, 200, response.data)
        payload = self.contract_payload()
        payload.update(start_date=str(contract.end_date + 5 * DAY), end_date=str(self.today + 90 * DAY),
                       closing={'end_kilometer': 10500, 'price': 500, 'deposit': 100, 'discount': 0})
        contract.refresh_from_db()
        payload['start_date'] = str(max(contract.end_date, self.today))
        response = self.client.post(f'/api/contract/{contract.id}/renew/', payload, format='json')
        self.assertEqual(response.status_code, 400)
        contract.refresh_from_db()
        self.assertEqual(contract.status, 'pending')  # rien n'a été clôturé

    def test_extension_and_renewal_overridden_with_reason(self):
        self.measure(self.today - 2 * DAY, 1)  # usure critique : outrepassable
        contract = Contract.objects.create(
            vehicle=self.vehicle, beneficiary=self.beneficiary, start_date=self.today, end_date=self.today + 20 * DAY,
            price=500, deposit=100, start_kilometer=10000, referent=self.referent, action=self.action_a,
            status='pending',
        )
        self.vehicle.status = 'rented'
        self.vehicle.save()
        self.client.force_authenticate(user=self.manager)
        url = f'/api/contract/{contract.id}/'
        self.assertEqual(self.client.patch(url, {'end_date': str(self.today + 30 * DAY)}, format='json').status_code, 400)
        response = self.client.patch(url, {'end_date': str(self.today + 30 * DAY), 'override_reason': self.REASON}, format='json')
        self.assertEqual(response.status_code, 200, response.data)
        extension = MaintenanceOverride.objects.get()
        self.assertEqual((extension.contract_id, extension.vehicle_status), (contract.id, 'rented'))

        payload = self.contract_payload()
        payload.update(start_date=str(self.today + 30 * DAY), end_date=str(self.today + 60 * DAY),
                       closing={'end_kilometer': 10500, 'price': 500, 'deposit': 100, 'discount': 0})
        self.assertEqual(self.client.post(f'{url}renew/', payload, format='json').status_code, 400)
        payload['override_reason'] = self.REASON
        response = self.client.post(f'{url}renew/', payload, format='json')
        self.assertEqual(response.status_code, 201, response.data)
        renewal = MaintenanceOverride.objects.exclude(pk=extension.pk).get()
        self.assertEqual(renewal.contract_id, response.data['id'])

    # ── remise en disponible et outrepassement ──

    def test_set_available_blocked_then_overridden_then_blocked_again(self):
        self.vehicle.status = 'maintenance'
        self.vehicle.save()
        self.measure(self.today - 5 * DAY, 1)
        self.assertEqual(self.set_available().status_code, 400)
        response = self.set_available(self.REASON)
        self.assertEqual(response.status_code, 200, response.data)
        override = MaintenanceOverride.objects.get()
        self.assertEqual(override.condition_keys, [get_blocking_conditions(self.vehicle)[0]['key']])
        self.assertEqual((override.context, override.reason, override.vehicle_status, override.created_by),
                         ('set_available', self.REASON, 'maintenance', self.manager))
        # L'outrepassement ne servait qu'à cette action : même condition, nouveau blocage
        self.vehicle.status = 'maintenance'
        self.vehicle.save()
        self.assertEqual(self.set_available().status_code, 400)

    def test_override_refused_for_legal_immobilization_or_without_permission(self):
        self.vehicle.status = 'maintenance'
        self.vehicle.save()
        self.ct(add_months(self.today, -30))
        response = self.set_available(self.REASON)
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.data['blocking_conditions'][0]['code'], 'ct_immobilized')
        self.assertFalse(MaintenanceOverride.objects.exists())
        TechnicalControl.objects.all().delete()
        self.measure(self.today - 2 * DAY, 1)
        self.assertEqual(self.set_available(self.REASON, user=self.referent).status_code, 403)
        self.assertEqual(self.set_available('   ').status_code, 400)  # raison vide : pas d'outrepassement
        self.assertFalse(MaintenanceOverride.objects.exists())
        self.vehicle.refresh_from_db()
        self.assertEqual(self.vehicle.status, 'maintenance')

    def test_override_reason_without_condition_records_nothing(self):
        self.vehicle.status = 'maintenance'
        self.vehicle.save()
        self.assertEqual(self.set_available(self.REASON, user=self.referent).status_code, 200)
        self.assertFalse(MaintenanceOverride.objects.exists())

    def test_contract_override_covers_all_overridable_conditions(self):
        self.measure(self.today - 5 * DAY, 1)
        self.entry(5000, self.today - 100 * DAY)
        payload = self.contract_payload()
        payload.update(start_kilometer=14000, override_reason=self.REASON)
        payload['vehicle'] = self.vehicle.pk
        self.client.force_authenticate(user=self.manager)
        response = self.client.post('/api/contract/', payload, format='json')
        self.assertEqual(response.status_code, 201, response.data)  # usure et 8 000 km : tous deux outrepassables
        self.assertEqual(sorted(c.split(':')[0] for c in MaintenanceOverride.objects.get().condition_keys),
                         ['km_since_intervention', 'wear_critical'])

    def test_set_available_checked_with_sent_kilometer(self):
        self.vehicle.status = 'maintenance'
        self.vehicle.save()
        self.entry(5000, self.today - 100 * DAY)
        self.client.force_authenticate(user=self.referent)
        response = self.client.patch(f'/api/vehicle/{self.vehicle.id}/', {'status': 'available', 'kilometer': 14000}, format='json')
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.data['blocking_conditions'][0]['code'], 'km_since_last_intervention')

    # ── fin et suppression de contrat ──

    def test_end_of_contract_puts_vehicle_in_maintenance(self):
        self.measure(self.today - 2 * DAY, 1)
        contract = Contract.objects.create(
            vehicle=self.vehicle, beneficiary=self.beneficiary, start_date=self.today - 10 * DAY, end_date=self.today,
            price=500, deposit=100, start_kilometer=10000, referent=self.referent, action=self.action_a,
            status='pending',
        )
        self.vehicle.status = 'rented'
        self.vehicle.save()
        self.client.force_authenticate(user=self.referent)
        response = self.client.patch(f'/api/contract/{contract.id}/end/',
                                     {'end_kilometer': 10300, 'price': 500, 'deposit': 100, 'discount': 0})
        self.assertEqual(response.status_code, 200, response.data)
        self.vehicle.refresh_from_db()
        self.assertEqual(self.vehicle.status, 'maintenance')

    def test_end_of_contract_without_condition_stays_available(self):
        contract = Contract.objects.create(
            vehicle=self.vehicle, beneficiary=self.beneficiary, start_date=self.today - 10 * DAY, end_date=self.today,
            price=500, deposit=100, start_kilometer=10000, referent=self.referent, action=self.action_a,
            status='pending',
        )
        self.client.force_authenticate(user=self.referent)
        self.client.patch(f'/api/contract/{contract.id}/end/', {'end_kilometer': 10300, 'price': 500, 'deposit': 100, 'discount': 0})
        self.vehicle.refresh_from_db()
        self.assertEqual(self.vehicle.status, 'available')

    def test_destroy_within_15_minutes_sets_available_without_check(self):
        response = self.create_contract()
        self.measure(self.today - 2 * DAY, 1)
        self.client.force_authenticate(user=self.referent)
        self.assertEqual(self.client.delete(f"/api/contract/{response.data['id']}/").status_code, 204)
        self.vehicle.refresh_from_db()
        self.assertEqual(self.vehicle.status, 'available')

    def test_destroy_within_15_minutes_restores_maintenance_of_overridden_contract(self):
        self.vehicle.status = 'maintenance'
        self.vehicle.save()
        self.measure(self.today - 2 * DAY, 1)
        response = self.create_contract(self.REASON)
        self.assertEqual(response.status_code, 201, response.data)
        override = MaintenanceOverride.objects.get()
        self.assertEqual((override.contract_id, override.vehicle_status), (response.data['id'], 'maintenance'))
        self.client.force_authenticate(user=self.referent)
        self.assertEqual(self.client.delete(f"/api/contract/{response.data['id']}/").status_code, 204)
        self.vehicle.refresh_from_db()
        self.assertEqual(self.vehicle.status, 'maintenance')


class VehicleStatusAPITestCase(GuardsBase):
    """Story 4.4 : changement de statut depuis le garage, sans droit sur le reste de la fiche véhicule."""

    def post_status(self, user, status='available', reason=None, vehicle=None):
        self.client.force_authenticate(user=user)
        data = {'status': status, **({'override_reason': reason} if reason is not None else {})}
        return self.client.post(f'/api/garage/vehicle/{(vehicle or self.vehicle).id}/status/', data, format='json')

    def status_of(self, vehicle=None):
        vehicle = vehicle or self.vehicle
        vehicle.refresh_from_db()
        return vehicle.status

    def test_garagiste_changes_status_and_the_vehicle(self):
        self.assertEqual(self.post_status(self.garagiste, 'maintenance').status_code, 200)
        self.assertEqual(self.status_of(), 'maintenance')
        self.assertEqual(self.post_status(self.garagiste).status_code, 200)
        self.assertEqual(self.status_of(), 'available')
        # Story 5.3 : le groupe « Garagiste » a aussi api.change_vehicle
        response = self.client.patch(f'/api/vehicle/{self.vehicle.id}/', {'color': 'rouge'}, format='json')
        self.assertEqual(response.status_code, 200)

    def test_scope_and_permission(self):
        self.assertEqual(self.post_status(self.garagiste, 'maintenance', vehicle=self.vehicle_b).status_code, 200)  # autre Action du garagiste
        self.assertEqual(self.post_status(self.garagiste, 'maintenance', vehicle=self.vehicle_c).status_code, 404)
        self.assertEqual(self.post_status(self.nobody, 'maintenance').status_code, 403)
        self.assertEqual(self.post_status(self.referent, 'maintenance').status_code, 200)  # api.change_vehicle

    def test_rented_status_is_never_set_nor_left(self):
        self.assertEqual(self.post_status(self.garagiste, 'rented').status_code, 400)
        self.vehicle.status = 'rented'
        self.vehicle.save()
        self.assertEqual(self.post_status(self.garagiste).status_code, 400)
        self.assertEqual(self.status_of(), 'rented')

    def test_archived_vehicle_is_refused(self):
        self.vehicle.status = 'maintenance'
        self.vehicle.archived = True
        self.vehicle.save()
        self.assertEqual(self.post_status(self.garagiste).status_code, 400)
        self.assertEqual(self.status_of(), 'maintenance')

    def test_status_permission_given_to_garagiste_group(self):
        self.assertTrue(Group.objects.get(name='Garagiste').permissions.filter(codename='change_vehicle_status').exists())
        for group in ('Responsable garagiste', 'Responsable référents'):
            self.assertTrue(Group.objects.get(name=group).permissions.filter(codename='override_maintenance_block').exists())

    def test_blocked_vehicle_needs_a_manager_override(self):
        self.measure(self.today - 5 * DAY, 1)
        self.post_status(self.garagiste, 'maintenance')
        response = self.post_status(self.garagiste)
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.data['blocking_conditions'][0]['code'], 'wear_critical')
        self.assertEqual(self.post_status(self.garagiste, reason=self.REASON).status_code, 403)
        self.assertEqual(self.status_of(), 'maintenance')
        self.assertEqual(self.post_status(self.responsable, reason=self.REASON).status_code, 200)
        self.assertEqual(self.status_of(), 'available')
        override = MaintenanceOverride.objects.get()
        self.assertEqual((override.context, override.created_by, override.vehicle_status),
                         ('set_available', self.responsable, 'maintenance'))


class ReturnCheckTestCase(GuardsBase):
    """Story 4.4 : raisons du passage en maintenance affichées avant la clôture."""

    def check(self, contract_id, **params):
        self.client.force_authenticate(user=self.referent)
        return self.client.get(f'/api/contract/{contract_id}/return-check/', params)

    def test_reasons_and_override_of_the_contract(self):
        self.measure(self.today - 5 * DAY, 1)
        contract_id = self.create_contract(self.REASON).data['id']
        response = self.check(contract_id)
        self.assertEqual(response.status_code, 200)
        self.assertEqual([c['code'] for c in response.data['blocking_conditions']], ['wear_critical'])
        self.assertEqual([o['reason'] for o in response.data['overrides']], [self.REASON])
        self.assertEqual(response.data['overrides'][0]['created_by'], 'rr Test')

    def test_override_found_through_the_renewed_contract(self):
        self.measure(self.today - 5 * DAY, 1)
        first = Contract.objects.get(pk=self.create_contract(self.REASON).data['id'])
        renewal = Contract.objects.create(
            vehicle=self.vehicle, beneficiary=self.beneficiary, start_date=self.today, end_date=self.today + 30 * DAY,
            price=500, deposit=100, start_kilometer=10000, referent=self.referent, action=self.action_a,
            status='pending', renewed_from=first,
        )
        self.assertEqual([o['reason'] for o in self.check(renewal.id).data['overrides']], [self.REASON])

    def test_return_kilometer_can_add_a_condition(self):
        self.entry(5000, self.today - 100 * DAY)
        contract_id = self.create_contract().data['id']
        self.assertEqual(self.check(contract_id).data, {'blocking_conditions': [], 'overrides': []})
        self.vehicle.refresh_from_db()
        before = self.vehicle.kilometer
        response = self.check(contract_id, end_kilometer=14000)
        self.assertEqual([c['code'] for c in response.data['blocking_conditions']], ['km_since_last_intervention'])
        self.vehicle.refresh_from_db()
        self.assertEqual(self.vehicle.kilometer, before)  # simple aperçu

    def test_renewal_keeps_the_vehicle_rented(self):
        self.measure(self.today - 5 * DAY, 1)
        contract_id = self.create_contract(self.REASON).data['id']
        self.client.force_authenticate(user=self.manager)
        payload = {**self.contract_payload(end_in_days=60), 'start_date': str(self.today + 30 * DAY),
                   'closing': {'end_kilometer': 10000, 'price': 500, 'deposit': 100, 'discount': 0}}
        self.assertEqual(self.client.post(f'/api/contract/{contract_id}/renew/', payload, format='json').status_code, 400)
        payload['override_reason'] = self.REASON
        response = self.client.post(f'/api/contract/{contract_id}/renew/', payload, format='json')
        self.assertEqual(response.status_code, 201, response.data)
        self.vehicle.refresh_from_db()
        self.assertEqual(self.vehicle.status, 'rented')


class ValidationWarningTestCase(GuardsBase):
    """Story 4.6 : avertissement avant qu'une fiche validée mette le véhicule en maintenance."""

    def setUp(self):
        super().setUp()
        TaskCatalog.objects.filter(pk=self.pads.pk).update(measured_in_inspection=True)

    def open_inspection(self, pads_level, mileage=10100):
        from .serializers import get_measurable_tasks
        sheet = InspectionSheet.objects.create(vehicle=self.vehicle, created_by=self.garagiste, status='open',
                                               start_date=self.today, start_mileage=mileage)
        for task in get_measurable_tasks(self.vehicle):
            InspectionWearMeasurement.objects.create(sheet=sheet, catalog_task=task,
                                                     level=pads_level if task == self.pads else 9)
        return sheet

    def validate(self, sheet, kind='inspection', **data):
        self.client.force_authenticate(user=self.garagiste)
        return self.client.post(f'/api/garage/{kind}/{sheet.id}/validate/', data, format='json')

    def confirm(self, sheet, kind='inspection', **data):
        """Premier envoi (demande de confirmation), puis renvoi avec les clés des conditions montrées."""
        first = self.validate(sheet, kind, **data)
        self.assertTrue(first.data['requires_confirmation'], first.data)
        keys = [condition['key'] for condition in first.data['blocking_conditions']]
        return self.validate(sheet, kind, confirmed_conditions=keys, **data)

    def assert_nothing_written(self, sheet, status='available', kilometer=10000):
        sheet.refresh_from_db()
        self.vehicle.refresh_from_db()
        self.assertEqual(sheet.status, 'open')
        self.assertFalse(MileageEntry.objects.filter(source_id=sheet.id).exists())
        self.assertEqual((self.vehicle.status, self.vehicle.kilometer), (status, kilometer))

    def test_critical_wear_asks_for_confirmation_and_writes_nothing(self):
        sheet = self.open_inspection(1)
        response = self.validate(sheet)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertTrue(response.data['requires_confirmation'])
        self.assertFalse(response.data['vehicle_rented'])
        self.assertEqual([c['code'] for c in response.data['blocking_conditions']], ['wear_critical'])
        self.assertIn('action', response.data['blocking_conditions'][0])
        self.assert_nothing_written(sheet)

    def test_confirmed_validates_and_puts_vehicle_in_maintenance(self):
        sheet = self.open_inspection(1)
        response = self.confirm(sheet)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertNotIn('requires_confirmation', response.data)
        self.assertEqual(response.data['vehicle']['status'], 'maintenance')
        sheet.refresh_from_db()
        self.vehicle.refresh_from_db()
        self.assertEqual((sheet.status, self.vehicle.status, self.vehicle.kilometer), ('validated', 'maintenance', 10100))

    def test_rented_vehicle_is_announced_and_stays_rented(self):
        self.vehicle.status = 'rented'
        self.vehicle.save()
        sheet = self.open_inspection(1)
        response = self.validate(sheet)
        self.assertTrue(response.data['requires_confirmation'])
        self.assertTrue(response.data['vehicle_rented'])
        self.assert_nothing_written(sheet, status='rented')
        self.assertEqual(self.confirm(sheet).status_code, 200)
        sheet.refresh_from_db()
        self.vehicle.refresh_from_db()
        self.assertEqual((sheet.status, self.vehicle.status), ('validated', 'rented'))

    def test_no_warning_without_condition_or_when_already_in_maintenance(self):
        sheet = self.open_inspection(9)
        response = self.validate(sheet)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertNotIn('requires_confirmation', response.data)
        self.vehicle.refresh_from_db()
        self.assertEqual(self.vehicle.status, 'available')

        self.vehicle.status = 'maintenance'
        self.vehicle.save()
        sheet = self.open_inspection(1, mileage=10200)
        response = self.validate(sheet)
        self.assertNotIn('requires_confirmation', response.data)
        sheet.refresh_from_db()
        self.assertEqual(sheet.status, 'validated')

    def test_critical_measure_validated_after_same_day_fitting_blocks(self):
        # Story 5.7 (démo du 22/12) : pose validée, puis mesure critique du même jour validée après
        fitting = InterventionSheet.objects.create(vehicle=self.vehicle, created_by=self.garagiste, status='open',
                                                   start_date=self.today, start_mileage=10050)
        InterventionTask.objects.create(sheet=fitting, type='done', catalog_task=self.pads, wear_level=10)
        self.assertEqual(self.validate(fitting, 'intervention').status_code, 200)
        fitting.refresh_from_db()
        self.assertIsNotNone(fitting.validated_at)

        sheet = self.open_inspection(1)
        self.assertEqual(self.confirm(sheet).status_code, 200)
        self.assertEqual(self.codes(), ['wear_critical'])
        self.vehicle.refresh_from_db()
        self.assertEqual(self.vehicle.status, 'maintenance')
        response = self.set_available()
        self.assertEqual(response.status_code, 400, response.data)
        self.assertIn('wear_critical', str(response.data))

    def test_intervention_keeps_its_validation_time_when_modified(self):
        sheet = InterventionSheet.objects.create(vehicle=self.vehicle, created_by=self.garagiste, status='open',
                                                 start_date=self.today, start_mileage=10050)
        self.assertIsNone(sheet.validated_at)
        self.assertEqual(self.validate(sheet, 'intervention').status_code, 200)
        sheet.refresh_from_db()
        validated_at = sheet.validated_at
        self.assertIsNotNone(validated_at)
        response = self.client.patch(f'/api/garage/intervention/{sheet.id}/', {'end_date': str(self.today)}, format='json')
        self.assertEqual(response.status_code, 200, response.data)
        shown = self.client.get(f'/api/garage/intervention/{sheet.id}/').data['validated_at']
        self.assertEqual(shown, serializers.DateTimeField().to_representation(validated_at))
        sheet.refresh_from_db()
        self.assertEqual(sheet.validated_at, validated_at)
        self.assertGreater(sheet.updated_at, validated_at)

    def test_daily_check_puts_vehicle_in_maintenance_after_same_day_critical_measure(self):
        from io import StringIO
        from django.core.management import call_command
        fitting = self.intervention(self.today, 10050, [self.pads])
        measure = self.measure(self.today, 1, mileage=10100)
        InterventionSheet.objects.filter(pk=fitting.pk).update(validated_at=timezone.now() - datetime.timedelta(minutes=16))
        InspectionSheet.objects.filter(pk=measure.pk).update(validated_at=timezone.now())
        self.assertEqual(self.vehicle.status, 'available')
        with self.captureOnCommitCallbacks(execute=True):
            call_command('garage_daily_check', stdout=StringIO(), stderr=StringIO())
        self.vehicle.refresh_from_db()
        self.assertEqual(self.vehicle.status, 'maintenance')

    def test_overridden_vehicle_goes_back_to_maintenance_after_confirmation(self):
        self.vehicle.status = 'maintenance'
        self.vehicle.save()
        self.measure(self.today - 5 * DAY, 1)
        self.assertEqual(self.set_available(self.REASON).status_code, 200)
        sheet = self.open_inspection(1)  # problème toujours là
        self.assertEqual(self.confirm(sheet).status_code, 200)
        self.vehicle.refresh_from_db()
        self.assertEqual(self.vehicle.status, 'maintenance')

    def test_existing_refusals_come_before_confirmation(self):
        sheet = self.open_inspection(1)
        sheet.wear_measurements.filter(catalog_task=self.pads).delete()
        response = self.validate(sheet)
        self.assertEqual(response.status_code, 400)
        self.assertIn('wear_measurements', response.data)

    def test_intervention_mileage_makes_critical_task_overdue(self):
        self.intervention(self.today - 100 * DAY, 6000, [self.belt])  # échéance : 11 000 km
        self.assertEqual(get_blocking_conditions(self.vehicle), [])
        sheet = self.intervention(self.today, 11500, [self.oil], status='open')
        response = self.validate(sheet, kind='intervention')
        self.assertEqual(response.status_code, 200, response.data)
        self.assertTrue(response.data['requires_confirmation'])
        self.assertEqual([c['code'] for c in response.data['blocking_conditions']], ['critical_task_overdue'])
        self.assert_nothing_written(sheet)
        response = self.confirm(sheet, kind='intervention')
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data['warnings'], [])
        self.vehicle.refresh_from_db()
        self.assertEqual((self.vehicle.status, self.vehicle.kilometer), ('maintenance', 11500))

    def test_different_or_missing_list_asks_again_with_current_conditions(self):
        sheet = self.open_inspection(1)
        keys = [c['key'] for c in self.validate(sheet).data['blocking_conditions']]
        # Une condition apparue depuis l'avertissement (CT expiré) : nouvelle demande, liste à jour, rien d'écrit
        self.ct(self.today - 800 * DAY)
        response = self.validate(sheet, confirmed_conditions=keys)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertTrue(response.data['requires_confirmation'])
        current = {c['key'] for c in response.data['blocking_conditions']}
        self.assertGreater(current, set(keys))
        self.assert_nothing_written(sheet)
        # Liste vide ou partielle : même chose
        for sent in ([], keys):
            self.assertTrue(self.validate(sheet, confirmed_conditions=sent).data['requires_confirmation'])
        self.assert_nothing_written(sheet)
        # Liste à jour : validée
        response = self.validate(sheet, confirmed_conditions=sorted(current))
        self.assertNotIn('requires_confirmation', response.data)
        self.vehicle.refresh_from_db()
        self.assertEqual(self.vehicle.status, 'maintenance')

    def test_intervention_content_is_sent_with_validation_and_rolled_back(self):
        self.intervention(self.today - 100 * DAY, 6000, [self.belt])  # échéance : 11 000 km
        sheet = self.intervention(self.today, 10050, [self.oil], status='open')
        content = {'current_step': 4, 'start_mileage': 11500, 'end_date': self.today.isoformat()}
        response = self.validate(sheet, kind='intervention', **content)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual([c['code'] for c in response.data['blocking_conditions']], ['critical_task_overdue'])
        # « Modifier la saisie » : le contenu envoyé n'est pas enregistré non plus
        self.assert_nothing_written(sheet)
        self.assertEqual((sheet.start_mileage, sheet.end_date, sheet.current_step), (10050, None, 1))

        response = self.confirm(sheet, kind='intervention', **content)
        self.assertEqual(response.status_code, 200, response.data)
        sheet.refresh_from_db()
        self.vehicle.refresh_from_db()
        self.assertEqual((sheet.status, sheet.start_mileage, sheet.end_date, sheet.current_step),
                         ('validated', 11500, self.today, 4))
        self.assertEqual((self.vehicle.status, self.vehicle.kilometer), ('maintenance', 11500))

    def test_intervention_content_errors_come_back_by_field(self):
        sheet = self.intervention(self.today, 10050, [self.oil], status='open')
        response = self.validate(sheet, kind='intervention', end_date=(self.today + DAY).isoformat())
        self.assertEqual(response.status_code, 400)
        self.assertIn('end_date', response.data)
        sheet.refresh_from_db()
        self.assertEqual(sheet.status, 'open')


class ContractBlockingCheckTestCase(GuardsBase):
    """Story 4.4 (retours du 2026-12-13) : blocage annoncé pendant la saisie, avec la même réponse que l'envoi final."""

    URL = '/api/contract/blocking-check/'

    def check(self, user=None, **params):
        self.client.force_authenticate(user=user or self.referent)
        return self.client.get(self.URL, params)

    def check_codes(self, **params):
        response = self.check(**params)
        self.assertEqual(response.status_code, 200, response.data)
        return [c['code'] for c in response.data['blocking_conditions']]

    def ongoing_contract(self):
        contract = Contract.objects.create(
            vehicle=self.vehicle, beneficiary=self.beneficiary, start_date=self.today, end_date=self.today + 20 * DAY,
            price=500, deposit=100, start_kilometer=10000, referent=self.referent, action=self.action_a, status='pending',
        )
        self.vehicle.status = 'rented'
        self.vehicle.save()
        return contract

    def test_same_answer_as_the_creation(self):
        self.entry(5000, self.today - 100 * DAY)
        self.measure(self.today - 5 * DAY, 1)
        self.ct(add_months(self.today, -24) + 40 * DAY)
        end_date = str(self.today + 60 * DAY)
        check = self.check(vehicle=self.vehicle.id, kilometer=14000, end_date=end_date)
        created = self.client.post('/api/contract/', {**self.contract_payload(end_in_days=60), 'start_kilometer': 14000},
                                   format='json')
        self.assertEqual(created.status_code, 400)
        self.assertEqual(check.data['blocking_conditions'], created.data['blocking_conditions'])
        self.assertEqual({c['code'] for c in check.data['blocking_conditions']},
                         {'wear_critical', 'km_since_last_intervention', 'ct_before_contract_end'})

    def test_same_answer_as_the_renewal(self):
        self.entry(5000, self.today - 100 * DAY)
        contract = self.ongoing_contract()
        end_date = str(self.today + 60 * DAY)
        check = self.check(renewed_from=contract.id, kilometer=14000, end_date=end_date)
        payload = {**self.contract_payload(end_in_days=60), 'start_date': str(contract.end_date),
                   'closing': {'end_kilometer': 14000, 'price': 500, 'deposit': 100, 'discount': 0}}
        renewed = self.client.post(f'/api/contract/{contract.id}/renew/', payload, format='json')
        self.assertEqual(renewed.status_code, 400)
        self.assertEqual(check.data['blocking_conditions'], renewed.data['blocking_conditions'])
        self.assertEqual([c['code'] for c in check.data['blocking_conditions']], ['km_since_last_intervention'])

    def test_kilometer_and_end_date_are_optional(self):
        self.entry(5000, self.today - 100 * DAY)
        self.ct(add_months(self.today, -24) + 40 * DAY)
        self.assertEqual(self.check_codes(vehicle=self.vehicle.id), [])
        self.assertEqual(self.check_codes(vehicle=self.vehicle.id, kilometer=14000), ['km_since_last_intervention'])
        self.assertEqual(self.check_codes(vehicle=self.vehicle.id, end_date=str(self.today + 60 * DAY)), ['ct_before_contract_end'])
        self.assertEqual(self.check_codes(vehicle=self.vehicle.id, end_date=str(self.today + 10 * DAY)), [])

    def test_maintenance_status_counts_for_a_creation_only(self):
        contract = self.ongoing_contract()
        self.vehicle.status = 'maintenance'
        self.vehicle.save()
        self.assertEqual(self.check_codes(vehicle=self.vehicle.id), ['status_maintenance'])
        self.assertEqual(self.check_codes(renewed_from=contract.id), [])

    def test_scope_is_the_current_action(self):
        contract = self.ongoing_contract()
        Contract.objects.filter(pk=contract.pk).update(action=self.vehicle_b.action)
        self.assertEqual(self.check(vehicle=self.vehicle_b.id).status_code, 404)
        self.assertEqual(self.check(renewed_from=contract.id).status_code, 404)

    def test_same_right_as_the_creation(self):
        self.assertEqual(self.check(user=self.nobody, vehicle=self.vehicle.id).status_code, 403)
        self.nobody.user_permissions.add(Permission.objects.get(codename='view_contract'))
        nobody = User.objects.get(pk=self.nobody.pk)  # cache des permissions
        self.assertEqual(self.check(user=nobody, vehicle=self.vehicle.id).status_code, 403)
        self.client.force_authenticate(user=None)
        self.assertEqual(self.client.get(self.URL, {'vehicle': self.vehicle.id}).status_code, 401)

    def test_invalid_parameters_are_refused(self):
        self.assertEqual(self.check().status_code, 400)
        self.assertEqual(self.check(vehicle=self.vehicle.id, end_date='demain').status_code, 400)

    def test_nothing_is_written(self):
        self.measure(self.today - 5 * DAY, 1)
        get_config()  # créée au premier accès
        with CaptureQueriesContext(connection) as queries:
            self.assertEqual(self.check_codes(vehicle=self.vehicle.id, kilometer=14000), ['wear_critical'])
        self.assertEqual([q['sql'] for q in queries if not q['sql'].startswith('SELECT')], [])
        self.assertEqual(self.client.post(self.URL, {'vehicle': self.vehicle.id}).status_code, 405)
        self.vehicle.refresh_from_db()
        self.assertEqual((self.vehicle.kilometer, self.vehicle.status), (10000, 'available'))
        self.assertFalse(MaintenanceOverride.objects.exists())
