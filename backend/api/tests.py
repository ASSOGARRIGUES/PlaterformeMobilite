from datetime import date, timedelta

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Permission
from django.db import connection
from django.test import TestCase
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APITestCase

from core.models import Action
from api.models import Beneficiary, Contract, Parking, Payment, PaymentMode, Vehicle
from api.serializers import ContractSerializer
from garage.models import MileageEntry

User = get_user_model()


# ── Helpers ───────────────────────────────────────────────────────────────────

def make_action(name='TestAction'):
    return Action.objects.create(name=name)


def make_parking(name='Parking', action=None):
    p = Parking.objects.create(name=name)
    if action:
        p.actions.add(action)
    return p


def make_user(email='user@test.com', action=None, superuser=False, perms=()):
    if superuser:
        user = User.objects.create_superuser(
            username=email, email=email, password='pass',
            phone='0600000000', first_name='First', last_name='Last',
        )
    else:
        user = User.objects.create_user(
            username=email, email=email, password='pass',
            phone='0600000000', first_name='First', last_name='Last',
        )
    if action:
        user.actions.add(action)
        user.current_action = action
        user.save()
    for codename in perms:
        user.user_permissions.add(Permission.objects.get(codename=codename))
    return user


def make_vehicle(action, parking, vehicle_status='available', fleet_id=1, kilometer=10000):
    return Vehicle.objects.create(
        brand='Renault', modele='Clio', year=2020, imat='AA-000-AA',
        fleet_id=fleet_id, kilometer=kilometer, status=vehicle_status,
        parking=parking, action=action,
        fuel_type='essence', transmission='manuelle', type='voiture',
    )


def make_beneficiary(action, email='jean@test.com'):
    return Beneficiary.objects.create(
        first_name='Jean', last_name='Dupont', phone='0600000000',
        address='1 rue Test', email=email,
        city='Paris', postal_code='75001', action=action,
    )


def make_contract(vehicle, beneficiary, referent, action,
                  price=500, discount=0, deposit=100, contract_status='pending'):
    return Contract.objects.create(
        vehicle=vehicle, beneficiary=beneficiary,
        start_date=date.today(), end_date=date.today() + timedelta(days=30),
        price=price, discount=discount, deposit=deposit,
        start_kilometer=vehicle.kilometer,
        referent=referent, action=action, status=contract_status,
    )


def make_payment(contract, amount=100, user=None):
    return Payment.objects.create(
        contract=contract, amount=amount,
        mode=PaymentMode.CASH, created_by=user,
    )


# ── Model tests ───────────────────────────────────────────────────────────────

class ParkingModelTest(TestCase):
    def test_get_default_creates_when_empty(self):
        Parking.objects.all().delete()
        Action.objects.all().delete()
        pk = Parking.get_default_parking_pk()
        self.assertTrue(Parking.objects.filter(pk=pk).exists())
        self.assertEqual(Parking.objects.get(pk=pk).name, 'Défaut')

    def test_get_default_returns_first_existing(self):
        Parking.objects.all().delete()
        p = Parking.objects.create(name='Existing')
        pk = Parking.get_default_parking_pk()
        self.assertEqual(pk, p.pk)
        self.assertEqual(Parking.objects.count(), 1)

    def test_str(self):
        p = Parking.objects.create(name='Garrigues HQ')
        self.assertEqual(str(p), 'Garrigues HQ')


class ContractModelTest(TestCase):
    def setUp(self):
        self.action = make_action()
        self.parking = make_parking(action=self.action)
        self.user = make_user(action=self.action)
        self.vehicle = make_vehicle(self.action, self.parking)
        self.beneficiary = make_beneficiary(self.action)
        self.contract = make_contract(
            self.vehicle, self.beneficiary, self.user, self.action,
            price=300, contract_status='over',
        )

    def test_str(self):
        self.assertEqual(str(self.contract), 'Renault Clio Dupont')

    def test_update_if_paid_respects_discount(self):
        v2 = make_vehicle(self.action, self.parking, fleet_id=99)
        b2 = make_beneficiary(self.action, email='b2@test.com')
        contract = make_contract(v2, b2, self.user, self.action,
                                 price=300, discount=100, contract_status='over')
        make_payment(contract, amount=200)  # 200 >= 300-100
        contract.updateIfPaid()
        contract.refresh_from_db()
        self.assertEqual(contract.status, 'payed')

    def test_get_payments_sum_no_payments(self):
        self.assertEqual(self.contract.getPaymentsSum(), 0)

    def test_get_payments_sum_aggregates_all_payments(self):
        make_payment(self.contract, amount=100)
        make_payment(self.contract, amount=50)
        self.assertEqual(self.contract.getPaymentsSum(), 150)

    def test_update_if_paid_transitions_to_payed(self):
        make_payment(self.contract, amount=300)
        self.contract.updateIfPaid()
        self.contract.refresh_from_db()
        self.assertEqual(self.contract.status, 'payed')

    def test_update_if_paid_reverts_to_over_when_underpaid(self):
        self.contract.status = 'payed'
        self.contract.save()
        # No payments → sum < price → revert
        self.contract.updateIfPaid()
        self.contract.refresh_from_db()
        self.assertEqual(self.contract.status, 'over')

    def test_update_if_paid_ignores_non_over_contracts(self):
        self.contract.status = 'pending'
        self.contract.save()
        make_payment(self.contract, amount=300)
        self.contract.updateIfPaid()
        self.contract.refresh_from_db()
        self.assertEqual(self.contract.status, 'pending')

    def test_update_if_paid_no_change_when_partially_paid(self):
        make_payment(self.contract, amount=100)  # 100 < 300
        self.contract.updateIfPaid()
        self.contract.refresh_from_db()
        self.assertEqual(self.contract.status, 'over')


class PaymentModelTest(TestCase):
    def setUp(self):
        self.action = make_action()
        self.parking = make_parking(action=self.action)
        self.user = make_user(action=self.action)
        self.vehicle = make_vehicle(self.action, self.parking)
        self.beneficiary = make_beneficiary(self.action)
        self.contract = make_contract(
            self.vehicle, self.beneficiary, self.user, self.action,
        )

    def test_editable_true_for_latest_payment(self):
        p = make_payment(self.contract, amount=50)
        self.assertTrue(p.editable)

    def test_editable_false_when_newer_payment_exists(self):
        p1 = make_payment(self.contract, amount=50)
        Payment.objects.filter(pk=p1.pk).update(
            created_at=timezone.now() - timedelta(seconds=10)
        )
        p1.refresh_from_db()
        make_payment(self.contract, amount=50)
        self.assertFalse(p1.editable)

    def test_editable_false_on_archived_contract(self):
        p = make_payment(self.contract, amount=50)
        self.contract.archived = True
        self.contract.save()
        self.assertFalse(p.editable)

    def test_mode_display_returns_french_label(self):
        p = make_payment(self.contract, amount=50)
        self.assertEqual(p.mode_display, 'Espèces')


# ── Shared API base ───────────────────────────────────────────────────────────

class BaseAPITest(APITestCase):
    def setUp(self):
        self.action = make_action('TestAction')
        self.parking = make_parking('TestParking', action=self.action)
        self.user = make_user('user@test.com', action=self.action, superuser=True)
        self.client.force_authenticate(user=self.user)
        self._vehicle_counter = 0
        self._beneficiary_counter = 0

    def new_vehicle(self, **kwargs):
        self._vehicle_counter += 1
        return make_vehicle(self.action, self.parking,
                            fleet_id=self._vehicle_counter, **kwargs)

    def new_beneficiary(self):
        self._beneficiary_counter += 1
        return make_beneficiary(
            self.action,
            email=f'person{self._beneficiary_counter}@test.com',
        )

    def new_contract(self, **kwargs):
        vehicle = kwargs.pop('vehicle', self.new_vehicle())
        beneficiary = kwargs.pop('beneficiary', self.new_beneficiary())
        return make_contract(vehicle, beneficiary, self.user, self.action, **kwargs)


# ── Auth ──────────────────────────────────────────────────────────────────────

