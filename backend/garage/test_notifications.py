"""Story 4.5 : notifications du garage (événements, destinataires, e-mails, commande quotidienne, API, admin)."""
import datetime
from io import StringIO
from smtplib import SMTPDataError, SMTPException, SMTPRecipientsRefused
from unittest import mock

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group
from django.core import mail
from django.core.management import CommandError, call_command
from django.test import override_settings
from django.utils import timezone

from api.models import Contract
from .alerts import add_months, get_config
from notifications.models import Notification, NotificationConfig
from notifications.services import cancel_notifications
from .models import InspectionSheet, InspectionWearMeasurement, MaintenanceOverride, MileageEntry, TaskCatalog
from .test_blocking import DAY, GuardsBase
from .test_technical_control import pdf_b64

User = get_user_model()
SEND = 'core.models.EmailMultiAlternatives.send'


class NotificationBase(GuardsBase):

    def rent(self, vehicle=None, referent=None, status='pending'):
        vehicle = vehicle or self.vehicle
        contract = Contract.objects.create(
            vehicle=vehicle, beneficiary=self.beneficiary, start_date=self.today - 10 * DAY, end_date=self.today + 20 * DAY,
            price=500, deposit=100, start_kilometer=10000, referent=referent or self.referent, action=vehicle.action,
            status=status,
        )
        vehicle.status = 'rented'
        vehicle.save()
        return contract

    def expired_ct(self, days_ago=1, **kwargs):
        """CT favorable dont le dernier jour de validité était il y a `days_ago` jours."""
        return self.ct_valid_until(self.today - days_ago * DAY, **kwargs)

    def ct_valid_until(self, expiry, **kwargs):
        return self.ct(add_months(expiry, -24), expiry_date=expiry, expiry_date_source='read', **kwargs)

    def run_check(self, *args, days=0):
        """Passage de la commande, `days` jours plus tard."""
        out = StringIO()
        now = timezone.now() + datetime.timedelta(days=days)
        with mock.patch('django.utils.timezone.now', return_value=now), self.captureOnCommitCallbacks(execute=True):
            call_command('garage_daily_check', *args, stdout=out, stderr=out)
        return out.getvalue()

    def set_config(self, **values):
        config = get_config()
        for field, value in values.items():
            setattr(config, field, value)
        config.save()

    def recipients(self, kind):
        return sorted(Notification.objects.filter(kind=kind).values_list('recipient__email', flat=True))

    GARAGISTES = ['g2@test.com', 'g@test.com', 'resp@test.com']


