"""Story 4.1 : contrôles techniques (calculs, API, champ `technical_control` du véhicule, migration)."""
import datetime
import pathlib
import shutil
import tempfile
from types import SimpleNamespace

import base64

from django.apps import apps as django_apps
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group, Permission
from django.db import connection
from django.test import SimpleTestCase, TestCase, override_settings
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework.test import APITestCase

from api.models import Parking, Vehicle
from api.serializers import VehicleSerializer, VehicleTechnicalControlSerializer
from core.models import Action
from .models import MaintenanceConfig, MileageEntry, TechnicalControl, TechnicalControlDefect, TechnicalControlRule

from .alerts import (
    CT_IMMOBILIZED_REASON_CHOICES, CT_STATUS_CHOICES, compute_ct_expiry, get_ct_rule, get_reference_technical_control, technical_control_status,
    technical_control_summary,
)

D = datetime.date
CAR_RULE = SimpleNamespace(vehicle_type='voiture', required=True, periodicity_months=24)
SCOOTER_RULE = SimpleNamespace(vehicle_type='scouter', required=True, periodicity_months=36)
CONFIG = SimpleNamespace(ct_alert_days=14)


def ct(id=1, date=D(2026, 6, 5), result='favorable', kind='periodic', original=None, expiry_date='auto', rule=CAR_RULE):
    """Contrôle en mémoire ; `expiry_date='auto'` : calculée comme le ferait le backend."""
    source = 'computed'
    if expiry_date == 'auto':
        expiry_date = compute_ct_expiry(kind, date, result, original.date if original else None, rule)
    elif expiry_date is not None:
        source = 'read'
    return SimpleNamespace(
        id=id, date=date, result=result, kind=kind, original=original,
        original_id=original.id if original else None, expiry_date=expiry_date, expiry_date_source=source,
    )


class ComputeCtExpiryTestCase(SimpleTestCase):
    """Dates d'après service-public.gouv.fr (F33354, F37538) : la date limite est le dernier jour valide."""

    def test_favorable_car_valid_until_day_before_two_years(self):
        self.assertEqual(compute_ct_expiry('periodic', D(2025, 5, 14), 'favorable', None, CAR_RULE), D(2027, 5, 13))

    def test_favorable_scooter_three_years(self):
        self.assertEqual(compute_ct_expiry('periodic', D(2025, 5, 14), 'favorable', None, SCOOTER_RULE), D(2028, 5, 13))

    def test_major_defects_two_months(self):
        self.assertEqual(compute_ct_expiry('periodic', D(2026, 5, 14), 'major_defects', None, CAR_RULE), D(2026, 7, 13))

    def test_critical_defects_limited_to_control_day(self):
        self.assertEqual(compute_ct_expiry('periodic', D(2026, 5, 14), 'critical_defects', None, CAR_RULE), D(2026, 5, 14))

    def test_favorable_counter_visit_starts_from_original_date(self):
        # Exemple de la fiche : CT défavorable le 05/06/2026, contre-visite favorable le 04/07/2026 → 04/06/2028
        self.assertEqual(
            compute_ct_expiry('counter_visit', D(2026, 7, 4), 'favorable', D(2026, 6, 5), CAR_RULE), D(2028, 6, 4),
        )

    def test_unfavorable_counter_visit_keeps_original_deadline(self):
        self.assertEqual(
            compute_ct_expiry('counter_visit', D(2026, 7, 1), 'major_defects', D(2026, 6, 5), CAR_RULE), D(2026, 8, 4),
        )

    def test_favorable_without_rule_or_not_required_has_no_expiry(self):
        self.assertIsNone(compute_ct_expiry('periodic', D(2026, 6, 5), 'favorable', None, None))
        not_required = SimpleNamespace(vehicle_type='voiture', required=False, periodicity_months=24)
        self.assertIsNone(compute_ct_expiry('periodic', D(2026, 6, 5), 'favorable', None, not_required))

    def test_leap_day(self):
        self.assertEqual(compute_ct_expiry('periodic', D(2024, 2, 29), 'favorable', None, CAR_RULE), D(2026, 2, 27))

    def test_missing_date_or_result(self):
        self.assertIsNone(compute_ct_expiry('periodic', None, 'favorable', None, CAR_RULE))
        self.assertIsNone(compute_ct_expiry('periodic', D(2026, 6, 5), None, None, CAR_RULE))


class CtRuleAndReferenceTestCase(SimpleTestCase):
    def test_get_ct_rule(self):
        rules = [CAR_RULE, SCOOTER_RULE]
        self.assertIs(get_ct_rule('scouter', rules), SCOOTER_RULE)
        self.assertIsNone(get_ct_rule('camion', rules))

    def test_reference_is_latest_by_date_then_id(self):
        a, b, c = ct(id=3, date=D(2026, 1, 1)), ct(id=1, date=D(2026, 6, 5)), ct(id=2, date=D(2026, 6, 5))
        self.assertIs(get_reference_technical_control([a, b, c]), c)
        self.assertIsNone(get_reference_technical_control([]))


