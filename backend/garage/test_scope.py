"""Story 5.3, partie A : portée multi-Action par garage.view_all_actions (garage/scope.py)."""
from django.contrib.auth.models import Group, Permission

from core.models import User

from .models import InspectionSheet, InterventionSheet, TechnicalControl
from .scope import garage_actions, vehicle_in_garage_scope
from .test_technical_control import TechnicalControlAPIBase


class ScopeBase(TechnicalControlAPIBase):
    """Garagiste : Actions A (courante) et B. Référent : rattaché aussi à B, Action courante A. Véhicules A, B, C."""

    def setUp(self):
        super().setUp()
        self.referent.actions.add(self.action_b)
        self.superuser = User.objects.create_superuser(username='su@test.com', email='su@test.com', password='pass',
                                                       phone='0600000199')
        self.superuser.current_action = self.action_a
        self.superuser.save()

    def as_user(self, user):
        self.client.force_authenticate(user=user)

    def ids(self, response):
        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()
        return {item['id'] for item in (data['results'] if isinstance(data, dict) else data)}


class ScopeHelpersTestCase(ScopeBase):

    def test_garage_actions(self):
        self.assertEqual(set(garage_actions(self.garagiste)), {self.action_a, self.action_b})
        self.assertEqual(set(garage_actions(self.referent)), {self.action_a})
        self.assertTrue({self.action_a, self.action_b, self.action_c} <= set(garage_actions(self.superuser)))

    def test_no_current_action_is_empty(self):
        self.referent.current_action = None
        self.referent.save()
        self.assertEqual(list(garage_actions(self.referent)), [])
        self.assertFalse(vehicle_in_garage_scope(self.referent, self.vehicle))

    def test_vehicle_in_garage_scope(self):
        self.assertTrue(vehicle_in_garage_scope(self.garagiste, self.vehicle_b))
        self.assertFalse(vehicle_in_garage_scope(self.garagiste, self.vehicle_c))
        self.assertTrue(vehicle_in_garage_scope(self.referent, self.vehicle))
        self.assertFalse(vehicle_in_garage_scope(self.referent, self.vehicle_b))
        self.assertTrue(vehicle_in_garage_scope(self.superuser, self.vehicle_c))


class ScopeGroupsTestCase(ScopeBase):

    def test_only_garagiste_has_view_all_actions(self):
        perm = Permission.objects.get(content_type__app_label='garage', codename='view_all_actions')
        holders = set(Group.objects.filter(permissions=perm).values_list('name', flat=True))
        self.assertEqual(holders, {'Garagiste'})
        self.assertTrue(self.garagiste.has_perm('garage.view_all_actions'))
        self.assertTrue(self.responsable.has_perm('garage.view_all_actions'))  # par le groupe de base
        self.assertFalse(self.referent.has_perm('garage.view_all_actions'))