class DailyCheckTestCase(NotificationBase):

    def test_ct_expiring_warns_the_referent_only_once(self):
        contract = self.rent()
        control = self.ct_valid_until(self.today + 14 * DAY)
        self.run_check()
        self.run_check()
        self.run_check(days=3)
        [notification] = Notification.objects.all()
        self.assertEqual((notification.recipient, notification.contract, notification.kind),
                         (self.referent, contract, 'ct_expiring'))
        self.assertEqual(notification.dedup_key, f'ct_expiring:{control.pk}:{contract.pk}')
        self.assertEqual(len(mail.outbox), 1)

    def test_ct_not_expiring_yet_or_vehicle_not_rented(self):
        self.ct_valid_until(self.today + 10 * DAY)  # disponible
        self.rent(self.vehicle_b)
        self.ct_valid_until(self.today + 15 * DAY, vehicle=self.vehicle_b)
        self.run_check()
        self.assertFalse(Notification.objects.exists())

    def test_ct_immobilized_recipients_and_vehicle_stays_rented(self):
        contract = self.rent()
        control = self.expired_ct(days_ago=3)  # passages manqués : rattrapés
        self.run_check()
        self.assertEqual(self.recipients('ct_immobilized'), sorted([*self.GARAGISTES, 'r@test.com', 'rr@test.com']))
        notification = Notification.objects.filter(recipient=self.referent).get()
        self.assertEqual(notification.dedup_key, f'ct_immobilized:{control.pk}:{contract.pk}')
        self.assertIn('CT expiré le', notification.message)
        self.assertNotIn('Dupont', notification.message)  # jamais de nom de bénéficiaire
        self.vehicle.refresh_from_db()
        self.assertEqual(self.vehicle.status, 'rented')

    def test_recipients_active_members_of_the_action_without_duplicates(self):
        self.referent.groups.add(Group.objects.get(name='Garagiste'))
        User.objects.filter(pk=self.garagiste2.pk).update(is_active=False)
        self.responsable.actions.set([self.action_b])
        self.rent()
        self.expired_ct()
        self.run_check()
        self.assertEqual(self.recipients('ct_immobilized'), ['g@test.com', 'r@test.com', 'rr@test.com'])

    def test_inactive_referent_is_not_notified(self):
        self.rent()
        User.objects.filter(pk=self.referent.pk).update(is_active=False)
        self.ct_valid_until(self.today + 5 * DAY)
        self.run_check()
        self.assertFalse(Notification.objects.exists())

    def test_rented_without_active_contract_warns_garagistes_only(self):
        self.vehicle.status = 'rented'
        self.vehicle.save()
        control = self.expired_ct()
        self.run_check()
        self.assertEqual(self.recipients('ct_immobilized'), self.GARAGISTES)
        notification = Notification.objects.first()
        self.assertIsNone(notification.contract)
        self.assertEqual(notification.dedup_key, f'ct_immobilized:{control.pk}:none')

    # ── rappels ──

    def test_daily_reminder_to_referent_and_managers(self):
        contract = self.rent()
        control = self.expired_ct()
        self.run_check()
        self.run_check()
        self.assertFalse(Notification.objects.filter(kind='ct_reminder').exists())
        self.run_check(days=1)
        self.run_check(days=1)
        self.assertEqual(self.recipients('ct_reminder'), ['r@test.com', 'rr@test.com'])
        self.assertEqual(Notification.objects.filter(kind='ct_reminder').first().dedup_key,
                         f'ct_reminder:{control.pk}:{contract.pk}:{self.today + DAY}')
        self.run_check(days=2)
        self.assertEqual(len(self.recipients('ct_reminder')), 4)

    def test_reminder_interval(self):
        self.set_config(ct_reminder_interval_days=3)
        self.rent()
        self.expired_ct()
        for day, expected in ((0, 0), (1, 0), (2, 0), (3, 2), (4, 2), (7, 4)):  # J+6 manqué : rattrapé à J+7
            self.run_check(days=day)
            self.assertEqual(len(self.recipients('ct_reminder')), expected, f'J+{day}')

    def test_recipient_added_after_the_alert_is_warned_without_moving_the_reminders(self):
        self.set_config(ct_reminder_interval_days=3)
        contract = self.rent()
        self.expired_ct()
        self.run_check()
        contract.referent = self.manager
        contract.save()
        self.run_check(days=2)
        self.assertIn(self.manager.email, self.recipients('ct_immobilized'))
        self.assertEqual(self.recipients('ct_reminder'), [])
        self.run_check(days=3)
        self.assertIn(self.manager.email, self.recipients('ct_reminder'))

    def test_recipient_added_on_a_reminder_day_gets_only_the_alert(self):
        contract = self.rent()
        self.expired_ct()
        self.run_check()
        new = User.objects.create_user(username='new@test.com', email='new@test.com', password='pass', phone='0')
        contract.referent = new
        contract.save()
        self.run_check(days=1)
        self.assertEqual(list(new.notifications.values_list('kind', flat=True)), ['ct_immobilized'])
        self.assertEqual(self.recipients('ct_reminder'), ['rr@test.com'])

    def test_no_reminder_with_zero_interval_or_once_returned(self):
        self.set_config(ct_reminder_interval_days=0)
        self.rent()
        self.expired_ct()
        self.run_check()
        self.run_check(days=5)
        self.set_config(ct_reminder_interval_days=1)
        self.vehicle.status = 'maintenance'
        self.vehicle.save()
        self.run_check(days=6)
        self.assertEqual(self.recipients('ct_reminder'), [])

    # ── contre-visite ──

    def counter_visit_ct(self, days_left, result='major_defects'):
        """CT défavorable dont le délai de contre-visite se termine dans `days_left` jours."""
        date = add_months(self.today + (days_left + 1) * DAY, -2)
        control = self.ct(date, result=result)
        from .alerts import counter_visit_deadline_from
        self.assertEqual(counter_visit_deadline_from(date), self.today + days_left * DAY)
        return control

    @mock.patch('django.utils.timezone.now', return_value=datetime.datetime(2026, 5, 15, 8, tzinfo=datetime.timezone.utc))
    def test_counter_visit_due_then_deadline(self, _now):
        self.today = datetime.date(2026, 5, 15)
        for result in ('major_defects', 'critical_defects'):  # un R est déjà immobilisé : prévenu quand même
            with self.subTest(result=result):
                Notification.objects.all().delete()
                control = self.counter_visit_ct(15, result)
                self.run_check()
                self.assertFalse(Notification.objects.exists())
                for days in (1, 2, 15):
                    self.run_check(days=days)
                self.assertEqual(self.recipients('counter_visit_due'), sorted([*self.GARAGISTES, 'rr@test.com']))
                self.assertFalse(Notification.objects.filter(kind='counter_visit_deadline').exists())
                self.run_check(days=16)
                self.run_check(days=17)
                self.assertEqual(self.recipients('counter_visit_deadline'), sorted([*self.GARAGISTES, 'rr@test.com']))
                self.assertEqual(Notification.objects.filter(kind='counter_visit_due').first().dedup_key,
                                 f'counter_visit_due:{control.pk}')
                control.delete()

    # ── mise en maintenance ──

    def status_after_check(self):
        self.run_check()
        self.vehicle.refresh_from_db()
        return self.vehicle.status

    def test_available_vehicle_with_condition_goes_to_maintenance(self):
        self.measure(self.today - 5 * DAY, 1)
        self.assertEqual(self.status_after_check(), 'maintenance')
        self.assertFalse(Notification.objects.exists())

    def test_override_is_respected_until_a_new_condition(self):
        self.measure(self.today - 5 * DAY, 1)
        self.vehicle.status = 'maintenance'
        self.vehicle.save()
        self.assertEqual(self.set_available(self.REASON).status_code, 200)
        self.assertEqual(self.status_after_check(), 'available')
        self.measure(self.today, 0)  # nouvelle mesure critique : nouvelle clé
        self.assertEqual(self.status_after_check(), 'maintenance')

    def test_contract_override_does_not_cover_the_daily_check(self):
        sheet = self.measure(self.today - 5 * DAY, 1)
        MaintenanceOverride.objects.create(vehicle=self.vehicle, created_by=self.manager, reason='x', context='contract_create',
                                           condition_keys=[f'wear_critical:{self.pads.id}:{sheet.id}'])
        self.assertEqual(self.status_after_check(), 'maintenance')

    def test_archived_vehicle_is_ignored(self):
        self.expired_ct()
        self.vehicle.archived = True
        self.vehicle.save()
        self.assertEqual(self.status_after_check(), 'available')

    # ── commande ──

    def test_dry_run_shows_and_writes_nothing(self):
        self.rent()
        self.expired_ct()
        self.ct(add_months(self.today, -40), vehicle=self.scooter)
        output = self.run_check('--dry-run')
        self.assertIn('AA-401-AA : ct_immobilized → r Test', output)
        self.assertIn('DD-404-DD : passage en maintenance (ct_immobilized)', output)
        self.scooter.refresh_from_db()
        self.assertEqual(self.scooter.status, 'available')
        self.assertFalse(Notification.objects.exists())
        self.assertEqual(mail.outbox, [])

    def test_error_on_a_vehicle_does_not_stop_the_others(self):
        from .notifications import notify_technical_control

        def fail_on_first(vehicle, *args):
            if vehicle.pk == self.vehicle.pk:
                raise ValueError('donnée illisible')
            return notify_technical_control(vehicle, *args)
        self.rent(self.vehicle_b)
        self.expired_ct(vehicle=self.vehicle_b)
        with mock.patch('garage.management.commands.garage_daily_check.notify_technical_control', side_effect=fail_on_first), \
                mock.patch('sentry_sdk.capture_exception') as sentry, self.assertRaises(CommandError):
            self.run_check()
        sentry.assert_called_once()
        self.assertEqual(self.recipients('ct_immobilized'), ['g@test.com', 'r@test.com'])