class AuthTest(APITestCase):
    def test_unauthenticated_vehicle_list_returns_401(self):
        self.assertEqual(self.client.get('/api/vehicle/').status_code, 401)

    def test_unauthenticated_beneficiary_list_returns_401(self):
        self.assertEqual(self.client.get('/api/beneficiary/').status_code, 401)

    def test_unauthenticated_contract_list_returns_401(self):
        self.assertEqual(self.client.get('/api/contract/').status_code, 401)

    def test_unauthenticated_whoami_returns_401(self):
        self.assertEqual(self.client.get('/api/whoami/').status_code, 401)


# ── Vehicle ───────────────────────────────────────────────────────────────────

class VehicleViewSetTest(BaseAPITest):
    def test_list_scoped_to_current_action(self):
        other_action = make_action('OtherAction')
        other_parking = make_parking('OtherParking', action=other_action)
        self.new_vehicle()  # belongs to self.action
        make_vehicle(other_action, other_parking, fleet_id=99)
        # Story 5.3 : le superutilisateur (garage.view_all_actions) voit toutes les Actions ; un compte sans ce droit,
        # l'Action courante
        self.client.force_authenticate(user=make_user('plain@test.com', action=self.action))
        r = self.client.get('/api/vehicle/')
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data['count'], 1)

    def test_create_sets_action_from_current_user(self):
        r = self.client.post('/api/vehicle/', {
            'brand': 'Peugeot', 'modele': '208', 'year': 2021,
            'imat': 'BB-111-BB', 'fleet_id': 10, 'kilometer': 5000,
            'fuel_type': 'diesel', 'transmission': 'manuelle', 'type': 'voiture',
            'parking': self.parking.pk,
        })
        self.assertEqual(r.status_code, status.HTTP_201_CREATED)
        self.assertEqual(Vehicle.objects.get(fleet_id=10).action, self.action)

    def test_create_creates_initial_mileage_entry(self):
        r = self.client.post('/api/vehicle/', {
            'brand': 'Peugeot', 'modele': '208', 'year': 2021,
            'imat': 'BB-222-BB', 'fleet_id': 20, 'kilometer': 5000,
            'fuel_type': 'diesel', 'transmission': 'manuelle', 'type': 'voiture',
            'parking': self.parking.pk,
        })
        self.assertEqual(r.status_code, status.HTTP_201_CREATED)
        vehicle = Vehicle.objects.get(fleet_id=20)
        entries = MileageEntry.objects.filter(vehicle=vehicle)
        self.assertEqual(entries.count(), 1)
        entry = entries.first()
        self.assertEqual(entry.source, 'creation')
        self.assertEqual(entry.value, 5000)
        self.assertEqual(entry.author, self.user)

    def test_update_kilometer_creates_manual_edit_mileage_entry(self):
        v = self.new_vehicle(kilometer=5000)
        r = self.client.patch(f'/api/vehicle/{v.pk}/', {'kilometer': 5500})
        self.assertEqual(r.status_code, status.HTTP_200_OK)
        self.assertEqual(r.data['kilometer'], 5500)
        v.refresh_from_db()
        self.assertEqual(v.kilometer, 5500)
        entry = MileageEntry.objects.get(vehicle=v, source='manual_edit')
        self.assertEqual(entry.value, 5500)
        self.assertEqual(entry.author, self.user)

    def test_update_without_kilometer_change_creates_no_mileage_entry(self):
        v = self.new_vehicle(kilometer=5000)
        r = self.client.patch(f'/api/vehicle/{v.pk}/', {'brand': 'Citroën'})
        self.assertEqual(r.status_code, status.HTTP_200_OK)
        self.assertFalse(MileageEntry.objects.filter(vehicle=v, source='manual_edit').exists())

    def test_list_excludes_archived_by_default(self):
        active = self.new_vehicle()
        archived = self.new_vehicle()
        archived.archived = True
        archived.save()
        r = self.client.get('/api/vehicle/')
        ids = [v['id'] for v in r.data['results']]
        self.assertIn(active.pk, ids)
        self.assertNotIn(archived.pk, ids)

    def test_get_archived_lists_archived(self):
        v = self.new_vehicle()
        v.archived = True
        v.save()
        r = self.client.get('/api/vehicle/get_archived/')
        ids = [item['id'] for item in r.data]
        self.assertIn(v.pk, ids)

    def test_archive_fails_when_rented(self):
        v = self.new_vehicle(vehicle_status='rented')
        r = self.client.patch(f'/api/vehicle/{v.pk}/archive/')
        self.assertEqual(r.status_code, 400)

    def test_archive_fails_when_unpaid_contract_exists(self):
        v = self.new_vehicle()
        b = self.new_beneficiary()
        make_contract(v, b, self.user, self.action, contract_status='pending')
        r = self.client.patch(f'/api/vehicle/{v.pk}/archive/')
        self.assertEqual(r.status_code, 400)

    def test_archive_succeeds_for_available_vehicle_with_no_contracts(self):
        v = self.new_vehicle()
        r = self.client.patch(f'/api/vehicle/{v.pk}/archive/')
        self.assertEqual(r.status_code, 200)
        v.refresh_from_db()
        self.assertTrue(v.archived)

    def test_archive_succeeds_when_all_contracts_paid(self):
        v = self.new_vehicle()
        b = self.new_beneficiary()
        make_contract(v, b, self.user, self.action, contract_status='payed')
        r = self.client.patch(f'/api/vehicle/{v.pk}/archive/')
        self.assertEqual(r.status_code, 200)

    def test_archive_fails_if_already_archived(self):
        v = self.new_vehicle()
        v.archived = True
        v.save()
        r = self.client.patch(f'/api/vehicle/{v.pk}/archive/')
        self.assertEqual(r.status_code, 400)

    def test_unarchive_sets_archived_to_false(self):
        v = self.new_vehicle()
        v.archived = True
        v.save()
        r = self.client.patch(f'/api/vehicle/{v.pk}/unarchive/')
        self.assertEqual(r.status_code, 200)
        v.refresh_from_db()
        self.assertFalse(v.archived)

    def test_action_transfer_requires_can_transfer_permission(self):
        user = make_user('noperm@test.com', action=self.action,
                         perms=['add_vehicle'])
        self.client.force_authenticate(user=user)
        v = self.new_vehicle()
        other_action = make_action('OtherAction2')
        r = self.client.post(f'/api/vehicle/{v.pk}/action_transfer/',
                             {'action': other_action.pk})
        self.assertEqual(r.status_code, 403)
        self.assertEqual(r.data['error'], 'no_permission')

    def test_action_transfer_moves_vehicle_to_new_action(self):
        perm = Permission.objects.get(codename='can_transfer_vehicle')
        self.user.user_permissions.add(perm)
        self.user = User.objects.get(pk=self.user.pk)  # clear perm cache
        self.client.force_authenticate(user=self.user)

        other_action = make_action('OtherAction')
        other_parking = make_parking('OtherParking', action=other_action)
        self.user.actions.add(other_action)
        v = self.new_vehicle()
        r = self.client.post(f'/api/vehicle/{v.pk}/action_transfer/', {
            'action': other_action.pk,
            'parking': other_parking.pk,
        })
        self.assertEqual(r.status_code, 200)
        v.refresh_from_db()
        self.assertEqual(v.action, other_action)
        self.assertEqual(v.parking, other_parking)

    def test_action_transfer_rejects_rented_vehicle(self):
        perm = Permission.objects.get(codename='can_transfer_vehicle')
        self.user.user_permissions.add(perm)
        self.user = User.objects.get(pk=self.user.pk)
        self.client.force_authenticate(user=self.user)

        other_action = make_action('OtherAction3')
        other_parking = make_parking('OtherParking3', action=other_action)
        self.user.actions.add(other_action)
        v = self.new_vehicle(vehicle_status='rented')
        r = self.client.post(f'/api/vehicle/{v.pk}/action_transfer/', {
            'action': other_action.pk,
            'parking': other_parking.pk,
        })
        self.assertEqual(r.status_code, 400)

    def test_archive_get_returns_can_archive_true(self):
        v = self.new_vehicle()
        r = self.client.get(f'/api/vehicle/{v.pk}/archive/')
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.data['can_archive'])

    def test_archive_get_returns_can_archive_false_when_rented(self):
        v = self.new_vehicle(vehicle_status='rented')
        r = self.client.get(f'/api/vehicle/{v.pk}/archive/')
        self.assertEqual(r.status_code, 200)
        self.assertFalse(r.data['can_archive'])

    def test_get_all_ids_returns_paginated_list(self):
        v = self.new_vehicle()
        r = self.client.get('/api/vehicle/get_all_ids/')
        self.assertEqual(r.status_code, 200)
        self.assertIn('results', r.data)
        fleet_ids = [item['fleet_id'] for item in r.data['results']]
        self.assertIn(v.fleet_id, fleet_ids)

    def test_action_transfer_to_same_action_fails(self):
        perm = Permission.objects.get(codename='can_transfer_vehicle')
        self.user.user_permissions.add(perm)
        self.user = User.objects.get(pk=self.user.pk)
        self.client.force_authenticate(user=self.user)
        v = self.new_vehicle()
        r = self.client.post(f'/api/vehicle/{v.pk}/action_transfer/', {
            'action': self.action.pk,
        })
        self.assertEqual(r.status_code, 400)

    def test_action_transfer_parking_not_in_target_action_fails(self):
        perm = Permission.objects.get(codename='can_transfer_vehicle')
        self.user.user_permissions.add(perm)
        self.user = User.objects.get(pk=self.user.pk)
        self.client.force_authenticate(user=self.user)
        other_action = make_action('TargetAction')
        v = self.new_vehicle()
        r = self.client.post(f'/api/vehicle/{v.pk}/action_transfer/', {
            'action': other_action.pk,
            'parking': self.parking.pk,  # parking is in self.action, not other_action
        })
        self.assertEqual(r.status_code, 400)

    def test_vehicle_stats_returns_correct_counts(self):
        make_vehicle(self.action, self.parking, fleet_id=10, vehicle_status='available')
        make_vehicle(self.action, self.parking, fleet_id=11, vehicle_status='rented')
        make_vehicle(self.action, self.parking, fleet_id=12, vehicle_status='maintenance')
        r = self.client.get('/api/vehicle-stats/')
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data['total'], 3)
        self.assertEqual(r.data['available'], 1)
        self.assertEqual(r.data['rented'], 1)
        self.assertEqual(r.data['maintenance'], 1)

    def test_status_of_rented_vehicle_cannot_be_changed(self):
        for new_status in ('available', 'maintenance'):
            with self.subTest(new_status):
                v = self.new_vehicle(vehicle_status='rented')
                r = self.client.patch(f'/api/vehicle/{v.pk}/', {'status': new_status})
                self.assertEqual(r.status_code, 400)
                v.refresh_from_db()
                self.assertEqual(v.status, 'rented')

    def test_rented_vehicle_can_be_edited_without_changing_its_status(self):
        v = self.new_vehicle(vehicle_status='rented')
        r = self.client.patch(f'/api/vehicle/{v.pk}/', {'color': 'rouge', 'status': 'rented'})
        self.assertEqual(r.status_code, 200)

    def test_status_can_switch_between_available_and_maintenance(self):
        v = self.new_vehicle()
        for new_status in ('maintenance', 'available'):
            r = self.client.patch(f'/api/vehicle/{v.pk}/', {'status': new_status})
            self.assertEqual(r.status_code, 200)
            v.refresh_from_db()
            self.assertEqual(v.status, new_status)


