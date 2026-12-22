"""Story 5.3, partie B : liste des véhicules (recherche tolérante par plaque, colonne « À faire ») et garage/vehicles/."""
from django.db import connection
from django.test import SimpleTestCase
from django.test.utils import CaptureQueriesContext

from .alerts import add_months, vehicle_todo
from .plates import normalize_plate
from .test_blocking import DAY
from .test_dashboard import DashboardBase

URL = '/api/vehicle/'


class NormalizePlateTestCase(SimpleTestCase):

    def test_normalize_plate(self):
        self.assertEqual(normalize_plate('ab-123 cd'), 'AB123CD')
        self.assertEqual(normalize_plate(' AB  123 '), 'AB123')
        self.assertEqual(normalize_plate('-'), '')
        self.assertEqual(normalize_plate(None), '')


class VehicleTodoFunctionTestCase(SimpleTestCase):

    def test_levels(self):
        one = [{'label': 'CT expiré le 01/01/2026.'}]
        self.assertEqual(vehicle_todo({'level': 'blocking', 'triggers': one}), {'kind': 'stop', 'label': one[0]['label']})
        self.assertEqual(vehicle_todo({'level': 'imminent', 'triggers': one * 3}), {'kind': 'soon', 'label': '3 travaux'})
        self.assertEqual(vehicle_todo({'level': 'ongoing', 'triggers': []}), {'kind': 'open', 'label': 'Fiche ouverte'})
        self.assertIsNone(vehicle_todo({'level': 'to_plan', 'triggers': []}))
        self.assertIsNone(vehicle_todo({'level': 'none', 'triggers': []}))
        self.assertIsNone(vehicle_todo(None))


class VehicleSearchTestCase(DashboardBase):

    def setUp(self):
        super().setUp()
        self.dashed = self.make_vehicle('AB-123-CD', 61, self.action_a, 1000)
        self.compact = self.make_vehicle('AB123CD', 62, self.action_a, 1000)
        self.dashed.brand = 'Peugeot'
        self.dashed.save(update_fields=['brand'])
        self.client.force_authenticate(user=self.garagiste)

    def search(self, text):
        response = self.client.get(URL, {'search': text})
        self.assertEqual(response.status_code, 200, response.content)
        return {item['id'] for item in response.json()['results']}

    def test_plate_search_is_tolerant(self):
        for text in ('ab123', 'AB 123', 'AB-123', 'ab-123-cd', 'b123c'):
            self.assertEqual(self.search(text), {self.dashed.id, self.compact.id}, text)

    def test_other_fields_still_searched(self):
        self.assertEqual(self.search('Peugeot'), {self.dashed.id})
        self.assertEqual(self.search('62'), {self.compact.id})

    def test_separator_only_search_is_not_a_plate_search(self):
        # Rien à comparer sur la plaque : seule la recherche habituelle joue (les plaques qui contiennent un tiret)
        self.assertNotIn(self.compact.id, self.search('-'))

    def test_search_stays_in_scope(self):
        self.assertEqual(self.search('CC403'), set())  # véhicule de l'Action C