class VehicleScopeTestCase(ScopeBase):
    """VehicleViewSet : lecture, modification et archivage dans la portée garage ; transfert et suppression sur
    l'Action courante."""

    def test_garagiste_reads_vehicle_of_other_action(self):
        self.as_user(self.garagiste)
        self.assertEqual(self.client.get(f'/api/vehicle/{self.vehicle_b.id}/').status_code, 200)
        self.assertEqual(self.client.get(f'/api/vehicle/{self.vehicle_c.id}/').status_code, 404)

    def test_garagiste_list_covers_all_actions(self):
        self.as_user(self.garagiste)
        ids = self.ids(self.client.get('/api/vehicle/'))
        self.assertEqual(ids, {self.vehicle.id, self.vehicle_b.id, self.scooter.id})

    def test_list_filter_on_action(self):
        self.as_user(self.garagiste)
        ids = self.ids(self.client.get(f'/api/vehicle/?action={self.action_a.id}'))
        self.assertEqual(ids, {self.vehicle.id, self.scooter.id})
        # Filtre de la colonne Action : plusieurs Actions, jamais au-delà des siennes
        ids = self.ids(self.client.get(f'/api/vehicle/?action__in={self.action_b.id},{self.action_c.id}'))
        self.assertEqual(ids, {self.vehicle_b.id})

    def test_garagiste_changes_and_archives_vehicle_of_other_action(self):
        self.as_user(self.garagiste)
        response = self.client.patch(f'/api/vehicle/{self.vehicle_b.id}/', {'color': 'rouge'}, format='json')
        self.assertEqual(response.status_code, 200, response.content)
        self.vehicle_b.refresh_from_db()
        self.assertEqual(self.vehicle_b.color, 'rouge')
        self.assertEqual(self.client.get(f'/api/vehicle/{self.vehicle_b.id}/archive/').status_code, 200)
        self.assertEqual(self.client.patch(f'/api/vehicle/{self.vehicle_b.id}/archive/').status_code, 200)
        self.vehicle_b.refresh_from_db()
        self.assertTrue(self.vehicle_b.archived)
        self.assertEqual(self.client.patch(f'/api/vehicle/{self.vehicle_b.id}/unarchive/').status_code, 200)

    def test_garagiste_outside_his_actions_and_without_delete(self):
        self.as_user(self.garagiste)
        self.assertEqual(self.client.patch(f'/api/vehicle/{self.vehicle_c.id}/', {'color': 'rouge'}, format='json').status_code, 404)
        self.assertEqual(self.client.patch(f'/api/vehicle/{self.vehicle_c.id}/archive/').status_code, 404)
        self.assertEqual(self.client.delete(f'/api/vehicle/{self.vehicle_b.id}/').status_code, 403)

    def test_garagiste_cannot_archive_vehicle_with_contracts(self):
        from api.tests import make_beneficiary, make_contract
        contract = make_contract(self.vehicle_b, make_beneficiary(self.action_b), self.referent, self.action_b,
                                 contract_status='payed')
        self.as_user(self.garagiste)
        check = self.client.get(f'/api/vehicle/{self.vehicle_b.id}/archive/').json()
        self.assertFalse(check['can_archive'])
        self.assertEqual((check['error'], check['details']), ('contracts_permission', []))
        self.assertEqual(self.client.patch(f'/api/vehicle/{self.vehicle_b.id}/archive/').status_code, 400)
        contract.refresh_from_db()
        self.vehicle_b.refresh_from_db()
        self.assertFalse(contract.archived or self.vehicle_b.archived)
        # Aucune donnée de contrat, même impayé
        contract.status = 'pending'
        contract.save()
        self.assertEqual(self.client.get(f'/api/vehicle/{self.vehicle_b.id}/archive/').json()['details'], [])

    def test_garagiste_cannot_unarchive_vehicle_with_contracts(self):
        from api.tests import make_beneficiary, make_contract
        make_contract(self.vehicle_b, make_beneficiary(self.action_b), self.referent, self.action_b,
                      contract_status='payed')
        self.vehicle_b.archived = True
        self.vehicle_b.save()
        self.as_user(self.garagiste)
        response = self.client.patch(f'/api/vehicle/{self.vehicle_b.id}/unarchive/')
        # Même forme que le refus d'archivage
        self.assertEqual(response.status_code, 400)
        self.assertEqual((response.json()['error'], response.json()['details']), ('contracts_permission', []))
        self.vehicle_b.refresh_from_db()
        self.assertTrue(self.vehicle_b.archived)

    def test_patch_cannot_archive_nor_rent(self):
        # L'archivage passe par archive/unarchive ; « loué » vient d'un contrat
        self.as_user(self.garagiste)
        response = self.client.patch(f'/api/vehicle/{self.vehicle_b.id}/', {'archived': True}, format='json')
        self.assertEqual(response.status_code, 200, response.content)
        self.vehicle_b.refresh_from_db()
        self.assertFalse(self.vehicle_b.archived)
        response = self.client.patch(f'/api/vehicle/{self.vehicle_b.id}/', {'status': 'rented'}, format='json')
        self.assertEqual(response.status_code, 400)
        self.assertIn('status', response.json())

    def test_patch_parking_of_vehicle_action_only(self):
        from api.models import Parking
        parking_a = Parking.objects.create(name='Dépôt A')
        parking_a.actions.add(self.action_a)
        parking_b = Parking.objects.create(name='Dépôt B')
        parking_b.actions.add(self.action_b)
        self.as_user(self.garagiste)
        # Véhicule de B, Action courante A : un parking de A est refusé, un de B accepté
        response = self.client.patch(f'/api/vehicle/{self.vehicle_b.id}/', {'parking': parking_a.id}, format='json')
        self.assertEqual(response.status_code, 400)
        self.assertIn('parking', response.json())
        response = self.client.patch(f'/api/vehicle/{self.vehicle_b.id}/', {'parking': parking_b.id}, format='json')
        self.assertEqual(response.status_code, 200, response.content)

    def test_referent_archives_vehicle_with_paid_contracts(self):
        from api.tests import make_beneficiary, make_contract
        contract = make_contract(self.vehicle, make_beneficiary(self.action_a), self.referent, self.action_a,
                                 contract_status='payed')
        self.as_user(self.referent)
        self.assertEqual(self.client.patch(f'/api/vehicle/{self.vehicle.id}/archive/').status_code, 200)
        contract.refresh_from_db()
        self.assertTrue(contract.archived)
        self.assertEqual(self.client.patch(f'/api/vehicle/{self.vehicle.id}/unarchive/').status_code, 200)

    def test_referent_changes_only_current_action(self):
        self.as_user(self.referent)
        self.assertEqual(self.client.patch(f'/api/vehicle/{self.vehicle_b.id}/', {'color': 'rouge'}, format='json').status_code, 404)
        self.assertEqual(self.client.patch(f'/api/vehicle/{self.vehicle_b.id}/archive/').status_code, 404)
        self.assertEqual(self.client.patch(f'/api/vehicle/{self.vehicle.id}/', {'color': 'rouge'}, format='json').status_code, 200)

    def test_referent_stays_on_current_action(self):
        self.as_user(self.referent)
        self.assertEqual(self.client.get(f'/api/vehicle/{self.vehicle_b.id}/').status_code, 404)
        self.assertEqual(self.client.get(f'/api/vehicle/{self.vehicle.id}/').status_code, 200)
        self.assertEqual(self.ids(self.client.get('/api/vehicle/')), {self.vehicle.id, self.scooter.id})

    def test_superuser_sees_all_actions(self):
        self.as_user(self.superuser)
        self.assertEqual(self.client.get(f'/api/vehicle/{self.vehicle_c.id}/').status_code, 200)