# ── Beneficiary ───────────────────────────────────────────────────────────────

class BeneficiaryViewSetTest(BaseAPITest):
    def test_list_scoped_to_current_action(self):
        other_action = make_action('Other')
        make_beneficiary(self.action, email='mine@test.com')
        make_beneficiary(other_action, email='other@test.com')
        r = self.client.get('/api/beneficiary/')
        self.assertEqual(r.status_code, 200)
        emails = [b['email'] for b in r.data['results']]
        self.assertIn('mine@test.com', emails)
        self.assertNotIn('other@test.com', emails)

    def test_create_sets_action_from_current_user(self):
        r = self.client.post('/api/beneficiary/', {
            'first_name': 'Marie', 'last_name': 'Martin',
            'phone': '0611111111', 'address': '2 rue Test',
            'email': 'marie@test.com', 'city': 'Paris', 'postal_code': '75002',
        })
        self.assertEqual(r.status_code, status.HTTP_201_CREATED)
        self.assertEqual(Beneficiary.objects.get(email='marie@test.com').action, self.action)

    def test_archive_fails_with_unpaid_contract(self):
        b = self.new_beneficiary()
        v = self.new_vehicle()
        make_contract(v, b, self.user, self.action, contract_status='pending')
        r = self.client.patch(f'/api/beneficiary/{b.pk}/archive/')
        self.assertEqual(r.status_code, 400)

    def test_archive_succeeds_with_no_active_contracts(self):
        b = self.new_beneficiary()
        r = self.client.patch(f'/api/beneficiary/{b.pk}/archive/')
        self.assertEqual(r.status_code, 200)
        b.refresh_from_db()
        self.assertTrue(b.archived)

    def test_archive_succeeds_when_contracts_are_paid(self):
        b = self.new_beneficiary()
        v = self.new_vehicle()
        make_contract(v, b, self.user, self.action, contract_status='payed')
        r = self.client.patch(f'/api/beneficiary/{b.pk}/archive/')
        self.assertEqual(r.status_code, 200)

    def test_unarchive(self):
        b = self.new_beneficiary()
        b.archived = True
        b.save()
        r = self.client.patch(f'/api/beneficiary/{b.pk}/unarchive/')
        self.assertEqual(r.status_code, 200)
        b.refresh_from_db()
        self.assertFalse(b.archived)

    def test_get_archived_lists_archived_beneficiaries(self):
        b = self.new_beneficiary()
        b.archived = True
        b.save()
        r = self.client.get('/api/beneficiary/get_archived/')
        self.assertEqual(r.status_code, 200)
        emails = [item['email'] for item in r.data]
        self.assertIn(b.email, emails)

    def test_archive_cascades_to_contracts(self):
        b = self.new_beneficiary()
        v = self.new_vehicle()
        contract = make_contract(v, b, self.user, self.action, contract_status='payed')
        r = self.client.patch(f'/api/beneficiary/{b.pk}/archive/')
        self.assertEqual(r.status_code, 200)
        contract.refresh_from_db()
        self.assertTrue(contract.archived)


# ── Contract ──────────────────────────────────────────────────────────────────