class ActionHelpers:
    """Actions qui créent ou règlent des notifications : validation d'une fiche, retour d'un contrat."""

    def setUp(self):
        super().setUp()
        TaskCatalog.objects.filter(pk=self.pads.pk).update(measured_in_inspection=True)

    def validate_critical_inspection(self):
        from .serializers import get_measurable_tasks
        sheet = InspectionSheet.objects.create(vehicle=self.vehicle, created_by=self.garagiste, status='open',
                                               start_date=self.today, start_mileage=10100)
        for task in get_measurable_tasks(self.vehicle):
            InspectionWearMeasurement.objects.create(sheet=sheet, catalog_task=task, level=1 if task == self.pads else 9)
        self.client.force_authenticate(user=self.garagiste)
        url = f'/api/garage/inspection/{sheet.id}/validate/'
        with self.captureOnCommitCallbacks(execute=True):
            first = self.client.post(url, {}, format='json')
        self.assertTrue(first.data['requires_confirmation'])
        self.assertFalse(Notification.objects.exists())  # rien avant la confirmation
        keys = [condition['key'] for condition in first.data['blocking_conditions']]
        with self.captureOnCommitCallbacks(execute=True):
            response = self.client.post(url, {'confirmed_conditions': keys}, format='json')
        self.assertEqual(response.status_code, 200, response.data)
        return sheet

    def end(self, contract):
        self.client.force_authenticate(user=self.referent)
        with self.captureOnCommitCallbacks(execute=True):
            response = self.client.patch(f'/api/contract/{contract.id}/end/',
                                         {'end_kilometer': 10300, 'price': 500, 'deposit': 100, 'discount': 0})
        self.assertEqual(response.status_code, 200, response.data)


