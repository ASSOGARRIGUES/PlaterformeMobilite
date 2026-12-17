"""Événements du garage qui donnent une notification (story 4.5) : qui est prévenu, quand, et avec quel texte. La création
et l'envoi sont dans l'app notifications."""
from datetime import timedelta

from django.contrib.auth import get_user_model
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from api.models import Vehicle
from notifications.models import Notification
from notifications.services import confirm_notifications, is_series_cancelled, notify, resolve_notifications
from .alerts import _d, get_blocking_conditions, get_config, get_ct_rule, load_alert_data, technical_control_summary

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

# Genres liés au temps : leur état se recalcule chaque jour (technical_control_events).
CT_KINDS = ('ct_expiring', 'ct_immobilized', 'ct_reminder', *COUNTER_VISIT_KINDS)

COUNTER_VISIT_NOTICE_DAYS = 14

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


# ── Événements liés à une action ─────────────────────────────────────────────

def _notify(kind, vehicle, contract, message, dedup_key, without=(), **options) -> list:
    recipients = [user for user in get_recipients(kind, vehicle, contract) if user not in without]
    return notify(
        kind, recipients, message, dedup_key, vehicle=vehicle, contract=contract,
        email_subject=EMAIL_SUBJECTS[kind].format(imat=vehicle.imat), **options,
    )


def _labels(conditions):
    return ' '.join(condition['label'] for condition in conditions)


def _blocking_message(sheet_label, vehicle, conditions):
    return f"{sheet_label}. {_labels(conditions)} {vehicle.imat} est loué : il passera en maintenance à son retour."


def _is_ct_immobilized(conditions) -> bool:
    return any(condition['code'] == 'ct_immobilized' for condition in conditions)


def notify_blocking_condition(vehicle, sheet, sheet_kind, conditions, author):
    """Fiche validée sur un véhicule loué qui a une condition bloquante. Regroupe toutes les conditions actives (D2)."""
    contract = get_active_contract(vehicle)
    name = {'inspection': 'Contrôle', 'intervention': 'Intervention'}[sheet_kind]
    return _notify(
        'blocking_condition', vehicle, contract,
        _blocking_message(f"{name} du {_d(sheet.start_date)}", vehicle, conditions),
        f"blocking:{contract.pk if contract else 'none'}:{sheet_kind}-{sheet.pk}", author=author,
        critical=_is_ct_immobilized(conditions),
    )


def notify_return_maintenance(contract, author):
    """Véhicule passé en maintenance au retour. Le contrat est déjà clos : il est passé, pas recherché. La clé porte l'heure
    de clôture : une clôture annulée puis refaite (story 8.3) prévient de nouveau."""
    vehicle = contract.vehicle
    return _notify(
        'return_maintenance', vehicle, contract,
        f"{vehicle.imat} est passé en maintenance au retour du contrat n° {contract.pk}. "
        f"{_labels(get_blocking_conditions(vehicle))}",
        f'return_maintenance:{contract.pk}:{contract.ended_at.isoformat()}', author=author,
    )


# ── Événements liés au temps (commande garage_daily_check) ───────────────────

def _immobilized_message(vehicle, summary):
    cause = {
        'expired': f"CT expiré le {_d(summary['expiry_date'])}",
        'critical_defects': f"CT défavorable pour défaillances critiques le {_d(summary['date'])}",
        'counter_visit_overdue': f"Contre-visite non faite avant le {_d(summary['counter_visit_deadline'])}",
    }[summary['immobilized_reason']]
    return f"{cause} : {vehicle.imat} est loué et doit revenir au garage. Il ne peut plus circuler."


def _notify_immobilized(vehicle, contract, message, series, today, config):
    """CT immobilisant, puis ses rappels : même série, arrêtée si elle est annulée dans l'admin. Toujours critique : le
    véhicule est loué alors qu'il n'a plus le droit de circuler."""
    interval = config.ct_reminder_interval_days

    def note(recipient):  # maquette C1 : seulement pour ceux qui recevront les rappels
        if interval == 0 or recipient not in get_recipients('ct_reminder', vehicle, contract):
            return ''
        rhythm = 'chaque jour' if interval == 1 else f'tous les {interval} jours'
        return f"Vous recevrez un rappel {rhythm} tant que le véhicule n'est pas rentré."

    if is_series_cancelled(series):
        return []
    sent = Notification.objects.filter(series=series)
    last = sent.filter(kind='ct_reminder').order_by('-created_at').first() or sent.order_by('created_at').first()
    # Chaque jour : un destinataire arrivé depuis (nouveau référent, nouveau garagiste) reçoit aussi l'alerte
    created = _notify('ct_immobilized', vehicle, contract, message, series, series=series, email_note=note, critical=True)
    if last is None or interval == 0 or (today - timezone.localdate(last.created_at)).days < interval:
        return created
    return created + _notify('ct_reminder', vehicle, contract, f"Rappel. {message}",
                             f"{series.replace('ct_immobilized', 'ct_reminder')}:{today.isoformat()}",
                             without=[notification.recipient for notification in created],
                             series=series, email_note=note, critical=True)