class TechnicalControlStatusTestCase(SimpleTestCase):
    def status(self, control, today, rule=CAR_RULE):
        return technical_control_status(control, rule, today, CONFIG)

    def test_favorable_bounds(self):
        control = ct(date=D(2025, 5, 14))  # valable jusqu'au 13/05/2027
        self.assertEqual(self.status(control, D(2027, 4, 28)), ('valid', None))
        self.assertEqual(self.status(control, D(2027, 4, 29)), ('expiring_soon', None))  # J - 14
        self.assertEqual(self.status(control, D(2027, 5, 13)), ('expiring_soon', None))  # dernier jour
        self.assertEqual(self.status(control, D(2027, 5, 14)), ('immobilized', 'expired'))

    def test_major_defects_pending_then_overdue(self):
        control = ct(date=D(2026, 5, 14), result='major_defects')  # contre-visite le 13/07/2026 au plus tard
        self.assertEqual(self.status(control, D(2026, 7, 13)), ('counter_visit_pending', None))
        self.assertEqual(self.status(control, D(2026, 7, 14)), ('immobilized', 'counter_visit_overdue'))

    def test_critical_defects(self):
        control = ct(date=D(2026, 5, 14), result='critical_defects')
        self.assertEqual(self.status(control, D(2026, 5, 14)), ('counter_visit_pending', None))
        self.assertEqual(self.status(control, D(2026, 5, 15)), ('immobilized', 'critical_defects'))
        self.assertEqual(self.status(control, D(2026, 7, 13)), ('immobilized', 'critical_defects'))
        # Passé le délai de 2 mois : nouveau contrôle complet (décision de Simon du 2026-12-06)
        self.assertEqual(self.status(control, D(2026, 7, 14)), ('immobilized', 'counter_visit_overdue'))

    def test_favorable_counter_visit_lifts_immobilization(self):
        original = ct(id=1, date=D(2026, 6, 5), result='critical_defects')
        counter_visit = ct(id=2, date=D(2026, 7, 4), kind='counter_visit', original=original)
        reference = get_reference_technical_control([original, counter_visit])
        self.assertIs(reference, counter_visit)
        self.assertEqual(counter_visit.expiry_date, D(2028, 6, 4))
        self.assertEqual(self.status(reference, D(2026, 7, 5)), ('valid', None))

    def test_not_required_wins(self):
        not_required = SimpleNamespace(vehicle_type='voiture', required=False, periodicity_months=24)
        expired = ct(date=D(2020, 1, 1))
        self.assertEqual(self.status(expired, D(2026, 1, 1), rule=not_required), ('not_required', None))
        self.assertEqual(self.status(expired, D(2026, 1, 1), rule=None), ('not_required', None))
        self.assertEqual(self.status(None, D(2026, 1, 1), rule=None), ('not_required', None))

    def test_no_control(self):
        self.assertEqual(self.status(None, D(2026, 1, 1)), (None, None))

    def test_manual_expiry_date_is_used(self):
        control = ct(date=D(2026, 6, 5), expiry_date=D(2026, 12, 31))
        self.assertEqual(self.status(control, D(2027, 1, 1)), ('immobilized', 'expired'))

    def test_read_expiry_of_major_defects_does_not_extend_deadline(self):
        control = ct(date=D(2026, 5, 14), result='major_defects', expiry_date=D(2027, 1, 1))
        self.assertEqual(self.status(control, D(2026, 7, 14)), ('immobilized', 'counter_visit_overdue'))

    def test_computed_expiry_uses_current_rule(self):
        control = ct(date=D(2025, 5, 14))  # calculée avec 24 mois
        yearly = SimpleNamespace(vehicle_type='voiture', required=True, periodicity_months=12)
        self.assertEqual(self.status(control, D(2026, 5, 14), rule=yearly), ('immobilized', 'expired'))

    def test_favorable_without_stored_expiry_is_computed_from_rule(self):
        control = ct(date=D(2025, 5, 14), expiry_date=None)
        self.assertEqual(self.status(control, D(2027, 5, 14)), ('immobilized', 'expired'))