class ActionNotificationTestCase(ActionHelpers, NotificationBase):
    """Notifications créées par une action : validation d'une fiche, retour d'un contrat."""

    def test_blocking_condition_on_a_rented_vehicle(self):
        contract = self.rent()
        sheet = self.validate_critical_inspection()
        # g@test.com a validé la fiche : pas prévenu de sa propre action
        self.assertEqual(self.recipients('blocking_condition'), ['g2@test.com', 'r@test.com', 'resp@test.com'])
        notification = Notification.objects.get(recipient=self.referent)
        self.assertEqual(notification.dedup_key, f'blocking:{contract.pk}:inspection-{sheet.pk}')
        self.assertIn('Plaquettes : usure 1/10', notification.message)
        self.assertEqual(len(mail.outbox), 3)

    def test_no_blocking_notification_when_not_rented(self):
        self.validate_critical_inspection()
        self.assertFalse(Notification.objects.exists())

    def test_intervention_key(self):
        contract = self.rent()
        self.measure(self.today - 5 * DAY, 1)
        sheet = self.intervention(self.today, 10100, status='open')
        self.client.force_authenticate(user=self.garagiste)
        url = f'/api/garage/intervention/{sheet.id}/validate/'
        keys = [c['key'] for c in self.client.post(url, {}, format='json').data['blocking_conditions']]
        self.client.post(url, {'confirmed_conditions': keys}, format='json')
        self.assertEqual(set(Notification.objects.values_list('dedup_key', flat=True)),
                         {f'blocking:{contract.pk}:intervention-{sheet.pk}'})

    def test_return_in_maintenance(self):
        self.measure(self.today - 5 * DAY, 1)
        contract = self.rent()
        self.end(contract)
        self.assertEqual(self.recipients('return_maintenance'), self.GARAGISTES)  # sans le référent, qui a clôturé
        notification = Notification.objects.first()
        contract.refresh_from_db()
        self.assertEqual((notification.contract, notification.dedup_key),
                         (contract, f'return_maintenance:{contract.pk}:{contract.ended_at.isoformat()}'))

    def test_return_without_condition(self):
        self.end(self.rent())
        self.assertFalse(Notification.objects.exists())

    def test_renewal_is_not_a_return(self):
        self.measure(self.today - 5 * DAY, 1)
        contract = self.rent()
        self.client.force_authenticate(user=self.manager)
        payload = {**self.contract_payload(end_in_days=60), 'start_date': str(self.today + 30 * DAY),
                   'closing': {'end_kilometer': 10000, 'price': 500, 'deposit': 100, 'discount': 0},
                   'override_reason': self.REASON}
        response = self.client.post(f'/api/contract/{contract.id}/renew/', payload, format='json')
        self.assertEqual(response.status_code, 201, response.data)
        self.assertFalse(Notification.objects.exists())