def technical_control_events(vehicle, contract, data, today, config) -> list:
    """Événements de CT vrais aujourd'hui : (genre, clé, message). Sert à créer les notifications et à savoir lesquelles
    sont réglées. `data` : load_alert_data. Compare des intervalles : un passage manqué est rattrapé."""
    if vehicle.archived:
        return []
    summary = technical_control_summary(
        data['controls_by_vehicle'][vehicle.pk], get_ct_rule(vehicle.type, data['ct_rules']), today, config,
    )
    if summary is None or summary['status'] == 'not_required':
        return []
    events = []
    if vehicle.status == 'rented':
        ref = f"{summary['id']}:{contract.pk if contract else 'none'}"
        if summary['status'] == 'expiring_soon':
            events.append((
                'ct_expiring', f'ct_expiring:{ref}',
                f"CT de {vehicle.imat} valable jusqu'au {_d(summary['expiry_date'])}. "
                "Le véhicule est loué : prévoir son passage au contrôle.",
            ))
        elif summary['status'] == 'immobilized':
            events.append(('ct_immobilized', f'ct_immobilized:{ref}', _immobilized_message(vehicle, summary)))

    # Contre-visite : véhicule loué ou non, y compris un R déjà immobilisé
    deadline = summary['counter_visit_deadline']
    if deadline is not None:
        if today > deadline:
            events.append((
                'counter_visit_deadline', f"counter_visit_deadline:{summary['id']}",
                f"Contre-visite de {vehicle.imat} non faite avant le {_d(deadline)} : "
                "un nouveau contrôle technique complet est nécessaire.",
            ))
        elif deadline - today <= timedelta(days=COUNTER_VISIT_NOTICE_DAYS):
            defects = {'major_defects': 'majeures', 'critical_defects': 'critiques'}[summary['result']]
            events.append((
                'counter_visit_due', f"counter_visit_due:{summary['id']}",
                f"Contre-visite de {vehicle.imat} à faire avant le {_d(deadline)} "
                f"(CT du {_d(summary['original_date'] or summary['date'])}, défaillances {defects}).",
            ))
    return events


def notify_technical_control(vehicle, data, today) -> list:
    """Notifications de CT du jour."""
    config, contract = get_config(), get_active_contract(vehicle)
    created = []
    for kind, key, message in technical_control_events(vehicle, contract, data, today, config):
        if kind == 'ct_immobilized':
            created += _notify_immobilized(vehicle, contract, message, key, today, config)
        else:
            created += _notify(kind, vehicle, contract, message, key)
    return created


# ── Notifications réglées ────────────────────────────────────────────────────

def refresh_vehicle_notifications(vehicle_pk) -> int:
    """Règle les notifications du véhicule dont le problème n'existe plus, et renvoie leur nombre. Une notification de CT
    redevenue vraie (saisie d'un CT corrigée) est rouverte : sa clé l'empêcherait d'être créée de nouveau. Celles qui
    restent ouvertes suivent l'état actuel : date corrigée, CT redevenu valable."""
    notifications = Notification.objects.filter(vehicle=vehicle_pk)
    if not notifications.exists():
        return 0
    vehicle, today = Vehicle.objects.get(pk=vehicle_pk), timezone.localdate()
    opened = notifications.filter(resolved_at__isnull=True)

    events = technical_control_events(vehicle, get_active_contract(vehicle), load_alert_data([vehicle]), today, get_config())
    keys = [key for _, key, _ in events]
    # Un rappel porte la clé de son alerte dans `series`
    still_true = notifications.filter(kind__in=CT_KINDS).filter(Q(dedup_key__in=keys) | Q(series__in=keys))
    for _, key, message in events:
        confirm_notifications(notifications.filter(dedup_key=key), message)
        notifications.filter(kind='ct_reminder', series=key).update(message=f"Rappel. {message}", resolved_at=None)
    settled = Q(kind__in=CT_KINDS) & ~Q(pk__in=list(still_true.values_list('pk', flat=True)))

    if vehicle.status != 'maintenance' or vehicle.archived:
        settled |= Q(kind='return_maintenance')
    # Un renouvellement n'est pas un retour : c'est le statut du véhicule qui compte, pas le contrat de la notification
    blocking = opened.filter(kind='blocking_condition')
    if blocking.exists():
        conditions = get_blocking_conditions(vehicle, today) if vehicle.status == 'rented' else []
        if not conditions:
            settled |= Q(kind='blocking_condition')
        elif not _is_ct_immobilized(conditions):  # le CT est réglé, pas le reste : plus d'interdiction de circuler
            for notification in blocking.filter(critical=True):
                notification.critical = False
                notification.message = _blocking_message(notification.message.split('. ')[0], vehicle, conditions)
                notification.save(update_fields=['critical', 'message'])
    return resolve_notifications(opened.filter(settled))


def reopen_after_cancel_end(vehicle_pk, ended_at) -> int:
    """Story 8.3 : la clôture annulée, le véhicule est de nouveau loué. Les alertes « problème à régler » que la clôture
    avait réglées reviennent, non lues et sans nouvel e-mail ; schedule_refresh les règle de nouveau si le problème a
    disparu entre-temps. Renvoie leur nombre."""
    return Notification.objects.filter(
        vehicle=vehicle_pk, kind='blocking_condition', resolved_at__gte=ended_at,
    ).update(resolved_at=None, read_at=None)


def schedule_refresh(vehicle_pk):
    """À appeler après une action qui peut régler un problème. Après le commit et sans jamais faire échouer l'action ; le
    passage quotidien rattrape ce qui aurait été manqué."""
    transaction.on_commit(lambda: refresh_vehicle_notifications(vehicle_pk), robust=True)