class TechnicalControlSummaryTestCase(SimpleTestCase):
    def test_none_without_control_and_rule_required(self):
        self.assertIsNone(technical_control_summary([], CAR_RULE, D(2026, 1, 1), CONFIG))

    def test_not_required_without_control(self):
        summary = technical_control_summary([], None, D(2026, 1, 1), CONFIG)
        self.assertEqual(summary['status'], 'not_required')
        self.assertIsNone(summary['id'])

    def test_summary_of_major_defects(self):
        control = ct(id=7, date=D(2026, 5, 14), result='major_defects')
        summary = technical_control_summary([control], CAR_RULE, D(2026, 6, 1), CONFIG)
        self.assertEqual(summary, {
            'id': 7, 'date': D(2026, 5, 14), 'kind': 'periodic', 'result': 'major_defects',
            'expiry_date': D(2026, 7, 13), 'status': 'counter_visit_pending', 'immobilized_reason': None,
            'counter_visit_deadline': D(2026, 7, 13), 'original_date': None, 'expiry_date_read': False,
        })

    def test_counter_visit_deadline_of_critical_defects(self):
        control = ct(id=7, date=D(2026, 5, 14), result='critical_defects')
        summary = technical_control_summary([control], CAR_RULE, D(2026, 6, 1), CONFIG)
        self.assertEqual(summary['counter_visit_deadline'], D(2026, 7, 13))
        self.assertEqual(summary['immobilized_reason'], 'critical_defects')

    def test_favorable_has_no_counter_visit_deadline(self):
        summary = technical_control_summary([ct()], CAR_RULE, D(2026, 7, 1), CONFIG)
        self.assertIsNone(summary['counter_visit_deadline'])
        self.assertEqual(summary['status'], 'valid')


User = get_user_model()
MEDIA_ROOT = tempfile.mkdtemp(prefix='test_ct_media_')
PNG_B64 = (
    'data:image/png;base64,'
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
)


def pdf_b64(size=1000):
    content = b'%PDF-1.4\n' + b'0' * max(0, size - 9)
    return 'data:application/pdf;base64,' + base64.b64encode(content).decode()


class VehicleTechnicalControlChoicesTestCase(SimpleTestCase):
    def test_api_choices_match_garage_alerts(self):
        # api/ n'importe pas garage/ au niveau du module : les choix y sont recopiés.
        self.assertEqual(VehicleTechnicalControlSerializer.STATUS_CHOICES, CT_STATUS_CHOICES)
        self.assertEqual(VehicleTechnicalControlSerializer.REASON_CHOICES, CT_IMMOBILIZED_REASON_CHOICES)
        self.assertEqual(VehicleTechnicalControlSerializer.KIND_CHOICES, TechnicalControl.KIND_CHOICES)
        self.assertEqual(VehicleTechnicalControlSerializer.RESULT_CHOICES, TechnicalControl.RESULT_CHOICES)


@override_settings(MEDIA_ROOT=MEDIA_ROOT, MEDIA_X_ACCEL=False)
class TechnicalControlAPIBase(APITestCase):
    """Utilisateurs, véhicules et helpers communs aux tests d'API du CT (4.1) et de ses signalements (4.2)."""
    URL = '/api/garage/technical-control/'

    @classmethod
    def tearDownClass(cls):
        super().tearDownClass()
        shutil.rmtree(MEDIA_ROOT, ignore_errors=True)

    def setUp(self):
        from garage.apps import _setup_garage_groups
        _setup_garage_groups(sender=None)
        self.action_a = Action.objects.create(name='Action A')
        self.action_b = Action.objects.create(name='Action B')
        self.action_c = Action.objects.create(name='Action C')
        self.parking = Parking.objects.create(name='Dépôt')
        self.today = timezone.localdate()

        def make_user(email, groups, actions, phone):
            user = User.objects.create_user(username=email, email=email, password='pass', phone=phone,
                                            first_name=email.split('@')[0], last_name='Test')
            user.actions.set(actions)
            user.current_action = actions[0]
            user.save()
            for group in groups:
                user.groups.add(Group.objects.get(name=group))
            return user

        self.garagiste = make_user('g@test.com', ['Garagiste'], [self.action_a, self.action_b], '0600000101')
        self.garagiste2 = make_user('g2@test.com', ['Garagiste'], [self.action_a], '0600000102')
        self.responsable = make_user('resp@test.com', ['Garagiste', 'Responsable garagiste'], [self.action_a], '0600000103')
        self.referent = make_user('r@test.com', ['Référents'], [self.action_a], '0600000104')
        self.nobody = make_user('n@test.com', [], [self.action_a], '0600000105')

        self.vehicle = self.make_vehicle('AA-401-AA', 41, self.action_a, 10000)
        self.vehicle_b = self.make_vehicle('BB-402-BB', 42, self.action_b, 5000)
        self.vehicle_c = self.make_vehicle('CC-403-CC', 43, self.action_c, 8000)
        self.scooter = self.make_vehicle('DD-404-DD', 44, self.action_a, 100, vtype='scouter')
        self.client.force_authenticate(user=self.garagiste)

    def make_vehicle(self, imat, fleet_id, action, km, vtype='voiture'):
        return Vehicle.objects.create(
            brand='Renault', modele='Clio', year=2020, imat=imat, fleet_id=fleet_id, kilometer=km,
            status='available', parking=self.parking, action=action, fuel_type='essence',
            transmission='manuelle', type=vtype,
        )

    def payload(self, vehicle=None, **extra):
        data = {
            'vehicle': (vehicle or self.vehicle).id, 'kind': 'periodic', 'date': self.today.isoformat(),
            'result': 'favorable', 'mileage': 10500, 'scan': pdf_b64(), 'plate_read': (vehicle or self.vehicle).imat,
        }
        data.update(extra)
        return data

    def post(self, **extra):
        return self.client.post(self.URL, self.payload(**extra), format='json')

    def create_ct(self, user=None, **extra):
        if user is not None:
            self.client.force_authenticate(user=user)
        response = self.post(**extra)
        self.assertEqual(response.status_code, 201, response.data)
        self.client.force_authenticate(user=self.garagiste)
        return TechnicalControl.objects.get(pk=response.data['id'])

    def patch(self, control, data, user=None):
        if user is not None:
            self.client.force_authenticate(user=user)
        return self.client.patch(f'{self.URL}{control.id}/', data, format='json')