class ContractViewSetTest(BaseAPITest):
    def _payload(self, vehicle, beneficiary):
        return {
            'vehicle': vehicle.pk,
            'beneficiary': beneficiary.pk,
            'referent': self.user.pk,
            'start_date': str(date.today()),
            'end_date': str(date.today() + timedelta(days=30)),
            'price': 500,
            'deposit': 100,
            'depositPaymentMode': 'cash',
            'status': 'pending',
        }

    def test_create_sets_vehicle_status_to_rented(self):
        v = self.new_vehicle()
        b = self.new_beneficiary()
        r = self.client.post('/api/contract/', self._payload(v, b))
        self.assertEqual(r.status_code, status.HTTP_201_CREATED)
        v.refresh_from_db()
        self.assertEqual(v.status, 'rented')

    def test_create_refuses_vehicle_of_other_action(self):
        # Story 5.3 : la liste des véhicules couvre toutes les Actions d'un superutilisateur ou d'un garagiste
        other = make_action('AutreAction')
        self.user.actions.add(other)
        v = make_vehicle(other, make_parking('AutreParking', action=other))
        r = self.client.post('/api/contract/', self._payload(v, self.new_beneficiary()))
        self.assertEqual(r.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('vehicle', r.data)
        self.assertFalse(Contract.objects.filter(vehicle=v).exists())

    def test_create_sets_start_kilometer_from_vehicle(self):
        v = self.new_vehicle(kilometer=12345)
        b = self.new_beneficiary()
        r = self.client.post('/api/contract/', self._payload(v, b))
        self.assertEqual(r.status_code, status.HTTP_201_CREATED)
        c = Contract.objects.get(pk=r.data['id'])
        self.assertEqual(c.start_kilometer, 12345)

    def test_create_with_explicit_start_kilometer_creates_mileage_entry(self):
        v = self.new_vehicle(kilometer=10000)
        b = self.new_beneficiary()
        payload = self._payload(v, b)
        payload['start_kilometer'] = 10500
        r = self.client.post('/api/contract/', payload)
        self.assertEqual(r.status_code, status.HTTP_201_CREATED)
        entry = MileageEntry.objects.get(vehicle=v, source='contract_start')
        self.assertEqual(entry.value, 10500)
        self.assertEqual(entry.source_id, r.data['id'])
        v.refresh_from_db()
        self.assertEqual(v.kilometer, 10500)

    def test_create_without_explicit_start_kilometer_creates_no_mileage_entry(self):
        v = self.new_vehicle(kilometer=12345)
        b = self.new_beneficiary()
        r = self.client.post('/api/contract/', self._payload(v, b))
        self.assertEqual(r.status_code, status.HTTP_201_CREATED)
        self.assertFalse(MileageEntry.objects.filter(vehicle=v).exists())

    def test_create_fails_if_vehicle_not_available(self):
        v = self.new_vehicle(vehicle_status='rented')
        b = self.new_beneficiary()
        r = self.client.post('/api/contract/', self._payload(v, b))
        self.assertEqual(r.status_code, status.HTTP_400_BAD_REQUEST)

    def test_create_fails_if_referent_not_in_current_action(self):
        other_action = make_action('Other')
        other_user = make_user('other@test.com', action=other_action)
        v = self.new_vehicle()
        b = self.new_beneficiary()
        payload = self._payload(v, b)
        payload['referent'] = other_user.pk
        r = self.client.post('/api/contract/', payload)
        self.assertEqual(r.status_code, status.HTTP_400_BAD_REQUEST)

    def test_create_succeeds_if_referent_belongs_to_action_but_has_other_current_action(self):
        other_action = make_action('Other')
        referent = make_user('referent@test.com', action=self.action)
        referent.actions.add(other_action)
        referent.current_action = other_action
        referent.save()
        v = self.new_vehicle()
        b = self.new_beneficiary()
        payload = self._payload(v, b)
        payload['referent'] = referent.pk
        r = self.client.post('/api/contract/', payload)
        self.assertEqual(r.status_code, status.HTTP_201_CREATED)

    def test_delete_within_15_minutes_succeeds(self):
        v = self.new_vehicle()
        b = self.new_beneficiary()
        c = make_contract(v, b, self.user, self.action)
        r = self.client.delete(f'/api/contract/{c.pk}/')
        self.assertEqual(r.status_code, status.HTTP_204_NO_CONTENT)

    def test_delete_after_15_minutes_is_forbidden(self):
        v = self.new_vehicle()
        b = self.new_beneficiary()
        c = make_contract(v, b, self.user, self.action)
        Contract.objects.filter(pk=c.pk).update(
            created_at=timezone.now() - timedelta(minutes=20)
        )
        r = self.client.delete(f'/api/contract/{c.pk}/')
        self.assertEqual(r.status_code, status.HTTP_403_FORBIDDEN)

    def test_delete_restores_vehicle_to_available(self):
        v = self.new_vehicle(vehicle_status='rented')
        b = self.new_beneficiary()
        c = make_contract(v, b, self.user, self.action)
        self.client.delete(f'/api/contract/{c.pk}/')
        v.refresh_from_db()
        self.assertEqual(v.status, 'available')

    def _closing(self, **values):
        return {'end_kilometer': 10500, 'price': 500, 'deposit': 100, 'discount': 0, **values}

    def test_delete_closed_contract_keeps_vehicle_rented_by_another_contract(self):
        v = self.new_vehicle()
        b = self.new_beneficiary()
        first = self.client.post('/api/contract/', self._payload(v, b))
        self.client.patch(f"/api/contract/{first.data['id']}/end/", self._closing())
        second = self.client.post('/api/contract/', self._payload(v, b))
        self.assertEqual(second.status_code, status.HTTP_201_CREATED)
        r = self.client.delete(f"/api/contract/{first.data['id']}/")
        self.assertEqual(r.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertTrue(Contract.objects.filter(pk=first.data['id']).exists())
        v.refresh_from_db()
        self.assertEqual(v.status, 'rented')

    def test_delete_closed_contract_keeps_vehicle_in_maintenance(self):
        v = self.new_vehicle(vehicle_status='maintenance')
        c = self.new_contract(vehicle=v, contract_status='over')
        r = self.client.delete(f'/api/contract/{c.pk}/')
        self.assertEqual(r.status_code, status.HTTP_400_BAD_REQUEST)
        v.refresh_from_db()
        self.assertEqual(v.status, 'maintenance')

    def test_delete_active_contract_keeps_vehicle_rented_by_another_active_contract(self):
        v = self.new_vehicle(vehicle_status='rented')
        self.new_contract(vehicle=v)
        duplicate = self.new_contract(vehicle=v)
        self.client.delete(f'/api/contract/{duplicate.pk}/')
        v.refresh_from_db()
        self.assertEqual(v.status, 'rented')

    def test_end_records_who_closed_the_contract(self):
        c = self.new_contract()
        r = self.client.patch(f'/api/contract/{c.pk}/end/', self._closing())
        self.assertEqual(r.status_code, 200)
        c.refresh_from_db()
        self.assertEqual(c.ended_by, self.user)

    def test_renew_records_who_closed_the_source_contract(self):
        v = self.new_vehicle(vehicle_status='rented')
        c = self.new_contract(vehicle=v)
        payload = self._payload(v, c.beneficiary)
        payload.update(start_date=str(c.end_date), end_date=str(c.end_date + timedelta(days=30)), closing=self._closing())
        r = self.client.post(f'/api/contract/{c.pk}/renew/', payload, format='json')
        self.assertEqual(r.status_code, status.HTTP_201_CREATED)
        c.refresh_from_db()
        self.assertEqual(c.ended_by, self.user)
        self.assertIsNone(Contract.objects.get(pk=r.data['id']).ended_by)

    def test_ended_by_is_read_only(self):
        c = self.new_contract()
        r = self.client.patch(f'/api/contract/{c.pk}/', {'ended_by': self.user.pk})
        self.assertEqual(r.status_code, 200)
        c.refresh_from_db()
        self.assertIsNone(c.ended_by)

    def test_end_refused_if_contract_already_closed(self):
        for contract_status in ('over', 'payed'):
            with self.subTest(contract_status):
                v = self.new_vehicle(vehicle_status='rented')
                c = self.new_contract(vehicle=v, contract_status=contract_status)
                r = self.client.patch(f'/api/contract/{c.pk}/end/', self._closing())
                self.assertEqual(r.status_code, 400)
                c.refresh_from_db()
                v.refresh_from_db()
                self.assertEqual(c.status, contract_status)
                self.assertIsNone(c.end_kilometer)
                self.assertEqual(v.status, 'rented')

    def test_archive_fails_if_not_paid(self):
        c = self.new_contract(contract_status='pending')
        r = self.client.patch(f'/api/contract/{c.pk}/archive/')
        self.assertEqual(r.status_code, 400)

    def test_archive_succeeds_if_paid(self):
        c = self.new_contract(contract_status='payed')
        r = self.client.patch(f'/api/contract/{c.pk}/archive/')
        self.assertEqual(r.status_code, 200)
        c.refresh_from_db()
        self.assertTrue(c.archived)

    def test_list_excludes_archived_by_default(self):
        active = self.new_contract()
        archived = self.new_contract()
        archived.archived = True
        archived.save()
        r = self.client.get('/api/contract/')
        ids = [c['id'] for c in r.data['results']]
        self.assertIn(active.pk, ids)
        self.assertNotIn(archived.pk, ids)

    def test_end_get_returns_current_data(self):
        c = self.new_contract()
        r = self.client.get(f'/api/contract/{c.pk}/end/')
        self.assertEqual(r.status_code, 200)
        self.assertIn('start_kilometer', r.data)
        self.assertIn('vehicle_kilometer', r.data)

    def test_end_patch_sets_status_to_over_and_updates_vehicle(self):
        v = self.new_vehicle(kilometer=10000)
        b = self.new_beneficiary()
        c = make_contract(v, b, self.user, self.action, price=500)
        r = self.client.patch(f'/api/contract/{c.pk}/end/', {
            'end_kilometer': 11000, 'price': 500, 'deposit': 100, 'discount': 0,
        })
        self.assertEqual(r.status_code, 200)
        c.refresh_from_db()
        self.assertEqual(c.status, 'over')
        v.refresh_from_db()
        self.assertEqual(v.kilometer, 11000)
        self.assertEqual(v.status, 'available')

    def test_end_patch_creates_mileage_entry(self):
        v = self.new_vehicle(kilometer=10000)
        b = self.new_beneficiary()
        c = make_contract(v, b, self.user, self.action, price=500)
        r = self.client.patch(f'/api/contract/{c.pk}/end/', {
            'end_kilometer': 11000, 'price': 500, 'deposit': 100, 'discount': 0,
        })
        self.assertEqual(r.status_code, 200)
        entry = MileageEntry.objects.get(vehicle=v, source='contract_end')
        self.assertEqual(entry.value, 11000)
        self.assertEqual(entry.source_id, c.pk)

    def test_renew_creates_mileage_entries_for_close_and_start(self):
        v = self.new_vehicle(kilometer=10000)
        b = self.new_beneficiary()
        source = make_contract(v, b, self.user, self.action, price=500)
        payload = self._payload(v, b)
        payload['start_date'] = str(source.end_date)
        payload['end_date'] = str(source.end_date + timedelta(days=30))
        payload['closing'] = {'end_kilometer': 10800, 'price': 500, 'deposit': 100, 'discount': 0}
        r = self.client.post(f'/api/contract/{source.pk}/renew/', payload, format='json')
        self.assertEqual(r.status_code, status.HTTP_201_CREATED)
        end_entry = MileageEntry.objects.get(vehicle=v, source='contract_end')
        self.assertEqual(end_entry.value, 10800)
        self.assertEqual(end_entry.source_id, source.pk)
        start_entry = MileageEntry.objects.get(vehicle=v, source='contract_start')
        self.assertEqual(start_entry.value, 10800)
        self.assertEqual(start_entry.source_id, r.data['id'])

    def test_end_patch_rejects_end_km_below_start_km(self):
        v = self.new_vehicle(kilometer=10000)
        b = self.new_beneficiary()
        c = make_contract(v, b, self.user, self.action)
        r = self.client.patch(f'/api/contract/{c.pk}/end/', {
            'end_kilometer': 9000, 'price': 500, 'deposit': 100, 'discount': 0,
        })
        self.assertEqual(r.status_code, 400)

    def test_list_scoped_to_current_action(self):
        other_action = make_action('Other')
        other_parking = make_parking('OtherP', action=other_action)
        other_user = make_user('other@test.com', action=other_action)
        other_vehicle = make_vehicle(other_action, other_parking, fleet_id=50)
        other_beneficiary = make_beneficiary(other_action, email='ob@test.com')
        other_contract = make_contract(other_vehicle, other_beneficiary,
                                       other_user, other_action)
        my_contract = self.new_contract()
        r = self.client.get('/api/contract/')
        ids = [c['id'] for c in r.data['results']]
        self.assertIn(my_contract.pk, ids)
        self.assertNotIn(other_contract.pk, ids)

    def test_contract_stats_returns_counts(self):
        self.new_contract(contract_status='pending')
        self.new_contract(contract_status='waiting')
        self.new_contract(contract_status='payed')
        r = self.client.get('/api/contract-stats/')
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data['current']['pending'], 1)
        self.assertEqual(r.data['current']['waiting'], 1)
        self.assertEqual(r.data['current']['payed'], 1)
        self.assertEqual(r.data['current']['total'], 3)

    def test_end_patch_rejects_end_km_below_vehicle_km(self):
        v = self.new_vehicle(kilometer=10000)
        b = self.new_beneficiary()
        c = make_contract(v, b, self.user, self.action)
        # Simulate vehicle km updated externally above the proposed end_km
        Vehicle.objects.filter(pk=v.pk).update(kilometer=12000)
        r = self.client.patch(f'/api/contract/{c.pk}/end/', {
            'end_kilometer': 11000, 'price': 500, 'deposit': 100, 'discount': 0,
        })
        self.assertEqual(r.status_code, 400)

    def test_contract_stats_includes_archived_section(self):
        c = self.new_contract(contract_status='payed')
        c.archived = True
        c.save()
        r = self.client.get('/api/contract-stats/')
        self.assertEqual(r.status_code, 200)
        self.assertIn('archived', r.data)
        self.assertEqual(r.data['archived']['total'], 1)
        self.assertEqual(r.data['archived']['payed'], 1)
        self.assertEqual(r.data['archived']['not_payed'], 0)

    def test_contract_stats_ongoing_grouped(self):
        v1 = make_vehicle(self.action, self.parking, fleet_id=20)
        v2 = make_vehicle(self.action, self.parking, fleet_id=21)
        b = self.new_beneficiary()
        make_contract(v1, b, self.user, self.action, contract_status='pending')
        make_contract(v2, b, self.user, self.action, contract_status='waiting')
        r = self.client.post('/api/contract-stats/ongoing_grouped/',
                             [{'referents': [self.user.pk], 'id': 1}],
                             format='json')
        self.assertEqual(r.status_code, 200)
        # r.data keeps the raw Python dict — integer key 1, not string '1'
        self.assertEqual(r.data[1], 2)

    def _make_contracts(self, start, count):
        for i in range(start, start + count):
            user = make_user(f'ref{i}@test.com', action=self.action)
            parking = make_parking(f'Parking{i}', action=self.action)
            contract = make_contract(
                make_vehicle(self.action, parking, fleet_id=1000 + i),
                make_beneficiary(self.action, email=f'benef{i}@test.com'), user, self.action)
            contract.created_by = contract.ended_by = user
            contract.save()

    def _count_list_queries(self):
        with CaptureQueriesContext(connection) as queries:
            r = self.client.get('/api/contract/?limit=50')
        self.assertEqual(r.status_code, 200)
        return len(queries), r.data['count']

    def test_list_costs_at_most_one_query_per_contract(self):
        self._make_contracts(0, 2)
        queries_before, count_before = self._count_list_queries()
        self._make_contracts(2, 10)
        queries_after, count_after = self._count_list_queries()
        self.assertEqual(count_after, count_before + 10)
        self.assertLessEqual(queries_after - queries_before, 10)

    def test_list_and_retrieve_return_the_same_data_as_without_joins(self):
        self._make_contracts(0, 3)
        for row in self.client.get('/api/contract/?limit=50').data['results']:
            expected = ContractSerializer(Contract.objects.get(pk=row['id'])).data
            self.assertEqual(row, expected)
            self.assertEqual(self.client.get(f"/api/contract/{row['id']}/").data, expected)

    def test_ties_are_ordered_by_id_in_the_direction_of_the_sort(self):
        self._make_contracts(0, 4)
        ids = sorted(Contract.objects.filter(action=self.action).values_list('id', flat=True))
        for ordering, expected in (('start_date', ids), ('-start_date', ids[::-1]), ('', ids)):
            r = self.client.get(f'/api/contract/?limit=50&ordering={ordering}')
            self.assertEqual([c['id'] for c in r.data['results']], expected, ordering)

    def test_pagination_returns_each_row_once_when_the_sort_has_ties(self):
        self._make_contracts(0, 10)
        for url in ('contract/?ordering=-start_date', 'beneficiary/?ordering=first_name', 'vehicle/?ordering=brand'):
            total = self.client.get(f'/api/{url}&limit=1').data['count']
            ids = []
            for offset in range(0, total, 3):
                ids += [row['id'] for row in self.client.get(f'/api/{url}&limit=3&offset={offset}').data['results']]
            self.assertEqual(sorted(ids), sorted(set(ids)), url)
            self.assertEqual(len(ids), total, url)


class CancelEndContractTest(BaseAPITest):
    """Annulation d'une clôture pendant 15 minutes (story 8.2)."""

    def setUp(self):
        super().setUp()
        self.vehicle = self.new_vehicle(vehicle_status='rented', kilometer=10000)
        self.contract = self.new_contract(vehicle=self.vehicle)
        self.before = self._state()

    def _state(self):
        c = Contract.objects.values(
            'status', 'price', 'deposit', 'discount', 'end_kilometer', 'ended_at', 'ended_by', 'before_end',
        ).get(pk=self.contract.pk)
        v = Vehicle.objects.values('status', 'kilometer').get(pk=self.vehicle.pk)
        return c, v

    def _end(self, **kwargs):
        data = {'end_kilometer': 12000, 'price': 999, 'deposit': 1, 'discount': 99, **kwargs}
        r = self.client.patch(f'/api/contract/{self.contract.pk}/end/', data)
        self.assertEqual(r.status_code, 200, r.data)

    def _cancel(self):
        return self.client.post(f'/api/contract/{self.contract.pk}/cancel-end/')

    def _assert_refused(self, code, contract_id=None):
        state = self._state()
        preview = self.client.get(f'/api/contract/{self.contract.pk}/cancel-end/')
        self.assertEqual(preview.status_code, 200)
        self.assertEqual(preview.data['refusal']['code'], code)
        r = self._cancel()
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.data['code'], code)
        self.assertEqual(r.data['contract_id'], contract_id)
        self.assertTrue(r.data['error'])
        self.assertEqual(self._state(), state)

    def test_cancel_restores_everything(self):
        self._end()
        self.assertNotEqual(self._state(), self.before)
        self.assertEqual(self._cancel().status_code, 200)
        self.assertEqual(self._state(), self.before)
        self.contract.refresh_from_db()
        self.assertEqual(self.contract.end_cancelled_by, self.user)
        self.assertIsNotNone(self.contract.end_cancelled_at)

    def test_cancel_restores_a_waiting_contract(self):
        Contract.objects.filter(pk=self.contract.pk).update(status='waiting')
        self._end()
        self.assertEqual(self._cancel().status_code, 200)
        self.assertEqual(self._state()[0]['status'], 'waiting')

    def test_preview_gives_values_after_cancel_and_changes_nothing(self):
        self._end()
        state = self._state()
        r = self.client.get(f'/api/contract/{self.contract.pk}/cancel-end/')
        self.assertEqual(r.status_code, 200)
        self.assertIsNone(r.data['refusal'])
        self.assertEqual(r.data['restored_status'], 'pending')
        self.assertEqual(r.data['restored_price'], self.before[0]['price'])
        self.assertEqual(r.data['restored_deposit'], self.before[0]['deposit'])
        self.assertEqual(r.data['restored_discount'], self.before[0]['discount'])
        self.assertEqual(r.data['restored_vehicle_kilometer'], 10000)
        self.assertEqual(r.data['payments_sum'], 0)
        self.assertEqual(self._state(), state)

    def test_cancel_keeps_payments_of_a_paid_contract(self):
        make_payment(self.contract, amount=900, user=self.user)
        self._end()
        self.assertEqual(self._state()[0]['status'], 'payed')
        self.assertEqual(self._cancel().status_code, 200)
        self.assertEqual(self._state(), self.before)
        self.assertEqual(self.contract.getPaymentsSum(), 900)

    def test_cancel_keeps_a_mileage_changed_since(self):
        self._end()
        Vehicle.objects.filter(pk=self.vehicle.pk).update(kilometer=12300)
        self.assertEqual(self._cancel().status_code, 200)
        self.assertEqual(self._state()[1], {'status': 'rented', 'kilometer': 12300})

    def test_contract_can_be_ended_again_after_cancel(self):
        self._end()
        self._cancel()
        self._end(end_kilometer=10500)
        c, v = self._state()
        self.assertEqual((c['status'], c['end_kilometer']), ('over', 10500))
        self.assertEqual(v, {'status': 'available', 'kilometer': 10500})

    def test_refused_if_not_ended(self):
        self._assert_refused('not_ended')

    def test_refused_after_15_minutes(self):
        self._end()
        Contract.objects.filter(pk=self.contract.pk).update(ended_at=timezone.now() - timedelta(minutes=14))
        self.assertIsNone(self.client.get(f'/api/contract/{self.contract.pk}/cancel-end/').data['refusal'])
        Contract.objects.filter(pk=self.contract.pk).update(ended_at=timezone.now() - timedelta(minutes=16))
        self._assert_refused('too_late')

    def test_refused_without_previous_state(self):
        # Contrat clôturé avant la v1.11.0 : rien à rétablir
        self._end()
        Contract.objects.filter(pk=self.contract.pk).update(before_end=None)
        self._assert_refused('too_late')

    def test_refused_if_vehicle_rented_again(self):
        self._end()
        other = self.new_contract(vehicle=self.vehicle)
        self._assert_refused('rented', other.pk)
        # Même clôturé depuis, cet autre contrat a changé l'histoire du véhicule
        Contract.objects.filter(pk=other.pk).update(status='over')
        self._assert_refused('rented', other.pk)

    def test_refused_if_archived_or_transferred(self):
        self._end()
        Contract.objects.filter(pk=self.contract.pk).update(archived=True)
        self._assert_refused('archived')
        Contract.objects.filter(pk=self.contract.pk).update(archived=False)
        Vehicle.objects.filter(pk=self.vehicle.pk).update(archived=True)
        self._assert_refused('archived')
        Vehicle.objects.filter(pk=self.vehicle.pk).update(archived=False, action=make_action('Other'))
        self._assert_refused('transferred')

    def test_renewed_contract_refused_until_renewal_is_deleted(self):
        c = self.contract
        r = self.client.post(f'/api/contract/{c.pk}/renew/', {
            'vehicle': self.vehicle.pk, 'beneficiary': c.beneficiary.pk, 'referent': self.user.pk,
            'start_date': str(c.end_date), 'end_date': str(c.end_date + timedelta(days=30)),
            'price': 100, 'deposit': 100, 'depositPaymentMode': 'cash', 'status': 'pending',
            'closing': {'end_kilometer': 12000, 'price': 999, 'deposit': 1, 'discount': 99},
        }, format='json')
        self.assertEqual(r.status_code, 201, r.data)
        self._assert_refused('renewed', r.data['id'])
        self.assertEqual(self.client.delete(f"/api/contract/{r.data['id']}/").status_code, 204)
        self.assertEqual(self._cancel().status_code, 200)
        self.assertEqual(self._state(), self.before)

    def test_requires_delete_permission_and_current_action(self):
        self._end()
        url = f'/api/contract/{self.contract.pk}/cancel-end/'
        self.client.force_authenticate(user=make_user(
            'nodelete@test.com', action=self.action, perms=('add_contract', 'change_contract')))
        self.assertEqual(self.client.get(url).status_code, 403)
        self.assertEqual(self.client.post(url).status_code, 403)
        self.client.force_authenticate(user=make_user('other@test.com', action=make_action('Other'), superuser=True))
        self.assertEqual(self.client.post(url).status_code, 404)
        self.client.force_authenticate(user=make_user('ref@test.com', action=self.action, perms=('delete_contract',)))
        self.assertEqual(self.client.post(url).status_code, 200)

    def test_new_fields_are_not_writable(self):
        r = self.client.patch(f'/api/contract/{self.contract.pk}/', {
            'before_end': {'price': 0}, 'end_cancelled_by': self.user.pk, 'end_cancelled_at': '2026-01-01T00:00:00Z',
        }, format='json')
        self.assertEqual(r.status_code, 200)
        self.assertNotIn('before_end', r.data)
        self.contract.refresh_from_db()
        self.assertIsNone(self.contract.before_end)
        self.assertIsNone(self.contract.end_cancelled_by)
        self.assertIsNone(self.contract.end_cancelled_at)

    def test_end_get_identifies_the_contract(self):
        r = self.client.get(f'/api/contract/{self.contract.pk}/end/')
        self.assertEqual(r.data['id'], self.contract.pk)
        self.assertEqual(r.data['vehicle']['fleet_id'], self.vehicle.fleet_id)
        self.assertEqual(r.data['beneficiary']['last_name'], 'Dupont')
        self.assertIn('start_date', r.data)
        self.assertIn('created_at', r.data)

    def test_second_end_says_who_closed_the_contract(self):
        self._end()
        r = self.client.patch(f'/api/contract/{self.contract.pk}/end/',
                              {'end_kilometer': 12000, 'price': 1, 'deposit': 1, 'discount': 0})
        self.assertEqual(r.status_code, 400)
        self.assertIn('First Last', r.data['error'])