class GarageEndpointsScopeTestCase(ScopeBase):
    """Adresses du garage : véhicule B présent pour le garagiste, absent pour le référent ; C absent pour tous."""

    def test_garagiste_sheets_on_other_action(self):
        self.as_user(self.garagiste)
        response = self.client.post('/api/garage/intervention/', {'vehicle': self.vehicle_b.id})
        self.assertEqual(response.status_code, 201, response.content)
        response = self.client.post('/api/garage/inspection/', {'vehicle': self.vehicle_b.id}, format='json')
        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(self.client.post('/api/garage/intervention/', {'vehicle': self.vehicle_c.id}).status_code, 400)

    def test_referent_cannot_create_ct_on_other_action(self):
        self.as_user(self.referent)
        self.referent.user_permissions.add(Permission.objects.get(codename='add_technicalcontrol'))
        self.assertEqual(self.post(vehicle=self.vehicle_b).status_code, 400)

    def test_garagiste_reads_garage_data_of_other_action(self):
        self.as_user(self.garagiste)
        InterventionSheet.objects.create(vehicle=self.vehicle_b, created_by=self.garagiste, status='open')
        self.assertEqual(self.client.get(f'/api/garage/maintenance/{self.vehicle_b.id}/').status_code, 200)
        self.assertEqual(self.client.get(f'/api/garage/mileage/{self.vehicle_b.id}/').status_code, 200)
        self.assertIn(self.vehicle_b.id, {s['vehicle']['id'] for s in self.client.get('/api/garage/intervention/').json()['results']})
        self.assertIn('BB-402-BB', {item['imat'] for item in self.client.get('/api/garage/dashboard/').json()})
        self.assertIn(self.vehicle_b.id, self.ids(self.client.get(f'/api/garage/vehicles/?ids={self.vehicle_b.id}')))
        control = TechnicalControl.objects.create(
            vehicle=self.vehicle_b, created_by=self.garagiste, date=self.today, result='favorable', mileage=1000,
            scan='garage/technical_control/x.pdf',
        )
        self.assertIn(control.id, self.ids(self.client.get(f'/api/garage/technical-control/?vehicle={self.vehicle_b.id}')))
        self.assertEqual(self.client.get(f'/api/garage/maintenance/{self.vehicle_c.id}/').status_code, 403)
        self.assertEqual(self.client.get(f'/api/garage/mileage/{self.vehicle_c.id}/').status_code, 403)

    def test_referent_only_sees_current_action(self):
        self.as_user(self.referent)
        InterventionSheet.objects.create(vehicle=self.vehicle_b, created_by=self.garagiste, status='open')
        InspectionSheet.objects.create(vehicle=self.vehicle_b, created_by=self.garagiste, status='open')
        self.assertEqual(self.client.get(f'/api/garage/maintenance/{self.vehicle_b.id}/').status_code, 403)
        self.assertEqual(self.client.get(f'/api/garage/mileage/{self.vehicle_b.id}/').status_code, 403)
        self.assertEqual(self.client.get(f'/api/garage/maintenance/{self.vehicle.id}/').status_code, 200)
        self.assertNotIn('BB-402-BB', {item['imat'] for item in self.client.get('/api/garage/dashboard/').json()})
        self.assertEqual(self.ids(self.client.get(f'/api/garage/vehicles/?ids={self.vehicle_b.id}')), set())
        self.assertEqual(self.ids(self.client.get(f'/api/garage/technical-control/?vehicle={self.vehicle_b.id}')), set())
