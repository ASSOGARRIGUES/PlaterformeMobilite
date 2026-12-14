"""Création des notifications et envoi de leurs e-mails. Cette app ne dépend d'aucune app métier du type garage : c'est
l'appelant qui décide des destinataires et des textes."""
from datetime import timedelta
from smtplib import SMTPDataError, SMTPRecipientsRefused
from time import monotonic

import sentry_sdk
from django.conf import settings
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from .models import Notification, NotificationConfig

EMAIL_RETRY_HOURS = 48
# Durée totale d'un envoi lancé par une action de l'utilisateur : EMAIL_TIMEOUT ne borne que chaque échange avec le serveur
SEND_BUDGET_SECONDS = 10


def notify(kind, recipients, message, dedup_key, *, email_subject, vehicle=None, contract=None, author=None, series='',
           email_note=None, critical=False) -> list:
    """Seul point de création : une notification par destinataire, au plus une par événement (`dedup_key`), et les e-mails
    programmés après le commit. Renvoie les notifications créées.

    `author` : la personne qui vient de faire l'action, qui n'est pas prévenue. `series` : clé commune à une notification
    et à ses rappels. `email_note(destinataire)` : phrase ajoutée à son e-mail, ou ''. `critical` : danger ou
    interdiction légale, à mettre en avant."""
    email_status = 'pending' if NotificationConfig.get().emails_enabled else 'disabled'
    created = []
    for recipient in recipients:
        if recipient == author:
            continue
        notification, is_new = Notification.objects.get_or_create(
            recipient=recipient, dedup_key=dedup_key,
            defaults={'vehicle': vehicle, 'contract': contract, 'kind': kind, 'message': message, 'series': series,
                      'email_subject': email_subject, 'email_note': email_note(recipient) if email_note else '',
                      'email_status': email_status, 'critical': critical},
        )
        if is_new:
            created.append(notification)
    if created and email_status == 'pending':
        pks = [notification.pk for notification in created]
        _send_after_commit(pks)
    return created


def _send_after_commit(pks):
    # robust : un échec d'envoi ne doit jamais faire échouer l'action déjà enregistrée. Une fonction, pas un partial :
    # en cas d'erreur, Django lit __qualname__
    transaction.on_commit(lambda: send_emails(pks, budget=SEND_BUDGET_SECONDS), robust=True)


def _send_email(notification):
    """Envoie un e-mail. Renvoie le retour de User.send_mail : True, ou l'erreur (jamais levée)."""
    vehicle, contract, recipient = notification.vehicle, notification.contract, notification.recipient
    base_url = settings.BASE_URL.rstrip('/')
    # ?action : la page change d'Action avant de s'ouvrir (les API véhicule et contrat filtrent sur l'Action active)
    # Adresses et numéros en texte : le gabarit insérerait un séparateur de milliers (USE_THOUSAND_SEPARATOR)
    context = {
        'user': recipient,
        'message': notification.message,
        'critical': notification.critical,
        'vehicle_label': f'{vehicle.imat} ({vehicle.brand} {vehicle.modele})' if vehicle else '',
        'contract_number': str(contract.pk) if contract else '',
        'vehicle_url': f'{base_url}/vehicle/{vehicle.pk}?action={vehicle.action_id}' if vehicle else '',
        'contract_url': f'{base_url}/contract/{contract.pk}?action={contract.action_id}'
                        if contract and recipient.has_perm('api.view_contract') else '',
        'note': notification.email_note,
    }
    urgent = 'URGENT - ' if notification.critical else ''
    return recipient.send_mail(f'Mobilité - {urgent}{notification.email_subject}', 'notification_email.html', context)


def send_emails(notification_ids, budget=None) -> int:
    """Envoie les e-mails encore à envoyer parmi `notification_ids` et renvoie leur nombre. S'arrête au premier échec du
    serveur SMTP (chaque essai peut durer EMAIL_TIMEOUT), ou après `budget` secondes : la commande quotidienne reprendra
    le reste (`get_emails_to_retry`). Un message refusé (adresse, contenu) n'arrête pas les autres."""
    sent, start = 0, monotonic()
    for pk in notification_ids:
        if budget is not None and monotonic() - start > budget:
            break
        with transaction.atomic():
            # Relu et verrouillé juste avant l'envoi : annulation ou coupure dans l'admin, envoi concurrent
            notification = Notification.objects.select_for_update(of=('self',), skip_locked=True) \
                .select_related('recipient', 'vehicle', 'contract').filter(pk=pk, email_status='pending').first()
            if notification is None:
                continue
            if not NotificationConfig.get().emails_enabled:
                notification.email_status = 'disabled'
                notification.save(update_fields=['email_status'])
                continue
            result = _send_email(notification)
            if result is True:
                notification.email_status = 'sent'
                notification.emailed_at = timezone.now()
                notification.save(update_fields=['email_status', 'emailed_at'])
                sent += 1
                continue
        if isinstance(result, Exception):
            sentry_sdk.capture_exception(result)
        else:
            sentry_sdk.capture_message(f'Notification {pk} : {result}', level='error')
        if isinstance(result, Exception) and not isinstance(result, (SMTPRecipientsRefused, SMTPDataError)):
            break
    return sent


def get_emails_to_retry() -> list:
    """E-mails en échec des 48 dernières heures (les `disabled` et les `cancelled` ne repartent jamais)."""
    since = timezone.now() - timedelta(hours=EMAIL_RETRY_HOURS)
    return list(Notification.objects.filter(email_status='pending', created_at__gte=since).order_by('created_at', 'id')
                .values_list('pk', flat=True))


def resolve_notifications(notifications) -> int:
    """Le problème n'existe plus : les notifications du queryset quittent la liste de leurs destinataires, et leurs e-mails
    en attente ne partiront pas. Appelé par l'app qui les a créées. Ne touche pas à `read_at` : réglée sans avoir été lue
    reste visible dans l'admin. Renvoie leur nombre."""
    pks = list(notifications.filter(resolved_at__isnull=True).values_list('pk', flat=True))
    Notification.objects.filter(pk__in=pks, email_status='pending').update(email_status='resolved')
    return Notification.objects.filter(pk__in=pks).update(resolved_at=timezone.now())


def confirm_notifications(notifications, message):
    """Le problème existe : texte remis à jour, et celles qui étaient réglées reviennent comme nouvelles, non lues. Leur
    e-mail part s'il n'était jamais parti, ou si le texte a changé depuis (autre échéance)."""
    settled = notifications.filter(resolved_at__isnull=False)
    pks = list(settled.filter(Q(email_status='resolved') | Q(email_status='sent') & ~Q(message=message))
               .values_list('pk', flat=True))
    Notification.objects.filter(pk__in=pks).update(email_status='pending')
    settled.update(resolved_at=None, read_at=None, created_at=timezone.now())
    notifications.exclude(message=message).update(message=message)
    if pks:
        _send_after_commit(pks)


def cancel_notifications(notifications):
    """Admin : annule les e-mails en attente. Si la notification fait partie d'une série, toute la série est annulée, pour
    tous les destinataires : l'app appelante ne crée plus de rappel (`is_series_cancelled`)."""
    Notification.objects.filter(pk__in=[n.pk for n in notifications], email_status='pending').update(email_status='cancelled')
    series = {n.series for n in notifications if n.series}
    Notification.objects.filter(series__in=series).update(email_status='cancelled')


def is_series_cancelled(series) -> bool:
    return Notification.objects.filter(series=series, email_status='cancelled').exists()