# ── Payment ───────────────────────────────────────────────────────────────────

class PaymentViewSetTest(BaseAPITest):
    def setUp(self):
        super().setUp()
        v = self.new_vehicle()
        b = self.new_beneficiary()
        self.contract = make_contract(
            v, b, self.user, self.action, price=500, contract_status='over',
        )
        self.url = f'/api/contract/{self.contract.pk}/payment/'

    def test_create_payment(self):
        r = self.client.post(self.url, {'amount': 100, 'mode': 'cash'})
        self.assertEqual(r.status_code, status.HTTP_201_CREATED)
        self.assertEqual(Payment.objects.filter(contract=self.contract).count(), 1)

    def test_create_sets_created_by_to_current_user(self):
        r = self.client.post(self.url, {'amount': 100, 'mode': 'cash'})
        self.assertEqual(r.status_code, status.HTTP_201_CREATED)
        payment = Payment.objects.get(pk=r.data['id'])
        self.assertEqual(payment.created_by, self.user)

    def test_create_rejects_zero_amount(self):
        r = self.client.post(self.url, {'amount': 0, 'mode': 'cash'})
        self.assertEqual(r.status_code, status.HTTP_400_BAD_REQUEST)

    def test_create_rejects_negative_amount(self):
        r = self.client.post(self.url, {'amount': -50, 'mode': 'cash'})
        self.assertEqual(r.status_code, status.HTTP_400_BAD_REQUEST)

    def test_create_rejects_amount_exceeding_price(self):
        r = self.client.post(self.url, {'amount': 600, 'mode': 'cash'})
        self.assertEqual(r.status_code, status.HTTP_400_BAD_REQUEST)

    def test_create_rejects_when_total_would_exceed_price(self):
        make_payment(self.contract, amount=400)
        r = self.client.post(self.url, {'amount': 200, 'mode': 'cash'})
        self.assertEqual(r.status_code, status.HTTP_400_BAD_REQUEST)

    def test_create_fails_on_archived_contract(self):
        self.contract.archived = True
        self.contract.save()
        r = self.client.post(self.url, {'amount': 100, 'mode': 'cash'})
        self.assertEqual(r.status_code, status.HTTP_400_BAD_REQUEST)

    def test_create_fails_on_already_paid_contract(self):
        self.contract.status = 'payed'
        self.contract.save()
        r = self.client.post(self.url, {'amount': 100, 'mode': 'cash'})
        self.assertEqual(r.status_code, status.HTTP_400_BAD_REQUEST)

    def test_full_payment_transitions_contract_to_payed(self):
        r = self.client.post(self.url, {'amount': 500, 'mode': 'cash'})
        self.assertEqual(r.status_code, status.HTTP_201_CREATED)
        self.contract.refresh_from_db()
        self.assertEqual(self.contract.status, 'payed')

    def test_delete_latest_payment_succeeds(self):
        p = make_payment(self.contract, amount=100)
        r = self.client.delete(f'{self.url}{p.pk}/')
        self.assertEqual(r.status_code, status.HTTP_204_NO_CONTENT)

    def test_delete_non_latest_payment_fails(self):
        p1 = make_payment(self.contract, amount=100)
        Payment.objects.filter(pk=p1.pk).update(
            created_at=timezone.now() - timedelta(seconds=10)
        )
        make_payment(self.contract, amount=50)
        r = self.client.delete(f'{self.url}{p1.pk}/')
        self.assertEqual(r.status_code, status.HTTP_400_BAD_REQUEST)

    def test_summary_returns_correct_aggregates(self):
        make_payment(self.contract, amount=200)
        make_payment(self.contract, amount=100)
        r = self.client.get(f'{self.url}summary/')
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data['payments_sum'], 300)
        self.assertEqual(r.data['total_due'], 500)
        self.assertEqual(r.data['nb_payments'], 2)
        self.assertFalse(r.data['is_payed'])

    def test_get_participation_pdf_for_garrigues_action(self):
        garrigues_action = make_action('Garrigues')
        parking = make_parking(action=garrigues_action)
        user = make_user('garrigues@test.com', action=garrigues_action)
        v = make_vehicle(garrigues_action, parking, fleet_id=42)
        b = make_beneficiary(garrigues_action, email='garrigues-b@test.com')
        contract = make_contract(v, b, user, garrigues_action, price=500, contract_status='over')
        payment = make_payment(contract, amount=100)
        # Les paiements ne se lisent que dans l'Action courante : on se place sur Garrigues.
        self.user.actions.add(garrigues_action)
        self.user.current_action = garrigues_action
        self.user.save()
        r = self.client.get(f'/api/contract/{contract.pk}/payment/{payment.pk}/get_participation_pdf/')
        self.assertEqual(r.status_code, status.HTTP_200_OK)
        self.assertEqual(r['Content-Type'], 'application/pdf')

    def test_summary_is_payed_true_when_fully_paid(self):
        self.contract.status = 'payed'
        self.contract.save()
        r = self.client.get(f'{self.url}summary/')
        self.assertTrue(r.data['is_payed'])

    def test_update_payment_amount(self):
        p = make_payment(self.contract, amount=100)
        r = self.client.patch(f'{self.url}{p.pk}/', {'amount': 150, 'mode': 'cash'})
        self.assertEqual(r.status_code, 200)
        p.refresh_from_db()
        self.assertEqual(p.amount, 150)

    def test_update_rejects_total_exceeding_price(self):
        p = make_payment(self.contract, amount=100)
        r = self.client.patch(f'{self.url}{p.pk}/', {'amount': 600, 'mode': 'cash'})
        self.assertEqual(r.status_code, 400)

    def test_delete_payment_reverts_contract_to_over(self):
        r = self.client.post(self.url, {'amount': 500, 'mode': 'cash'})
        self.assertEqual(r.status_code, status.HTTP_201_CREATED)
        self.contract.refresh_from_db()
        self.assertEqual(self.contract.status, 'payed')
        r2 = self.client.delete(f'{self.url}{r.data["id"]}/')
        self.assertEqual(r2.status_code, status.HTTP_204_NO_CONTENT)
        self.contract.refresh_from_db()
        self.assertEqual(self.contract.status, 'over')

    def test_list_payments_for_contract(self):
        make_payment(self.contract, amount=100)
        make_payment(self.contract, amount=50)
        r = self.client.get(self.url)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data['count'], 2)