@override_settings(BASE_URL='https://mobilite.test/')
class EmailTestCase(NotificationBase):

    def setUp(self):
        super().setUp()
        self.contract = self.rent()

    def mail_to(self, user):
        [message] = [m for m in mail.outbox if m.to == [user.email]]
        return message

    def test_content_depends_on_the_recipient(self):
        Contract.objects.filter(pk=self.contract.pk).update(id=1234)  # pas de séparateur de milliers dans les liens
        self.expired_ct()
        self.run_check()
        self.assertEqual(len(mail.outbox), 5)
        referent, garagiste = self.mail_to(self.referent), self.mail_to(self.garagiste)
        self.assertEqual(referent.subject, 'Mobilité - URGENT - CT non valable : AA-401-AA doit revenir au garage')
        self.assertIn('*** URGENT ***\nCT expiré le', referent.body)
        self.assertIn(f'https://mobilite.test/vehicle/{self.vehicle.pk}?action={self.action_a.pk}\n', referent.body)
        self.assertIn(f'https://mobilite.test/contract/1234?action={self.action_a.pk}\n', referent.body)
        self.assertIn("Vous recevrez un rappel chaque jour tant que le véhicule n'est pas rentré.", referent.body)
        self.assertIn('rappel chaque jour', self.mail_to(self.manager).body)
        self.assertNotIn('/contract/', garagiste.body)  # sans api.view_contract
        self.assertNotIn('rappel', garagiste.body)  # les garagistes ne reçoivent pas le rappel
        self.assertNotIn('Dupont', ''.join(m.body for m in mail.outbox))
        self.assertFalse(Notification.objects.exclude(email_status='sent', emailed_at__isnull=False).exists())

    def test_reminder_sentence_follows_the_interval(self):
        self.set_config(ct_reminder_interval_days=3)
        self.expired_ct()
        self.run_check()
        self.assertIn('rappel tous les 3 jours', self.mail_to(self.referent).body)
        mail.outbox.clear()
        Notification.objects.all().delete()
        self.set_config(ct_reminder_interval_days=0)
        self.run_check()
        self.assertNotIn('rappel', self.mail_to(self.referent).body)

    def test_smtp_failure_then_retry(self):
        self.expired_ct()
        with mock.patch(SEND, side_effect=SMTPException('panne')) as send, mock.patch('sentry_sdk.capture_exception') as sentry:
            self.run_check()
        self.assertEqual(send.call_count, 1)  # arrêt au premier échec
        sentry.assert_called_once()
        self.assertEqual(Notification.objects.filter(email_status='pending', emailed_at__isnull=True).count(), 5)
        self.run_check()
        self.assertEqual(len(mail.outbox), 5)
        self.assertEqual(Notification.objects.filter(email_status='sent').count(), 5)

    def test_refused_address_does_not_stop_the_others(self):
        self.expired_ct()
        results = [SMTPRecipientsRefused({}), 1, 1, 1, 1]
        with mock.patch(SEND, side_effect=results), mock.patch('sentry_sdk.capture_exception'):
            self.run_check()
        self.assertEqual(Notification.objects.filter(email_status='sent').count(), 4)

    def test_refused_content_does_not_stop_the_others(self):
        self.expired_ct()
        with mock.patch(SEND, side_effect=[SMTPDataError(554, b'spam'), 1, 1, 1, 1]), mock.patch('sentry_sdk.capture_exception'):
            self.run_check()
        self.assertEqual(Notification.objects.filter(email_status='sent').count(), 4)

    def test_slow_server_leaves_the_rest_to_the_daily_check(self):
        self.expired_ct()
        with mock.patch('notifications.services.monotonic', side_effect=[0, 0, 10, 20]):
            self.run_check()
        self.assertEqual(len(mail.outbox), 2)
        self.run_check()
        self.assertEqual(len(mail.outbox), 5)

    def test_email_of_a_settled_problem_is_not_retried(self):
        self.expired_ct()
        with mock.patch(SEND, side_effect=SMTPException('panne')), mock.patch('sentry_sdk.capture_exception'):
            self.run_check()
        self.ct(self.today)  # saisi sans passer par l'application
        self.run_check()
        self.assertEqual(mail.outbox, [])
        self.assertEqual(Notification.objects.filter(email_status='resolved').count(), 5)

    def test_only_pending_emails_of_the_last_48_hours_are_retried(self):
        self.set_config(ct_reminder_interval_days=0)
        self.expired_ct()
        with mock.patch(SEND, side_effect=SMTPException('panne')), mock.patch('sentry_sdk.capture_exception'):
            self.run_check()
        old, disabled, cancelled, *_ = Notification.objects.all()
        Notification.objects.filter(pk=old.pk).update(created_at=timezone.now() - datetime.timedelta(hours=49))
        Notification.objects.filter(pk=disabled.pk).update(email_status='disabled')
        Notification.objects.filter(pk=cancelled.pk).update(email_status='cancelled')
        self.run_check()
        self.assertEqual(len(mail.outbox), 2)

    def test_general_switch(self):
        self.expired_ct()
        with mock.patch(SEND, side_effect=SMTPException('panne')), mock.patch('sentry_sdk.capture_exception'):
            self.run_check()  # 5 e-mails en attente
        NotificationConfig(emails_enabled=False).save()
        self.run_check(days=1)  # rappels créés pendant la coupure
        self.assertEqual(Notification.objects.filter(email_status='disabled').count(), 7)
        NotificationConfig(emails_enabled=True).save()
        self.run_check(days=1)
        self.assertEqual(mail.outbox, [])
        self.run_check(days=2)  # une notification « disabled » n'empêche pas le rappel suivant
        self.assertEqual(len(mail.outbox), 2)

    def test_switch_and_cancellation_are_read_just_before_sending(self):
        self.expired_ct()
        with self.captureOnCommitCallbacks() as callbacks:
            call_command('garage_daily_check', stdout=StringIO())
        cancelled = Notification.objects.first()
        Notification.objects.filter(pk=cancelled.pk).update(email_status='cancelled')
        NotificationConfig.objects.update(emails_enabled=False)
        for callback in callbacks:
            callback()
        self.assertEqual(mail.outbox, [])
        self.assertEqual(Notification.objects.filter(email_status='disabled').count(), 4)

    def test_cancelling_a_ct_stops_its_reminders_for_everyone_only(self):
        self.rent(self.vehicle_b)
        self.expired_ct()
        self.expired_ct(vehicle=self.vehicle_b)
        self.run_check()
        mail.outbox.clear()
        cancel_notifications([Notification.objects.get(recipient=self.referent, vehicle=self.vehicle)])
        self.run_check(days=1)
        self.assertEqual(set(Notification.objects.filter(kind='ct_reminder').values_list('vehicle', flat=True)), {self.vehicle_b.pk})
        self.assertEqual([m.to for m in mail.outbox], [['r@test.com']])


