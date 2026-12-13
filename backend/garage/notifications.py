"""Notifications du garage (story 4.5) : dans l'application et par e-mail. `notify` est le seul point de création."""
from datetime import timedelta
from functools import partial
from smtplib import SMTPRecipientsRefused

import sentry_sdk
from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from .alerts import _d, get_blocking_conditions, get_config, get_ct_rule, technical_control_summary
from .models import Notification

GARAGISTE_GROUP = 'Garagiste'
REFERENT_MANAGER_GROUP = 'Responsable référents'

# Destinataires par genre. Les groupes sont limités aux membres de l'Action du véhicule.
RECIPIENTS = {
    'ct_expiring': ('referent',),
    'ct_immobilized': ('referent', 'referent_managers', 'garagistes'),
    'ct_reminder': ('referent', 'referent_managers'),
    'counter_visit_due': ('garagistes', 'referent_managers'),
    'counter_visit_deadline': ('garagistes', 'referent_managers'),
    'blocking_condition': ('referent', 'garagistes'),
    'return_maintenance': ('referent', 'garagistes'),
}
# Genres liés à un contrat : sans contrat actif (D1), seuls les garagistes sont prévenus.
COUNTER_VISIT_KINDS = ('counter_visit_due', 'counter_visit_deadline')
IMMOBILIZED_KINDS = ('ct_immobilized', 'ct_reminder')

COUNTER_VISIT_NOTICE_DAYS = 14
EMAIL_RETRY_HOURS = 48

EMAIL_SUBJECTS = {
    'ct_expiring': "CT bientôt expiré : {imat}",
    'ct_immobilized': "CT non valable : {imat} doit revenir au garage",
    'ct_reminder': "Rappel, CT non valable : {imat} doit revenir au garage",
    'counter_visit_due': "Contre-visite à faire : {imat}",
    'counter_visit_deadline': "Contre-visite non faite : {imat}",
    'blocking_condition': "Problème à régler : {imat}",
    'return_maintenance': "Passage en maintenance : {imat}",
}


# ── Destinataires ────────────────────────────────────────────────────────────

def _group_members(group, vehicle):
    return get_user_model().objects.filter(is_active=True, groups__name=group, actions=vehicle.action_id)


def get_recipients(kind, vehicle, contract) -> list:
    """Destinataires d'un événement : comptes actifs, sans doublon."""
    roles = RECIPIENTS[kind]
    if contract is None and kind not in COUNTER_VISIT_KINDS:
        roles = ('garagistes',)
    users = {}
    if 'referent' in roles and contract.referent.is_active:
        users[contract.referent_id] = contract.referent
    if 'referent_managers' in roles:
        users.update({user.pk: user for user in _group_members(REFERENT_MANAGER_GROUP, vehicle)})
    if 'garagistes' in roles:
        users.update({user.pk: user for user in _group_members(GARAGISTE_GROUP, vehicle)})
    return list(users.values())


def get_active_contract(vehicle):
    """Contrat concerné par une notification (D1) : le dernier en cours ou en attente, non archivé."""
    return vehicle.contracts.filter(status__in=('pending', 'waiting'), archived=False).select_related('referent') \
        .order_by('-start_date', '-id').first()


# ── Création ─────────────────────────────────────────────────────────────────

def notify(kind, vehicle, contract, message, dedup_key, author=None) -> list:
    """Crée une notification par destinataire (au plus une par événement) et programme les e-mails après le commit.
    `author` : la personne qui vient de faire l'action, qui n'est pas prévenue. Renvoie les notifications créées."""
    email_status = 'pending' if get_config().notification_emails_enabled else 'disabled'
    created = []
    for recipient in get_recipients(kind, vehicle, contract):
        if recipient == author:
            continue
        notification, is_new = Notification.objects.get_or_create(
            recipient=recipient, dedup_key=dedup_key,
            defaults={'vehicle': vehicle, 'contract': contract, 'kind': kind, 'message': message,
                      'email_status': email_status},
        )
        if is_new:
            created.append(notification)
    if created and email_status == 'pending':
        # robust : un échec d'envoi ne doit jamais faire échouer l'action déjà enregistrée
        transaction.on_commit(partial(send_emails, [notification.pk for notification in created]), robust=True)
    return created


def _labels(conditions):
    return ' '.join(condition['label'] for condition in conditions)