# ── WhoAmI / UserAction ───────────────────────────────────────────────────────

class WhoAmITest(BaseAPITest):
    def test_returns_current_user_email(self):
        r = self.client.get('/api/whoami/')
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data['email'], self.user.email)

    def test_includes_is_superuser_flag(self):
        r = self.client.get('/api/whoami/')
        self.assertTrue(r.data['is_superuser'])

    def test_wear_input_defaults_to_slider(self):
        r = self.client.get('/api/whoami/')
        self.assertEqual(r.data['inspection_wear_input'], 'slider')

    def test_user_can_update_own_wear_input(self):
        r = self.client.patch('/api/whoami/preferences/', {'inspection_wear_input': 'slider'}, format='json')
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data['inspection_wear_input'], 'slider')
        self.user.refresh_from_db()
        self.assertEqual(self.user.inspection_wear_input, 'slider')

    def test_invalid_wear_input_is_refused(self):
        r = self.client.patch('/api/whoami/preferences/', {'inspection_wear_input': 'dial'}, format='json')
        self.assertEqual(r.status_code, 400)

    def test_preferences_never_touch_other_fields_or_users(self):
        other = get_user_model().objects.create_user(
            username='autre', email='autre@example.com', password='x', first_name='A', last_name='B', phone='0',
        )
        regular = get_user_model().objects.create_user(
            username='simple', email='simple@example.com', password='x', first_name='S', last_name='U', phone='0',
        )
        self.client.force_authenticate(user=regular)
        r = self.client.patch('/api/whoami/preferences/', {
            'inspection_wear_input': 'slider', 'is_superuser': True, 'email': 'hack@example.com', 'id': other.pk,
        }, format='json')
        self.assertEqual(r.status_code, 200)
        regular.refresh_from_db()
        other.refresh_from_db()
        self.assertEqual(regular.inspection_wear_input, 'slider')
        self.assertFalse(regular.is_superuser)
        self.assertEqual(regular.email, 'simple@example.com')
        self.assertEqual(other.inspection_wear_input, 'slider')
        self.assertEqual(other.email, 'autre@example.com')

    def test_unauthenticated_cannot_update_preferences(self):
        self.client.force_authenticate(user=None)
        r = self.client.patch('/api/whoami/preferences/', {'inspection_wear_input': 'slider'}, format='json')
        self.assertEqual(r.status_code, 401)