class VehicleTodoListTestCase(DashboardBase):

    def setUp(self):
        super().setUp()
        self.client.force_authenticate(user=self.garagiste)

    def todos(self, user=None):
        if user is not None:
            self.client.force_authenticate(user=user)
        response = self.client.get(URL, {'limit': 50})
        self.assertEqual(response.status_code, 200, response.content)
        return {item['imat']: item['todo'] for item in response.json()['results']}

    def test_kinds(self):
        self.ct(add_months(self.today, -25))  # AA-401-AA : CT expiré, bloquant
        self.overdue_oil(self.vehicle_b, km=10000)  # BB-402-BB : vidange en retard, bientôt
        self.intervention(None, None, status='open', vehicle=self.scooter)  # DD-404-DD : fiche ouverte
        todos = self.todos()
        self.assertEqual(todos['AA-401-AA']['kind'], 'stop')
        self.assertIn('CT expiré', todos['AA-401-AA']['label'])
        self.assertEqual(todos['BB-402-BB']['kind'], 'soon')
        self.assertEqual(todos['DD-404-DD'], {'kind': 'open', 'label': 'Fiche ouverte'})

    def test_nothing_to_do_is_null(self):
        self.assertIsNone(self.todos()['AA-401-AA'])

    def test_null_without_view_vehicle(self):
        self.intervention(None, None, status='open', vehicle=self.vehicle)
        self.nobody.user_permissions.add(*self.garagiste.user_permissions.all())
        self.assertIsNone(self.todos(self.nobody)['AA-401-AA'])

    def test_null_outside_list(self):
        self.intervention(None, None, status='open', vehicle=self.vehicle)
        response = self.client.get(f'{URL}{self.vehicle.id}/')
        self.assertIsNone(response.json()['todo'])

    def test_constant_queries(self):
        self.intervention(None, None, status='open', vehicle=self.vehicle)
        self.todos()  # charge le cache des droits
        with CaptureQueriesContext(connection) as few:
            self.todos()
        for i in range(17):
            vehicle = self.make_vehicle(f'EE-{500 + i}-EE', 500 + i, self.action_a, 12000)
            self.overdue_oil(vehicle)
            self.ct(self.today - 30 * DAY, vehicle=vehicle)
        with CaptureQueriesContext(connection) as many:
            todos = self.todos()
        self.assertEqual(len(todos), 20)
        self.assertEqual(len(many), len(few))


class GarageVehiclesPaginatedTestCase(DashboardBase):
    """D5 : garage/vehicles/ renvoie une réponse paginée, ids en filtre, 20 au plus sur une page."""

    def test_paginated_with_all_ids(self):
        vehicles = [self.vehicle, self.vehicle_b] + [
            self.make_vehicle(f'FF-{600 + i}-FF', 600 + i, self.action_a, 1000) for i in range(18)
        ]
        ids = ','.join(str(v.id) for v in vehicles)
        response = self.client.get('/api/garage/vehicles/', {'ids': ids})
        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()
        self.assertEqual(data['count'], 20)
        self.assertEqual({item['id'] for item in data['results']}, {v.id for v in vehicles})


class VehiclePlateFilterTestCase(DashboardBase):
    """Story 9.1 : filtre `plate`, la plaque seule, même comparaison que `search` (D10)."""

    def setUp(self):
        super().setUp()
        self.dashed = self.make_vehicle('AB-123-CD', 61, self.action_a, 1000)
        self.compact = self.make_vehicle('AB123CD', 62, self.action_b, 1000)
        self.fleet_only = self.make_vehicle('ZZ-999-ZZ', 1200, self.action_a, 1000)
        self.client.force_authenticate(user=self.garagiste)

    def plate(self, text, user=None):
        if user is not None:
            self.client.force_authenticate(user=user)
        response = self.client.get(URL, {'plate': text})
        self.assertEqual(response.status_code, 200, response.content)
        return {item['id'] for item in response.json()['results']}

    def test_plate_is_tolerant_across_actions(self):
        for text in ('ab 12', 'AB-12', 'ab12', 'b123c'):
            self.assertEqual(self.plate(text), {self.dashed.id, self.compact.id}, text)

    def test_plate_ignores_other_fields(self):
        self.assertNotIn(self.fleet_only.id, self.plate('12'))

    def test_referent_sees_current_action_only(self):
        self.referent.actions.add(self.action_b)
        self.assertEqual(self.plate('ab12', self.referent), {self.dashed.id})

    def test_archived_absent(self):
        self.compact.archived = True
        self.compact.save(update_fields=['archived'])
        self.assertEqual(self.plate('ab12'), {self.dashed.id})

    def test_separator_only_does_not_filter(self):
        self.assertIn(self.fleet_only.id, self.plate(' - '))