def notify_blocking_condition(vehicle, sheet, sheet_kind, conditions, author):
    """Fiche validée sur un véhicule loué qui a une condition bloquante. Regroupe toutes les conditions actives (D2)."""
    contract = get_active_contract(vehicle)
    name = {'inspection': 'Contrôle', 'intervention': 'Intervention'}[sheet_kind]
    return notify(
        'blocking_condition', vehicle, contract,
        f"{name} du {_d(sheet.start_date)}. {_labels(conditions)} "
        f"{vehicle.imat} est loué : il passera en maintenance à son retour.",
        f"blocking:{contract.pk if contract else 'none'}:{sheet_kind}-{sheet.pk}", author,
    )


def notify_return_maintenance(contract, author):
    """Véhicule passé en maintenance au retour. Le contrat est déjà clos : il est passé, pas recherché."""
    vehicle = contract.vehicle
    return notify(
        'return_maintenance', vehicle, contract,
        f"{vehicle.imat} est passé en maintenance au retour du contrat n° {contract.pk}. "
        f"{_labels(get_blocking_conditions(vehicle))}",
        f'return_maintenance:{contract.pk}', author,
    )


# ── Événements liés au temps (commande garage_daily_check) ───────────────────

def _immobilized_message(vehicle, summary):
    cause = {
        'expired': f"CT expiré le {_d(summary['expiry_date'])}",
        'critical_defects': f"CT défavorable pour défaillances critiques le {_d(summary['date'])}",
        'counter_visit_overdue': f"Contre-visite non faite avant le {_d(summary['counter_visit_deadline'])}",
    }[summary['immobilized_reason']]
    return f"{cause} : {vehicle.imat} est loué et doit revenir au garage. Il ne peut plus circuler."


def _immobilized_filter(ref):
    """Notifications d'un CT immobilisant et leurs rappels ; `ref` : « <ct>:<contrat> »."""
    return Q(dedup_key=f'ct_immobilized:{ref}') | Q(dedup_key__startswith=f'ct_reminder:{ref}:')


def _notify_immobilized(vehicle, contract, ref, summary, today, config):
    message = _immobilized_message(vehicle, summary)
    previous = Notification.objects.filter(_immobilized_filter(ref))
    last = previous.order_by('-created_at').first()
    if last is None:
        return notify('ct_immobilized', vehicle, contract, message, f'ct_immobilized:{ref}')
    interval = config.ct_reminder_interval_days
    if (interval == 0 or (today - timezone.localdate(last.created_at)).days < interval
            or previous.filter(email_status='cancelled').exists()):
        return []
    return notify('ct_reminder', vehicle, contract, f"Rappel. {message}", f'ct_reminder:{ref}:{today.isoformat()}')


def notify_technical_control(vehicle, data, today) -> list:
    """Notifications de CT du jour. `data` : load_alert_data. Compare des intervalles : un passage manqué est rattrapé."""
    config = get_config()
    summary = technical_control_summary(
        data['controls_by_vehicle'][vehicle.pk], get_ct_rule(vehicle.type, data['ct_rules']), today, config,
    )
    if summary is None or summary['status'] == 'not_required':
        return []
    created = []
    contract = get_active_contract(vehicle)
    if vehicle.status == 'rented':
        ref = f"{summary['id']}:{contract.pk if contract else 'none'}"
        if summary['status'] == 'expiring_soon':
            created += notify(
                'ct_expiring', vehicle, contract,
                f"CT de {vehicle.imat} valable jusqu'au {_d(summary['expiry_date'])}. "
                "Le véhicule est loué : prévoir son passage au contrôle.",
                f'ct_expiring:{ref}',
            )
        elif summary['status'] == 'immobilized':
            created += _notify_immobilized(vehicle, contract, ref, summary, today, config)

    # Contre-visite : véhicule loué ou non, y compris un R déjà immobilisé
    deadline = summary['counter_visit_deadline']
    if deadline is not None:
        if today > deadline:
            created += notify(
                'counter_visit_deadline', vehicle, contract,
                f"Contre-visite de {vehicle.imat} non faite avant le {_d(deadline)} : "
                "un nouveau contrôle technique complet est nécessaire.",
                f"counter_visit_deadline:{summary['id']}",
            )
        elif deadline - today <= timedelta(days=COUNTER_VISIT_NOTICE_DAYS):
            defects = {'major_defects': 'majeures', 'critical_defects': 'critiques'}[summary['result']]
            created += notify(
                'counter_visit_due', vehicle, contract,
                f"Contre-visite de {vehicle.imat} à faire avant le {_d(deadline)} "
                f"(CT du {_d(summary['original_date'] or summary['date'])}, défaillances {defects}).",
                f"counter_visit_due:{summary['id']}",
            )
    return created