class UserActionViewSetTest(BaseAPITest):
    def test_list_returns_current_action(self):
        r = self.client.get('/api/user-actions/')
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data['current_action']['id'], self.action.pk)

    def test_create_updates_current_action(self):
        new_action = make_action('NewAction')
        self.user.actions.add(new_action)
        r = self.client.post('/api/user-actions/', {'current_action': new_action.pk})
        self.assertEqual(r.status_code, 200)
        self.user.refresh_from_db()
        self.assertEqual(self.user.current_action, new_action)

    def test_non_member_cannot_switch_to_foreign_action(self):
        foreign_action = make_action('ForeignAction')
        foreign_beneficiary = make_beneficiary(foreign_action)
        user = make_user('member@test.com', action=self.action,
                         perms=('view_beneficiary', 'change_beneficiary'))
        self.client.force_authenticate(user=user)
        url = f'/api/beneficiary/{foreign_beneficiary.pk}/'
        self.assertEqual(self.client.get(url).status_code, 404)

        r = self.client.post('/api/user-actions/', {'current_action': foreign_action.pk})

        self.assertEqual(r.status_code, 400)
        self.assertIn('current_action', r.data)
        user.refresh_from_db()
        self.assertEqual(user.current_action, self.action)
        self.assertEqual(self.client.get(url).status_code, 404)
        self.assertEqual(self.client.patch(url, {'city': 'Lyon'}).status_code, 404)

    def test_member_can_switch_to_own_action(self):
        second_action = make_action('SecondAction')
        user = make_user('member@test.com', action=self.action)
        user.actions.add(second_action)
        self.client.force_authenticate(user=user)
        r = self.client.post('/api/user-actions/', {'current_action': second_action.pk})
        self.assertEqual(r.status_code, 200)
        user.refresh_from_db()
        self.assertEqual(user.current_action, second_action)

    def test_superuser_can_switch_to_any_action(self):
        foreign_action = make_action('ForeignAction')
        r = self.client.post('/api/user-actions/', {'current_action': foreign_action.pk})
        self.assertEqual(r.status_code, 200)
        self.user.refresh_from_db()
        self.assertEqual(self.user.current_action, foreign_action)

    def test_superuser_sees_all_actions_in_list(self):
        other_action = make_action('OtherAction')
        r = self.client.get('/api/user-actions/')
        action_ids = [a['id'] for a in r.data['actions']]
        self.assertIn(self.action.pk, action_ids)
        self.assertIn(other_action.pk, action_ids)


