"""Story 8.3 : clôture, annulation et suppression d'un contrat avec l'historique kilométrique et la maintenance."""
import datetime
from unittest import mock

from django.core import mail
from django.utils import timezone

from api.models import Contract
from notifications.models import Notification
from .models import MileageEntry
from .test_blocking import DAY
from .test_notifications import ActionHelpers, NotificationBase


class ContractClosingBase(ActionHelpers, NotificationBase):

    def setUp(self):
        super().setUp()
        self.vehicle.kilometer = 10000
        self.vehicle.save()
        self.entry(10000, self.today - 30 * DAY)

    def request(self, method, path, data=None, user=None):
        self.client.force_authenticate(user=user or self.referent)
        with self.captureOnCommitCallbacks(execute=True):
            return getattr(self.client, method)(path, data, format='json')

    def cancel(self, contract):
        return self.request('post', f'/api/contract/{contract.pk}/cancel-end/')

    def preview(self, contract):
        return self.request('get', f'/api/contract/{contract.pk}/cancel-end/').data

    def end_entries(self, contract):
        return MileageEntry.objects.filter(source='contract_end', source_id=contract.pk)

    def assert_vehicle(self, vehicle_status, kilometer):
        self.vehicle.refresh_from_db()
        self.assertEqual((self.vehicle.status, self.vehicle.kilometer), (vehicle_status, kilometer))


class EndContractTestCase(ContractClosingBase):

    def test_second_end_writes_nothing(self):
        self.measure(self.today - 5 * DAY, 1)
        contract = self.rent()
        self.end(contract)
        notifications = Notification.objects.count()
        response = self.request('patch', f'/api/contract/{contract.pk}/end/',
                                {'end_kilometer': 11000, 'price': 1, 'deposit': 1, 'discount': 0})
        self.assertEqual(response.status_code, 400)
        self.assertIn('déjà été clôturé', response.data['error'])
        self.assertEqual([e.value for e in self.end_entries(contract)], [10300])
        self.assertEqual(Notification.objects.count(), notifications)
        self.assert_vehicle('maintenance', 10300)

    def test_failure_leaves_nothing_written(self):
        contract = self.rent()
        self.client.raise_request_exception = False
        with mock.patch('garage.alerts.apply_automatic_maintenance', side_effect=RuntimeError):
            response = self.request('patch', f'/api/contract/{contract.pk}/end/',
                                    {'end_kilometer': 10300, 'price': 500, 'deposit': 100, 'discount': 0})
        self.assertEqual(response.status_code, 500)
        contract.refresh_from_db()
        self.assertEqual((contract.status, contract.end_kilometer, contract.before_end), ('pending', None, None))
        self.assertFalse(self.end_entries(contract).exists())
        self.assert_vehicle('rented', 10000)

    def test_concurrent_end_writes_once(self):
        """Revue 8.3 : la garde « déjà clôturé » relit le contrat sous verrou, pas l'objet chargé avant la transaction."""
        contract = self.rent()
        stale = Contract.objects.get(pk=contract.pk)
        self.end(contract)
        with mock.patch('api.views.ContractViewSet.get_object', return_value=stale):
            response = self.request('patch', f'/api/contract/{contract.pk}/end/',
                                    {'end_kilometer': 11000, 'price': 1, 'deposit': 1, 'discount': 0})
        self.assertEqual(response.status_code, 400)
        self.assertIn('déjà été clôturé', response.data['error'])
        self.assertEqual([e.value for e in self.end_entries(contract)], [10300])
        self.assert_vehicle('available', 10300)

    def test_vehicle_follows_even_with_a_future_entry(self):
        contract = self.rent()
        self.entry(10000, self.today + 10 * DAY, source='contract_start')
        self.end(contract)
        self.assert_vehicle('available', 10300)