# ── E-mails ──────────────────────────────────────────────────────────────────

def _reminder_notice(notification):
    """Phrase sur les rappels (maquette C1), pour les seuls destinataires qui les recevront."""
    if notification.kind not in IMMOBILIZED_KINDS:
        return ''
    interval = get_config().ct_reminder_interval_days
    recipients = get_recipients('ct_reminder', notification.vehicle, notification.contract)
    if interval == 0 or notification.recipient not in recipients:
        return ''
    rhythm = 'chaque jour' if interval == 1 else f'tous les {interval} jours'
    return f"Vous recevrez un rappel {rhythm} tant que le véhicule n'est pas rentré."


def _send_email(notification):
    """Envoie un e-mail. Renvoie le retour de User.send_mail : True, ou l'erreur (jamais levée)."""
    vehicle, contract, recipient = notification.vehicle, notification.contract, notification.recipient
    base_url = settings.BASE_URL.rstrip('/')
    # ?action : la page change d'Action avant de s'ouvrir (les API véhicule et contrat filtrent sur l'Action active)
    # Adresses et numéros en texte : le gabarit insérerait un séparateur de milliers (USE_THOUSAND_SEPARATOR)
    context = {
        'user': recipient,
        'message': notification.message,
        'vehicle_label': f'{vehicle.imat} ({vehicle.brand} {vehicle.modele})',
        'contract_number': str(contract.pk) if contract else '',
        'vehicle_url': f'{base_url}/vehicle/{vehicle.pk}?action={vehicle.action_id}',
        'contract_url': f'{base_url}/contract/{contract.pk}?action={contract.action_id}'
                        if contract and recipient.has_perm('api.view_contract') else '',
        'reminder_notice': _reminder_notice(notification),
    }
    subject = EMAIL_SUBJECTS[notification.kind].format(imat=vehicle.imat)
    return recipient.send_mail(f'Mobilité - {subject}', 'garage_notification_email.html', context)


def send_emails(notification_ids) -> int:
    """Envoie les e-mails encore à envoyer parmi `notification_ids` et renvoie leur nombre. S'arrête au premier échec du
    serveur SMTP (chaque essai peut durer EMAIL_TIMEOUT) : la commande quotidienne reprendra le reste. Une adresse
    refusée n'arrête pas les autres."""
    sent = 0
    for pk in notification_ids:
        with transaction.atomic():
            # Relu et verrouillé juste avant l'envoi : annulation ou coupure dans l'admin, envoi concurrent de la commande
            notification = Notification.objects.select_for_update(of=('self',), skip_locked=True) \
                .select_related('recipient', 'vehicle', 'contract__referent').filter(pk=pk, email_status='pending').first()
            if notification is None:
                continue
            if not get_config().notification_emails_enabled:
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
            sentry_sdk.capture_message(f'Notification garage {pk} : {result}', level='error')
        if not isinstance(result, SMTPRecipientsRefused):
            break
    return sent


def get_emails_to_retry() -> list:
    """E-mails en échec des 48 dernières heures (les `disabled` et les `cancelled` ne repartent jamais)."""
    since = timezone.now() - timedelta(hours=EMAIL_RETRY_HOURS)
    return list(Notification.objects.filter(email_status='pending', created_at__gte=since).order_by('created_at', 'id')
                .values_list('pk', flat=True))


def cancel_notifications(notifications):
    """Admin : annule les e-mails en attente. Pour un CT immobilisant, arrête aussi les rappels de ce CT et de ce contrat,
    pour tous les destinataires (une notification `cancelled` suffit à les arrêter)."""
    refs = set()
    for notification in notifications:
        if notification.kind in IMMOBILIZED_KINDS:
            refs.add(':'.join(notification.dedup_key.split(':')[1:3]))
    Notification.objects.filter(pk__in=[n.pk for n in notifications], email_status='pending').update(email_status='cancelled')
    for ref in refs:
        Notification.objects.filter(_immobilized_filter(ref)).update(email_status='cancelled')