# ── Parking ───────────────────────────────────────────────────────────────────

class ParkingViewSetTest(BaseAPITest):
    def test_list_returns_parking(self):
        r = self.client.get('/api/parking/')
        self.assertEqual(r.status_code, 200)
        names = [p['name'] for p in r.data['results']]
        self.assertIn('TestParking', names)

    def test_create_parking(self):
        r = self.client.post('/api/parking/', {
            'name': 'New Parking',
            'actions': [self.action.pk],
        })
        self.assertEqual(r.status_code, status.HTTP_201_CREATED)
        self.assertTrue(Parking.objects.filter(name='New Parking').exists())

    def test_filter_by_action(self):
        other_parking = make_parking('UnrelatedParking')
        r = self.client.get(f'/api/parking/?actions={self.action.pk}')
        self.assertEqual(r.status_code, 200)
        names = [p['name'] for p in r.data['results']]
        self.assertIn('TestParking', names)
        self.assertNotIn('UnrelatedParking', names)


# ── Referent (User) ───────────────────────────────────────────────────────────

class ReferentViewSetTest(BaseAPITest):
    def test_list_returns_users(self):
        r = self.client.get('/api/referent/')
        self.assertEqual(r.status_code, 200)
        self.assertGreaterEqual(r.data['count'], 1)
        emails = [u['email'] for u in r.data['results']]
        self.assertIn(self.user.email, emails)

    def test_filter_by_action(self):
        other_action = make_action('UserFilterAction')
        other_user = make_user('other_ref@test.com', action=other_action)
        r = self.client.get(f'/api/referent/?actions={self.action.pk}')
        self.assertEqual(r.status_code, 200)
        emails = [u['email'] for u in r.data['results']]
        self.assertIn(self.user.email, emails)
        self.assertNotIn(other_user.email, emails)

    def test_search_by_email(self):
        r = self.client.get(f'/api/referent/?search={self.user.email}')
        self.assertEqual(r.status_code, 200)
        self.assertGreaterEqual(r.data['count'], 1)
        emails = [u['email'] for u in r.data['results']]
        self.assertIn(self.user.email, emails)


# ── Lecture protégée : contrats, bénéficiaires, paiements, statistiques ───────

class ReadPermissionTest(BaseAPITest):
    """La lecture exige view_* (avant : tout utilisateur connecté lisait contrats, bénéficiaires et paiements)."""

    def setUp(self):
        super().setUp()
        self.contract = self.new_contract()
        self.payment = make_payment(self.contract, amount=50, user=self.user)
        self.base = f'/api/contract/{self.contract.pk}/payment/'

    def _as(self, *perms):
        codenames = [perm.split('.')[1] for perm in perms]  # make_user attend le codename seul
        user = make_user(f'u{len(perms)}-{"-".join(codenames) or "none"}@test.com', action=self.action, perms=codenames)
        self.client.force_authenticate(user=user)

    def test_without_view_permissions_reads_are_refused(self):
        self._as()
        for url in ('/api/contract/', f'/api/contract/{self.contract.pk}/', '/api/beneficiary/',
                    f'/api/beneficiary/{self.contract.beneficiary.pk}/', self.base, f'{self.base}summary/',
                    '/api/contract-stats/'):
            self.assertEqual(self.client.get(url).status_code, 403, url)

    def test_with_view_permissions_reads_are_allowed(self):
        self._as('api.view_contract', 'api.view_beneficiary', 'api.view_payment')
        for url in ('/api/contract/', f'/api/contract/{self.contract.pk}/', '/api/beneficiary/', self.base,
                    f'{self.base}summary/', '/api/contract-stats/'):
            self.assertEqual(self.client.get(url).status_code, 200, url)

    def test_vehicle_stats_requires_authentication_only(self):
        self._as()
        self.assertEqual(self.client.get('/api/vehicle-stats/').status_code, 200)
        self.client.force_authenticate(user=None)
        self.assertEqual(self.client.get('/api/vehicle-stats/').status_code, 401)
        self.assertEqual(self.client.get('/api/contract-stats/').status_code, 401)

    def test_payments_of_another_action_are_not_readable(self):
        other_action = make_action('Autre')
        other_parking = make_parking('P2', action=other_action)
        other_vehicle = make_vehicle(other_action, other_parking, fleet_id=99)
        other_contract = make_contract(other_vehicle, make_beneficiary(other_action, email='autre@test.com'),
                                       self.user, other_action)
        make_payment(other_contract, amount=10, user=self.user)
        self._as('api.view_contract', 'api.view_payment')
        self.assertEqual(self.client.get(f'/api/contract/{other_contract.pk}/payment/').status_code, 404)
        self.assertEqual(self.client.get(f'/api/contract/{other_contract.pk}/payment/summary/').status_code, 404)