class TechnicalControlAPITestCase(TechnicalControlAPIBase):
    # ── création et scan ──

    def test_create_with_pdf(self):
        response = self.post(defects=[{'severity': 'minor', 'label': 'Usure pneu', 'code': '5.2.3.a.1'}])
        self.assertEqual(response.status_code, 201, response.data)
        control = TechnicalControl.objects.get(pk=response.data['id'])
        self.assertEqual(control.created_by, self.garagiste)
        self.assertTrue(control.scan.name.endswith('.pdf'))
        self.assertEqual(response.data['scan']['kind'], 'pdf')
        self.assertIn('/api/media/', response.data['scan']['url'])
        self.assertEqual(response.data['warnings'], [])
        self.assertEqual(response.data['defect_counts'], {'critical': 0, 'major': 0, 'minor': 1})
        self.assertEqual(control.expiry_date, add_years_minus_day(self.today, 2))
        self.assertEqual(control.expiry_date_source, 'computed')
        self.assertTrue(response.data['can_edit'])

    def test_create_with_photo(self):
        response = self.post(scan=PNG_B64)
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data['scan']['kind'], 'image')

    def test_scan_is_required(self):
        data = self.payload()
        del data['scan']
        response = self.client.post(self.URL, data, format='json')
        self.assertEqual(response.status_code, 400)
        self.assertIn('scan', response.data)
        self.assertEqual(self.post(scan='').status_code, 400)

    def test_other_file_type_is_refused(self):
        text = 'data:application/pdf;base64,' + base64.b64encode(b'pas un pdf du tout').decode()
        response = self.post(scan=text)
        self.assertEqual(response.status_code, 400)
        self.assertIn('scan', response.data)

    def test_pdf_over_two_megabytes_is_refused(self):
        response = self.post(scan=pdf_b64(2 * 1024 * 1024 + 1))
        self.assertEqual(response.status_code, 400)
        self.assertIn('2 Mo', str(response.data['scan']))

    def test_pdf_of_1_9_megabytes_passes_the_request_size_limit(self):
        response = self.post(scan=pdf_b64(int(1.9 * 1024 * 1024)))
        self.assertEqual(response.status_code, 201)

    # ── contre-visite ──

    def test_counter_visit_rules(self):
        original = self.create_ct(date='2026-06-05', result='major_defects')
        favorable = self.create_ct(date='2026-01-05', mileage=10600)
        other_vehicle = self.create_ct(vehicle=self.vehicle_b, result='major_defects', mileage=6000)
        cases = [
            ({'kind': 'counter_visit'}, 'original'),
            ({'kind': 'counter_visit', 'original': favorable.id}, 'original'),
            ({'kind': 'counter_visit', 'original': other_vehicle.id}, 'original'),
            ({'kind': 'counter_visit', 'original': original.id, 'date': '2026-06-04'}, 'date'),
        ]
        for extra, field in cases:
            response = self.post(**{'mileage': 10700, **extra})
            self.assertEqual(response.status_code, 400, extra)
            self.assertIn(field, response.data, extra)

    def test_favorable_counter_visit_valid_from_original_date(self):
        original = self.create_ct(date='2026-06-05', result='critical_defects')
        counter_visit = self.create_ct(kind='counter_visit', original=original.id, date='2026-07-04', mileage=10600)
        self.assertEqual(counter_visit.expiry_date, datetime.date(2028, 6, 4))
        detail = self.client.get(f'{self.URL}{original.id}/').data
        self.assertEqual(detail['counter_visit'], {'id': counter_visit.id, 'date': '2026-07-04', 'result': 'favorable'})
        detail = self.client.get(f'{self.URL}{counter_visit.id}/').data
        self.assertIsNone(detail['counter_visit'])
        self.assertEqual(detail['original']['id'], original.id)

    def test_late_counter_visit_is_refused(self):
        original = self.create_ct(date='2026-06-05', result='major_defects')  # délai jusqu'au 04/08/2026
        self.create_ct(kind='counter_visit', original=original.id, date='2026-08-04', result='major_defects',
                       mileage=10550)
        response = self.post(kind='counter_visit', original=original.id, date='2026-08-05', mileage=10600)
        self.assertEqual(response.status_code, 400)
        self.assertIn('date', response.data)

    def test_second_favorable_counter_visit_is_refused(self):
        original = self.create_ct(date='2026-06-05', result='major_defects')
        self.create_ct(kind='counter_visit', original=original.id, date='2026-07-01', mileage=10550)
        response = self.post(kind='counter_visit', original=original.id, date='2026-07-02', mileage=10600)
        self.assertEqual(response.status_code, 400)
        self.assertIn('original', response.data)

    def test_original_with_counter_visits_keeps_its_role(self):
        earlier = self.create_ct(date='2026-06-01', result='major_defects')
        original = self.create_ct(date='2026-06-05', result='major_defects', mileage=10520)
        self.create_ct(kind='counter_visit', original=original.id, date='2026-07-01', mileage=10550)
        for data, field in (
            ({'result': 'favorable'}, 'result'),
            ({'kind': 'counter_visit', 'original': earlier.id}, 'kind'),
            ({'date': '2026-07-02'}, 'date'),  # après la contre-visite
            ({'date': '2026-04-20'}, 'date'),  # contre-visite hors des 2 mois
        ):
            response = self.patch(original, data)
            self.assertEqual(response.status_code, 400, data)
            self.assertIn(field, response.data, data)
        self.assertEqual(self.patch(original, {'result': 'critical_defects'}).status_code, 200)

    def test_original_of_another_action_is_unknown(self):
        hidden = TechnicalControl.objects.create(
            vehicle=self.vehicle_c, created_by=self.garagiste, date=self.today, result='major_defects', mileage=9000,
            scan='garage/technical_control/x.pdf',
        )
        response = self.post(kind='counter_visit', original=hidden.id)
        self.assertEqual(response.status_code, 400)
        self.assertIn('original', response.data)
        self.assertNotIn('même véhicule', str(response.data['original']))

    def test_expiry_date_of_defects_is_always_computed(self):
        control = self.create_ct(date='2026-06-05', result='major_defects', expiry_date='2027-01-01')
        self.assertEqual((control.expiry_date, control.expiry_date_source), (datetime.date(2026, 8, 4), 'computed'))
        control = self.create_ct(date='2026-06-06', result='critical_defects', expiry_date='2027-01-01', mileage=10600)
        self.assertEqual(control.expiry_date, datetime.date(2026, 6, 6))

    def test_read_expiry_date_cannot_precede_control_date(self):
        response = self.post(date='2026-06-05', expiry_date='2026-06-04')
        self.assertEqual(response.status_code, 400)
        self.assertIn('expiry_date', response.data)

    def test_computed_expiry_follows_rule_change(self):
        control = self.create_ct(date='2026-06-05')
        TechnicalControlRule.objects.filter(vehicle_type='voiture').update(periodicity_months=12)
        self.assertEqual(self.client.get(f'{self.URL}{control.id}/').data['expiry_date'], '2027-06-04')
        self.assertEqual(self.vehicle_ct()['expiry_date'], '2027-06-04')

    def test_patch_response_has_new_defects(self):
        control = self.create_ct(defects=[{'severity': 'major', 'label': 'Frein'}])
        response = self.patch(control, {'defects': [{'severity': 'minor', 'label': 'Essuie-glace'}]})
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual([d['label'] for d in response.data['defects']], ['Essuie-glace'])
        self.assertEqual(response.data['defect_counts'], {'critical': 0, 'major': 0, 'minor': 1})

    def test_scan_is_removed_when_save_fails(self):
        from unittest import mock
        before = set(TechnicalControl.objects.values_list('scan', flat=True))
        files_before = {str(path) for path in pathlib.Path(MEDIA_ROOT).rglob('*') if path.is_file()}
        with mock.patch('garage.serializers.create_mileage_entry', side_effect=RuntimeError('boom')):
            with self.assertRaises(RuntimeError):
                self.post()
        self.assertEqual(set(TechnicalControl.objects.values_list('scan', flat=True)), before)
        files = {str(path) for path in pathlib.Path(MEDIA_ROOT).rglob('*') if path.is_file()}
        self.assertEqual(files, files_before)

    # ── kilométrage ──

    def test_mileage_entry_is_created(self):
        control = self.create_ct(date='2026-06-05')
        entry = MileageEntry.objects.get(source='technical_control', source_id=control.id)
        self.assertEqual((entry.value, entry.date, entry.author), (10500, datetime.date(2026, 6, 5), self.garagiste))
        self.assertEqual(control.mileage_entry, entry)
        self.vehicle.refresh_from_db()
        self.assertEqual(self.vehicle.kilometer, 10500)

    def test_lower_mileage_is_refused_under_mileage(self):
        response = self.post(mileage=9000)
        self.assertEqual(response.status_code, 400)
        self.assertIn('mileage', response.data)

    def test_out_of_order_entry_warns_and_keeps_vehicle_kilometer(self):
        MileageEntry.objects.create(vehicle=self.vehicle, value=10000, date=datetime.date(2025, 12, 1),
                                    source='manual_edit', author=self.garagiste)
        MileageEntry.objects.create(vehicle=self.vehicle, value=12000, date=self.today, source='manual_edit',
                                    author=self.garagiste)
        response = self.post(date='2026-01-10', mileage=10200)
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data['warnings'][0]['code'], 'mileage_not_applied')
        self.vehicle.refresh_from_db()
        self.assertEqual(self.vehicle.kilometer, 12000)

    def test_future_date_is_refused(self):
        response = self.post(date=(self.today + datetime.timedelta(days=1)).isoformat())
        self.assertEqual(response.status_code, 400)
        self.assertIn('contrôle technique', str(response.data['date']))

    # ── date limite de validité ──

    def test_expiry_date_by_result_and_source(self):
        major = self.create_ct(date='2026-05-14', result='major_defects')
        self.assertEqual((major.expiry_date, major.expiry_date_source), (datetime.date(2026, 7, 13), 'computed'))
        critical = self.create_ct(date='2026-05-20', result='critical_defects', mileage=10600)
        self.assertEqual(critical.expiry_date, datetime.date(2026, 5, 20))
        same = self.create_ct(date='2025-05-14', expiry_date='2027-05-13', mileage=10700)
        self.assertEqual(same.expiry_date_source, 'computed')
        read = self.create_ct(date='2025-05-15', expiry_date='2027-06-30', mileage=10800)
        self.assertEqual((read.expiry_date, read.expiry_date_source), (datetime.date(2027, 6, 30), 'read'))

    def test_scooter_and_type_without_rule(self):
        scooter = self.create_ct(vehicle=self.scooter, date='2025-05-14', mileage=200)
        self.assertEqual(scooter.expiry_date, datetime.date(2028, 5, 13))
        TechnicalControlRule.objects.filter(vehicle_type='voiture').delete()
        car = self.create_ct(date='2025-05-14')
        self.assertIsNone(car.expiry_date)

    # ── permissions ──

    def test_permissions_by_group(self):
        control = self.create_ct()
        self.client.force_authenticate(user=self.referent)
        self.assertEqual(self.client.get(self.URL, {'vehicle': self.vehicle.id}).status_code, 200)
        self.assertEqual(self.client.get(f'{self.URL}{control.id}/').status_code, 200)
        self.assertEqual(self.post(mileage=10600).status_code, 403)
        self.assertEqual(self.patch(control, {'center': 'X'}).status_code, 403)
        self.client.force_authenticate(user=self.nobody)
        self.assertEqual(self.client.get(self.URL).status_code, 403)
        self.assertEqual(self.client.get(f'{self.URL}{control.id}/').status_code, 403)

    def test_patch_by_author_other_garagiste_and_responsable(self):
        control = self.create_ct()
        self.assertEqual(self.patch(control, {'center': 'Auteur'}).status_code, 200)
        response = self.patch(control, {'center': 'Autre'}, user=self.garagiste2)
        self.assertEqual(response.status_code, 403)
        self.assertEqual(self.patch(control, {'center': 'Responsable'}, user=self.responsable).status_code, 200)
        control.refresh_from_db()
        self.assertEqual(control.center, 'Responsable')
        self.client.force_authenticate(user=self.garagiste2)
        self.assertFalse(self.client.get(f'{self.URL}{control.id}/').data['can_edit'])

    def test_referent_given_add_permission(self):
        self.referent.user_permissions.add(Permission.objects.get(codename='add_technicalcontrol'))
        self.referent = User.objects.get(pk=self.referent.pk)  # vide le cache des permissions
        others = self.create_ct(date=(self.today - datetime.timedelta(days=1)).isoformat())
        own = self.create_ct(user=self.referent, mileage=10600)
        self.assertEqual(own.created_by, self.referent)
        self.assertEqual(self.patch(own, {'center': 'Le mien'}, user=self.referent).status_code, 200)
        self.assertEqual(self.patch(others, {'center': 'Pas le mien'}, user=self.referent).status_code, 403)

    def test_plate_read_required_and_must_match_vehicle(self):
        for plate, needle in (('', 'obligatoire'), ('ZZ-999-ZZ', 'ne correspond pas')):
            with self.subTest(plate=plate):
                response = self.post(plate_read=plate)
                self.assertEqual(response.status_code, 400)
                self.assertIn(needle, str(response.data['plate_read']))
        # Espace insécable lue par l'OCR : même règle que le formulaire (revue de code epic 4)
        spaced = self.vehicle.imat.replace('-', '\u00a0').lower()
        self.assertEqual(self.post(plate_read=spaced).status_code, 201)

    def test_same_control_cannot_be_saved_twice(self):
        self.create_ct(report_number='PV-001')
        response = self.post(mileage=10600)
        self.assertEqual(response.status_code, 400)
        self.assertIn('déjà enregistré', str(response.data['date']))
        response = self.post(mileage=10600, date=(self.today - datetime.timedelta(days=3)).isoformat(), report_number='pv-001')
        self.assertEqual(response.status_code, 400)
        self.assertIn('n° de PV', str(response.data['report_number']))

    def test_favorable_read_expiry_less_than_six_months_after_control_is_refused(self):
        date = self.today - datetime.timedelta(days=12)
        response = self.post(date=date.isoformat(), expiry_date=(date + datetime.timedelta(days=18)).isoformat())
        self.assertEqual(response.status_code, 400)
        self.assertIn('incohérente', str(response.data['expiry_date']))

    def test_patch_of_defects_only_skips_plate_duplicate_and_expiry_checks(self):
        # CT enregistré avant les règles de la revue : sans immatriculation, validité lue trop courte, doublon de date
        control = self.create_ct()
        TechnicalControl.objects.filter(pk=control.pk).update(
            plate_read='', expiry_date=control.date + datetime.timedelta(days=18), expiry_date_source='read',
        )
        twin = self.create_ct(date=(self.today - datetime.timedelta(days=1)).isoformat())
        TechnicalControl.objects.filter(pk=twin.pk).update(date=control.date)
        response = self.patch(control, {'defects': [{'severity': 'minor', 'label': 'Essuie-glace usé'}]})
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(self.patch(control, {'plate_read': ''}).status_code, 400)

    def test_delete_is_not_allowed(self):
        control = self.create_ct()
        self.client.force_authenticate(user=self.responsable)
        self.assertEqual(self.client.delete(f'{self.URL}{control.id}/').status_code, 405)

    def test_multi_action_scope(self):
        in_b = self.create_ct(vehicle=self.vehicle_b, mileage=6000)  # garagiste : Actions A et B
        self.assertEqual(self.post(vehicle=self.vehicle_c, mileage=9000).status_code, 400)
        self.client.force_authenticate(user=self.referent)  # sans view_vehicle : Action courante seulement
        self.assertEqual(self.client.get(f'{self.URL}{in_b.id}/').status_code, 404)
        ids = [c['id'] for c in self.client.get(self.URL).data['results']]
        self.assertNotIn(in_b.id, ids)

    def test_list_filtered_by_vehicle_most_recent_first(self):
        old = self.create_ct(date='2025-01-10')
        new = self.create_ct(date='2026-01-10', mileage=10600)
        self.create_ct(vehicle=self.vehicle_b, mileage=6000)
        response = self.client.get(self.URL, {'vehicle': self.vehicle.id})
        self.assertEqual([c['id'] for c in response.data['results']], [new.id, old.id])
        self.assertIsNone(response.data['results'][0]['mileage_entry'])

    # ── modification ──

    def test_patch_mileage_is_refused(self):
        control = self.create_ct()
        response = self.patch(control, {'mileage': 11000})
        self.assertEqual(response.status_code, 400)
        self.assertIn('mileage', response.data)

    def test_patch_date_redates_mileage_entry(self):
        control = self.create_ct(date='2026-06-05')
        self.assertEqual(self.patch(control, {'date': '2026-06-01'}).status_code, 200)
        entry = MileageEntry.objects.get(source='technical_control', source_id=control.id)
        self.assertEqual(entry.date, datetime.date(2026, 6, 1))
        control.refresh_from_db()
        self.assertEqual(control.expiry_date, datetime.date(2028, 5, 31))

    def test_patch_replaces_defects_and_scan(self):
        control = self.create_ct(defects=[{'severity': 'major', 'label': 'Frein'}])
        old_scan = control.scan.name
        response = self.patch(control, {
            'scan': PNG_B64, 'defects': [{'severity': 'minor', 'label': 'Essuie-glace', 'code': '3.3'}],
        })
        self.assertEqual(response.status_code, 200, response.data)
        control.refresh_from_db()
        self.assertNotEqual(control.scan.name, old_scan)
        self.assertEqual(list(control.defects.values_list('severity', 'label')), [('minor', 'Essuie-glace')])
        self.assertEqual(self.patch(control, {'scan': None}).status_code, 400)

    def test_patch_keeps_read_expiry_date(self):
        control = self.create_ct(date='2025-05-14', expiry_date='2027-06-30')
        self.patch(control, {'center': 'Centre'})
        control.refresh_from_db()
        self.assertEqual((control.expiry_date, control.expiry_date_source), (datetime.date(2027, 6, 30), 'read'))

    def test_mileage_correction_updates_technical_control(self):
        control = self.create_ct()
        detail = self.client.get(f'{self.URL}{control.id}/').data
        self.client.force_authenticate(user=self.responsable)
        response = self.client.post(f'/api/garage/mileage/{self.vehicle.id}/correct/', {
            'entry': detail['mileage_entry']['id'], 'value': 10450, 'reason': 'Faute de frappe',
        }, format='json')
        self.assertEqual(response.status_code, 201, response.data)
        control.refresh_from_db()
        self.assertEqual(control.mileage, 10450)

    # ── champ technical_control du véhicule ──

    def vehicle_ct(self, vehicle=None, user=None):
        self.client.force_authenticate(user=user or self.referent)
        response = self.client.get(f'/api/vehicle/{(vehicle or self.vehicle).id}/')
        self.assertEqual(response.status_code, 200)
        self.client.force_authenticate(user=self.garagiste)
        return response.data['technical_control']

    def test_vehicle_status_values(self):
        self.assertIsNone(self.vehicle_ct())
        control = self.create_ct()
        summary = self.vehicle_ct()
        self.assertEqual((summary['id'], summary['status']), (control.id, 'valid'))
        self.assertNotIn('scan', summary)
        TechnicalControl.objects.filter(pk=control.pk).update(expiry_date=self.today + datetime.timedelta(days=3), expiry_date_source='read')
        self.assertEqual(self.vehicle_ct()['status'], 'expiring_soon')
        TechnicalControl.objects.filter(pk=control.pk).update(expiry_date=self.today - datetime.timedelta(days=1), expiry_date_source='read')
        summary = self.vehicle_ct()
        self.assertEqual((summary['status'], summary['immobilized_reason']), ('immobilized', 'expired'))
        TechnicalControlRule.objects.filter(vehicle_type='voiture').update(required=False)
        self.assertEqual(self.vehicle_ct()['status'], 'not_required')

    def test_vehicle_status_counter_visit_pending(self):
        self.create_ct(result='major_defects')
        summary = self.vehicle_ct()
        self.assertEqual(summary['status'], 'counter_visit_pending')
        self.assertEqual(summary['counter_visit_deadline'], (add_months_minus_day(self.today, 2)).isoformat())

    def test_vehicle_list_query_count_is_constant(self):
        self.create_ct()
        self.client.force_authenticate(user=self.referent)
        self.client.get('/api/vehicle/')  # charge le cache des droits de l'utilisateur (story 5.3 : garage_actions)
        with CaptureQueriesContext(connection) as one:
            response = self.client.get('/api/vehicle/', {'limit': 50})
        for i in range(4):
            vehicle = self.make_vehicle(f'EE-40{i}-EE', 50 + i, self.action_a, 1000)
            TechnicalControl.objects.create(
                vehicle=vehicle, created_by=self.garagiste, date=self.today, result='favorable', mileage=1000,
                scan='garage/technical_control/x.pdf',
            )
        with CaptureQueriesContext(connection) as five:
            response = self.client.get('/api/vehicle/', {'limit': 50})
        self.assertEqual(len(five), len(one))
        self.assertTrue(all(v['technical_control'] for v in response.data['results'] if v['type'] == 'voiture'))

    def test_vehicle_summary_is_none_in_lists_without_prefetch(self):
        self.create_ct()
        context = {'view': SimpleNamespace(action='list')}
        self.assertIsNone(VehicleSerializer(self.vehicle, context=context).data['technical_control'])

    def test_config_exposes_ct_rules(self):
        data = self.client.get('/api/garage/config/').data
        self.assertEqual(data['ct_alert_days'], 14)
        self.assertIn({'vehicle_type': 'voiture', 'required': True, 'periodicity_months': 24}, data['ct_rules'])