class CancelEndHistoryTestCase(ContractClosingBase):

    def test_cancel_removes_the_entry_and_restores_the_kilometer(self):
        contract = self.rent()
        self.end(contract)
        self.assertEqual(self.preview(contract)['restored_vehicle_kilometer'], 10000)
        self.assertEqual(self.cancel(contract).status_code, 200)
        self.assertFalse(self.end_entries(contract).exists())
        self.assert_vehicle('rented', 10000)

    def test_cancel_without_entry(self):
        # Clôture faite juste avant la mise en ligne du garage
        contract = self.rent()
        self.end(contract)
        self.end_entries(contract).delete()
        self.assertEqual(self.cancel(contract).status_code, 200)
        self.assert_vehicle('rented', 10000)

    def test_cancel_keeps_a_later_reading(self):
        for value in (10300, 10450):
            with self.subTest(value=value):
                contract = self.rent()
                self.end(contract)
                later = self.entry(value, self.today, source='inspection')
                self.assertEqual(self.preview(contract)['restored_vehicle_kilometer'], value)
                self.assertEqual(self.cancel(contract).status_code, 200)
                self.assertFalse(self.end_entries(contract).exists())
                self.assert_vehicle('rented', value)
                # Remise en état pour le cas suivant
                later.delete()
                Contract.objects.all().delete()
                self.vehicle.kilometer = 10000
                self.vehicle.save()

    def test_refused_if_the_entry_was_corrected(self):
        contract = self.rent()
        self.end(contract)
        response = self.request('post', f'/api/garage/mileage/{self.vehicle.pk}/correct/',
                                {'entry': self.end_entries(contract).get().pk, 'value': 10200, 'reason': 'Erreur'},
                                user=self.responsable)
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(self.preview(contract)['refusal']['code'], 'mileage_corrected')
        refused = self.cancel(contract)
        self.assertEqual((refused.status_code, refused.data['code']), (400, 'mileage_corrected'))
        self.assertTrue(self.end_entries(contract).exists())
        self.assert_vehicle('available', 10200)

    def test_refused_if_the_vehicle_status_changed(self):
        """Revue 8.3 (décision de Simon du 2026-12-17) : un statut posé depuis la clôture n'est pas écrasé."""
        contract = self.rent()
        self.end(contract)
        self.vehicle.refresh_from_db()
        self.vehicle.status = 'maintenance'
        self.vehicle.save()
        self.assertEqual(self.preview(contract)['refusal']['code'], 'vehicle_status_changed')
        refused = self.cancel(contract)
        self.assertEqual((refused.status_code, refused.data['code']), (400, 'vehicle_status_changed'))
        self.assertTrue(self.end_entries(contract).exists())
        self.assert_vehicle('maintenance', 10300)

    def test_cancel_settles_the_maintenance_then_a_new_end_notifies_again(self):
        self.measure(self.today - 5 * DAY, 1)
        contract = self.rent()
        self.end(contract)
        self.assert_vehicle('maintenance', 10300)
        self.assertEqual(self.cancel(contract).status_code, 200)
        self.assert_vehicle('rented', 10000)
        returns = Notification.objects.filter(kind='return_maintenance')
        self.assertFalse(returns.filter(resolved_at__isnull=True).exists())
        self.end(contract)
        self.assertEqual(self.end_entries(contract).count(), 1)
        for recipient in (self.garagiste, self.responsable):
            self.assertEqual(returns.filter(recipient=recipient).count(), 2)
            self.assertEqual(returns.filter(recipient=recipient, resolved_at__isnull=True).count(), 1)

    def test_cancel_reopens_the_blocking_alert_without_email(self):
        contract = self.rent()
        self.validate_critical_inspection()
        alerts = Notification.objects.filter(kind='blocking_condition')
        alerts.update(read_at=timezone.now())
        self.end(contract)
        self.assertFalse(alerts.filter(resolved_at__isnull=True).exists())
        emails = len(mail.outbox)
        self.assertEqual(self.cancel(contract).status_code, 200)
        self.assertEqual(alerts.count(), 3)
        self.assertEqual(alerts.filter(resolved_at__isnull=True, read_at__isnull=True).count(), 3)
        self.assertEqual(len(mail.outbox), emails)

    def test_cancel_keeps_the_alert_settled_once_the_problem_is_gone(self):
        contract = self.rent()
        sheet = self.validate_critical_inspection()
        self.end(contract)
        sheet.wear_measurements.all().delete()
        self.assertEqual(self.cancel(contract).status_code, 200)
        self.assertFalse(Notification.objects.filter(kind='blocking_condition', resolved_at__isnull=True).exists())

    def test_cancel_after_a_future_renewal_is_deleted(self):
        contract = self.rent()
        renewal = self.request('post', f'/api/contract/{contract.pk}/renew/', {
            **self.contract_payload(end_in_days=60), 'start_date': str(self.today + 30 * DAY),
            'closing': {'end_kilometer': 10300, 'price': 500, 'deposit': 100, 'discount': 0},
        }, user=self.manager)
        self.assertEqual(renewal.status_code, 201, renewal.data)
        self.assertEqual(self.request('delete', f"/api/contract/{renewal.data['id']}/").status_code, 204)
        self.assertFalse(MileageEntry.objects.filter(source='contract_start').exists())
        self.assertEqual(self.cancel(contract).status_code, 200)
        self.assert_vehicle('rented', 10000)


