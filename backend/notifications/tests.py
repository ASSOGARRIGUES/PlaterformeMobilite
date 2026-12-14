"""API, admin et envoi des notifications. Les événements du garage sont testés dans garage/test_notifications.py."""
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Permission
from django.core import mail
from django.utils import timezone

from garage.test_notifications import NotificationBase
from .models import Notification
from .services import notify, resolve_notifications

User = get_user_model()


class NotifyTestCase(NotificationBase):

    def test_notification_without_vehicle(self):
        """Une autre app que le garage peut notifier, sans véhicule ni contrat."""
        with self.captureOnCommitCallbacks(execute=True):
            for _ in range(2):
                notify('ct_expiring', [self.referent, self.garagiste], 'Un message', 'autre:1', email_subject='Autre',
                       author=self.garagiste)
        self.assertEqual(Notification.objects.get().recipient, self.referent)
        [message] = mail.outbox
        self.assertEqual(message.subject, 'Mobilité - Autre')
        self.assertIn('Un message', message.body)
        self.assertNotIn('éhicule', message.body)
        self.client.force_authenticate(user=self.referent)
        self.assertIsNone(self.client.get('/api/notification/').data['results'][0]['vehicle'])


class NotificationAPITestCase(NotificationBase):
    URL = '/api/notification/'

    def make(self, recipient, vehicle=None, key='k', **extra):
        return Notification.objects.create(recipient=recipient, vehicle=vehicle or self.vehicle, kind='ct_expiring', message='CT',
                                           dedup_key=key, **extra)

    def test_list_is_mine_across_actions_newest_first(self):
        contract = self.rent()
        first = self.make(self.garagiste, contract=contract)
        second = self.make(self.garagiste, vehicle=self.vehicle_b, key='k2')  # autre Action que l'active
        self.make(self.referent)
        self.client.force_authenticate(user=self.garagiste)
        response = self.client.get(self.URL)
        self.assertEqual([n['id'] for n in response.data['results']], [second.pk, first.pk])
        self.assertEqual(response.data['results'][0]['vehicle'],
                         {'id': self.vehicle_b.pk, 'imat': 'BB-402-BB', 'action': {'id': self.action_b.pk, 'name': 'Action B'}})
        self.assertEqual(response.data['results'][1]['contract'], {'id': contract.pk, 'action': self.action_a.pk})

    def test_list_only_has_what_is_left_to_see_critical_first(self):
        critical = self.make(self.garagiste, key='c', critical=True)
        recent = self.make(self.garagiste, key='k2')
        self.make(self.garagiste, key='lue', read_at=timezone.now())
        settled = self.make(self.garagiste, key='réglée', resolved_at=timezone.now())
        self.client.force_authenticate(user=self.garagiste)
        response = self.client.get(self.URL, {'limit': 1})
        self.assertEqual((response.data['count'], response.data['results'][0]['id'], response.data['results'][0]['critical']),
                         (2, critical.pk, True))
        self.assertEqual(self.client.get(self.URL).data['results'][1]['id'], recent.pk)
        # Réglée depuis l'affichage de la liste : la marquer comme lue n'est pas une erreur
        self.assertEqual(self.client.post(f'{self.URL}{settled.pk}/read/').status_code, 204)

    def test_resolve_keeps_the_history_and_stops_pending_emails_only(self):
        pending, sent = self.make(self.garagiste), self.make(self.garagiste, key='k2', email_status='sent')
        read = self.make(self.garagiste, key='k3', read_at=timezone.now(), email_status='disabled')
        self.assertEqual(resolve_notifications(Notification.objects.all()), 3)
        self.assertEqual(resolve_notifications(Notification.objects.all()), 0)
        for notification, status in ((pending, 'resolved'), (sent, 'sent'), (read, 'disabled')):
            notification.refresh_from_db()
            self.assertEqual((notification.email_status, notification.resolved_at is not None), (status, True))
        self.assertIsNone(pending.read_at)  # réglée sans avoir été lue : reste mesurable

    def test_read_and_read_all(self):
        first, second = self.make(self.garagiste), self.make(self.garagiste, key='k2')
        other = self.make(self.referent)
        settled = self.make(self.garagiste, key='k3', resolved_at=timezone.now())
        self.client.force_authenticate(user=self.garagiste)
        self.assertEqual(self.client.post(f'{self.URL}{first.pk}/read/').status_code, 204)
        response = self.client.get(self.URL, {'limit': 1})
        self.assertEqual((response.data['count'], response.data['results'][0]['id']), (1, second.pk))
        self.assertEqual(self.client.post(f'{self.URL}read-all/').status_code, 204)
        self.assertEqual(self.client.get(self.URL).data['count'], 0)
        for untouched in (other, settled):
            untouched.refresh_from_db()
            self.assertIsNone(untouched.read_at)

    def test_someone_elses_notification_is_not_found(self):
        other = self.make(self.referent)
        self.client.force_authenticate(user=self.garagiste)
        self.assertEqual(self.client.post(f'{self.URL}{other.pk}/read/').status_code, 404)
        self.client.force_authenticate(user=None)
        self.assertEqual(self.client.get(self.URL).status_code, 401)

    def test_vehicle_with_notifications_can_be_archived(self):
        self.make(self.referent)
        self.client.force_authenticate(user=self.referent)
        with self.captureOnCommitCallbacks(execute=True):
            self.assertEqual(self.client.patch(f'/api/vehicle/{self.vehicle.pk}/archive/').status_code, 200)
        self.assertFalse(Notification.objects.filter(resolved_at__isnull=True).exists())


class NotificationAdminTestCase(NotificationBase):
    URL = '/admin/notifications/notification/'

    def post_cancel(self, user, notification):
        self.client.force_login(user)
        return self.client.post(self.URL, {'action': 'cancel_emails_and_reminders', '_selected_action': [notification.pk]})

    def test_read_only_with_a_cancel_action_for_superusers(self):
        notification = Notification.objects.create(recipient=self.referent, vehicle=self.vehicle, kind='ct_immobilized',
                                                   message='CT', dedup_key='ct_immobilized:1:2', series='s')
        staff = self.manager
        staff.is_staff = True
        staff.save()
        staff.user_permissions.add(Permission.objects.get(codename='view_notification'))
        self.post_cancel(staff, notification)
        notification.refresh_from_db()
        self.assertEqual(notification.email_status, 'pending')

        admin = User.objects.create_superuser(username='a@test.com', email='a@test.com', password='pass', phone='0')
        self.assertEqual(self.post_cancel(admin, notification).status_code, 302)
        notification.refresh_from_db()
        self.assertEqual(notification.email_status, 'cancelled')
        self.assertEqual(self.client.get(self.URL).status_code, 200)
        self.assertEqual(self.client.get(f'{self.URL}add/').status_code, 403)
        self.assertEqual(self.client.post(f'{self.URL}{notification.pk}/delete/', {'post': 'yes'}).status_code, 403)

    def test_a_notified_user_can_still_be_deleted(self):
        user = User.objects.create_user(username='x@test.com', email='x@test.com', password='pass', phone='0')
        Notification.objects.create(recipient=user, kind='ct_immobilized', message='CT', dedup_key='k')
        admin = User.objects.create_superuser(username='a@test.com', email='a@test.com', password='pass', phone='0')
        self.client.force_login(admin)
        self.assertEqual(self.client.post(f'/admin/core/user/{user.pk}/delete/', {'post': 'yes'}).status_code, 302)
        self.assertFalse(User.objects.filter(pk=user.pk).exists())