class SettledTestCase(ActionHelpers, NotificationBase):
    """Une notification est réglée quand son problème n'existe plus, qu'elle ait été lue ou non."""

    def open_kinds(self, **filters):
        return sorted(set(Notification.objects.filter(resolved_at__isnull=True, **filters).values_list('kind', flat=True)))

    def call(self, user, method, url, data, status=200):
        self.client.force_authenticate(user=user)
        with self.captureOnCommitCallbacks(execute=True):
            response = getattr(self.client, method)(url, data, format='json')
        self.assertEqual(response.status_code, status, response.data)

    def test_return_settles_the_alert_and_its_reminders_for_everyone(self):
        contract = self.rent()
        other = self.rent(self.vehicle_b)
        self.expired_ct()
        self.expired_ct(vehicle=self.vehicle_b)
        self.run_check()
        self.run_check(days=1)
        self.assertEqual(self.open_kinds(vehicle=self.vehicle), ['ct_immobilized', 'ct_reminder'])
        self.assertFalse(Notification.objects.filter(critical=False).exists())
        self.end(contract)
        self.assertEqual(self.open_kinds(vehicle=self.vehicle), ['return_maintenance'])
        self.assertFalse(Notification.objects.get(kind='return_maintenance', recipient=self.garagiste).critical)
        self.assertEqual(self.open_kinds(contract=other), ['ct_immobilized', 'ct_reminder'])

    def test_new_ct_settles_then_a_correction_reopens(self):
        self.rent()
        self.expired_ct()
        self.run_check()
        new = self.ct(self.today)
        self.run_check()
        self.assertEqual(self.open_kinds(), [])
        new.delete()  # saisi par erreur
        self.run_check()
        self.assertEqual(self.open_kinds(), ['ct_immobilized'])

    def test_reopened_alert_is_unread_and_its_stopped_email_is_sent(self):
        self.rent()
        self.expired_ct()
        with mock.patch(SEND, side_effect=[1, SMTPException('panne')]), mock.patch('sentry_sdk.capture_exception'):
            self.run_check()  # 1 envoyé, 4 en attente
        Notification.objects.update(read_at=timezone.now())
        new = self.ct(self.today)
        self.run_check()
        new.delete()
        self.run_check()
        self.assertEqual(Notification.objects.filter(read_at__isnull=True, resolved_at__isnull=True).count(), 5)
        self.assertEqual(len(mail.outbox), 4)  # pas de second e-mail identique

    def test_corrected_date_updates_the_message_and_a_later_deadline_is_announced(self):
        self.rent()
        control = self.ct_valid_until(self.today + 5 * DAY)
        self.run_check()
        type(control).objects.filter(pk=control.pk).update(expiry_date=self.today + 3 * DAY)
        self.run_check()
        self.assertIn((self.today + 3 * DAY).strftime('%d/%m/%Y'), Notification.objects.get().message)
        self.assertEqual(len(mail.outbox), 1)
        type(control).objects.filter(pk=control.pk).update(expiry_date=self.today + 60 * DAY)
        self.run_check()
        self.assertEqual(self.open_kinds(), [])
        self.run_check(days=50)
        self.assertEqual(self.open_kinds(), ['ct_expiring'])
        self.assertEqual(len(mail.outbox), 2)
        self.assertIn((self.today + 60 * DAY).strftime('%d/%m/%Y'), mail.outbox[1].body)

    def test_blocking_condition_is_no_longer_critical_once_the_ct_is_valid(self):
        self.expired_ct()
        self.rent()
        self.validate_critical_inspection()
        self.ct(self.today)
        self.run_check()
        notification = Notification.objects.get(recipient=self.referent, kind='blocking_condition')
        self.assertEqual((notification.critical, notification.resolved_at), (False, None))
        self.assertTrue(notification.message.startswith(f"Contrôle du {self.today:%d/%m/%Y}. Plaquettes"))
        self.assertNotIn('CT expiré', notification.message)

    def test_correcting_a_validated_inspection_settles_at_once(self):
        self.rent()
        sheet = self.validate_critical_inspection()
        self.call(self.responsable, 'patch', f'/api/garage/inspection/{sheet.pk}/', {
            'wear_measurements': [{'catalog_task': m.catalog_task_id, 'level': 9} for m in sheet.wear_measurements.all()],
        })
        self.assertEqual(self.open_kinds(), [])

    def test_mileage_correction_settles_at_once(self):
        self.rent()
        entry = MileageEntry.objects.create(vehicle=self.vehicle, value=99000, date=self.today, source='manual', author=self.responsable)
        with mock.patch('garage.views.schedule_refresh') as refresh:
            self.call(self.responsable, 'post', f'/api/garage/mileage/{self.vehicle.pk}/correct/',
                      {'entry': entry.pk, 'value': 10500, 'reason': 'Erreur de saisie'}, 201)
        refresh.assert_called_once()

    def test_ct_entered_in_the_app_settles_at_once(self):
        self.rent()
        self.expired_ct()
        self.run_check()
        self.call(self.responsable, 'post', '/api/garage/technical-control/', {
            'vehicle': self.vehicle.pk, 'date': str(self.today), 'kind': 'periodic', 'result': 'favorable',
            'mileage': 10500, 'scan': pdf_b64(), 'plate_read': self.vehicle.imat,
        }, 201)
        self.assertEqual(self.open_kinds(), [])

    def test_expiring_gives_way_to_immobilized(self):
        self.rent()
        self.ct_valid_until(self.today + 2 * DAY)
        self.run_check()
        self.assertEqual(self.open_kinds(), ['ct_expiring'])
        self.run_check(days=3)
        self.assertEqual(self.open_kinds(), ['ct_immobilized'])

    def test_blocking_condition_settled_by_the_repair(self):
        self.rent()
        self.validate_critical_inspection()
        self.run_check()
        self.assertEqual(self.open_kinds(), ['blocking_condition'])
        self.assertFalse(Notification.objects.filter(critical=True).exists())
        repair = self.intervention(self.today, 10200, [self.pads], status='open')
        self.call(self.garagiste, 'post', f'/api/garage/intervention/{repair.pk}/validate/', {})
        self.assertEqual(self.open_kinds(), [])

    def test_blocking_condition_is_critical_when_the_ct_is_not_valid(self):
        self.expired_ct()
        self.rent()
        self.validate_critical_inspection()
        self.assertFalse(Notification.objects.filter(critical=False).exists())

    def test_return_maintenance_settled_once_available(self):
        self.measure(self.today - 5 * DAY, 1)
        self.end(self.rent())
        self.run_check()
        self.assertEqual(self.open_kinds(), ['return_maintenance'])
        self.call(self.responsable, 'post', f'/api/garage/vehicle/{self.vehicle.pk}/status/',
                  {'status': 'available', 'override_reason': self.REASON})
        self.assertEqual(self.open_kinds(), [])

    def test_archived_vehicle_is_settled_by_the_daily_check(self):
        Notification.objects.create(recipient=self.garagiste, vehicle=self.vehicle, kind='counter_visit_due', message='CT', dedup_key='x')
        self.vehicle.archived = True
        self.vehicle.save()
        self.assertIn('notifications réglées (1)', self.run_check())
        self.assertEqual(self.open_kinds(), [])

    def test_a_failure_never_blocks_the_action(self):
        contract = self.rent()
        self.expired_ct()
        self.run_check()
        self.measure(self.today - 5 * DAY, 1)  # retour en maintenance : un e-mail part aussi
        with mock.patch('garage.notifications.technical_control_events', side_effect=ValueError), \
                mock.patch('notifications.services._send_email', side_effect=ValueError), \
                self.assertLogs('django.test', level='ERROR') as logs:
            self.end(contract)
        self.assertEqual(len(logs.records), 2)
        contract.refresh_from_db()
        self.assertEqual(contract.status, 'over')