def add_months_minus_day(d, months):
    from .alerts import add_months
    return add_months(d, months) - datetime.timedelta(days=1)


def add_years_minus_day(d, years):
    return add_months_minus_day(d, 12 * years)


class TechnicalControlMigrationTestCase(TestCase):
    def setUp(self):
        import importlib
        self.migration = importlib.import_module('garage.migrations.0025_technical_control')

    def test_ct_alert_days_7_becomes_14_custom_value_is_kept(self):
        from .alerts import get_config
        get_config()
        MaintenanceConfig.objects.update(ct_alert_days=7)
        self.migration.update_ct_alert_days(django_apps, None)
        self.assertEqual(MaintenanceConfig.objects.get().ct_alert_days, 14)
        MaintenanceConfig.objects.update(ct_alert_days=21)
        self.migration.update_ct_alert_days(django_apps, None)
        self.assertEqual(MaintenanceConfig.objects.get().ct_alert_days, 21)

    def test_rules_are_created_once(self):
        TechnicalControlRule.objects.all().delete()
        self.migration.create_technical_control_rules(django_apps, None)
        self.migration.create_technical_control_rules(django_apps, None)
        self.assertEqual(
            list(TechnicalControlRule.objects.values_list('vehicle_type', 'required', 'periodicity_months')),
            [('scouter', True, 36), ('voiture', True, 24)],
        )

    def test_rule_requires_periodicity(self):
        from django.core.exceptions import ValidationError
        with self.assertRaises(ValidationError):
            TechnicalControlRule(vehicle_type='voiture', required=True, periodicity_months=None).clean()
        TechnicalControlRule(vehicle_type='voiture', required=False, periodicity_months=None).clean()