class DeleteContractTestCase(ContractClosingBase):

    def create(self, start_kilometer, reason=None):
        payload = {**self.contract_payload(), 'start_kilometer': start_kilometer}
        if reason:
            payload['override_reason'] = reason
        response = self.request('post', '/api/contract/', payload, user=self.manager)
        self.assertEqual(response.status_code, 201, response.data)
        return Contract.objects.get(pk=response.data['id'])

    def delete(self, contract):
        self.assertEqual(self.request('delete', f'/api/contract/{contract.pk}/').status_code, 204)

    def test_delete_removes_the_start_entry_and_its_kilometer(self):
        contract = self.create(10100)
        self.assert_vehicle('rented', 10100)
        self.delete(contract)
        self.assertFalse(MileageEntry.objects.filter(source='contract_start').exists())
        self.assert_vehicle('available', 10000)

    def test_delete_keeps_a_corrected_start_entry(self):
        contract = self.create(10100)
        entry = MileageEntry.objects.get(source='contract_start')
        self.request('post', f'/api/garage/mileage/{self.vehicle.pk}/correct/',
                     {'entry': entry.pk, 'value': 10050, 'reason': 'Erreur'}, user=self.responsable)
        self.delete(contract)
        self.assertTrue(MileageEntry.objects.filter(pk=entry.pk).exists())
        self.assert_vehicle('available', 10050)

    def test_delete_keeps_a_later_reading(self):
        contract = self.create(10100)
        self.entry(10200, self.today, source='inspection')
        self.delete(contract)
        self.assert_vehicle('available', 10200)

    def test_delete_refused_once_closed(self):
        """Revue 8.3 (décision de Simon du 2026-12-17) : on annule d'abord la clôture, qui rétablit l'historique."""
        contract = self.create(10100)
        self.end(contract)
        response = self.request('delete', f'/api/contract/{contract.pk}/')
        self.assertEqual(response.status_code, 400)
        self.assertIn('Annulez d\'abord la clôture', response.data['error'])
        self.assertTrue(Contract.objects.filter(pk=contract.pk).exists())
        self.assertTrue(self.end_entries(contract).exists())
        self.assert_vehicle('available', 10300)

    def test_override_does_not_release_a_vehicle_rented_by_another(self):
        self.vehicle.status = 'maintenance'
        self.vehicle.save()
        self.measure(self.today - 2 * DAY, 1)
        contract = self.create(10000, self.REASON)
        self.rent()
        self.delete(contract)
        self.assert_vehicle('rented', 10000)
