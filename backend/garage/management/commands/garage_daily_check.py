"""Vérification quotidienne du garage (story 4.5) : notifications liées au temps, mise en maintenance des véhicules
non loués qui ont une condition bloquante, puis notifications dont le problème est réglé. Lancée chaque jour par cron (CRONJOBS).
Purge aussi les clés d'envoi de la saisie hors ligne (story 6.1) de plus de 90 jours."""
from datetime import timedelta
import sentry_sdk
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from api.models import Vehicle
from garage.alerts import (
    OVERRIDE_CONTEXT_SET_AVAILABLE, apply_automatic_maintenance, compute_blocking_conditions, get_config, load_alert_data,
)
from garage.models import IdempotentRequest, MaintenanceOverride
from garage.notifications import notify_technical_control, refresh_vehicle_notifications
from notifications.models import Notification
from notifications.services import get_emails_to_retry, send_emails


# Une requête rejouée après ce délai serait traitée comme nouvelle : bien au-delà des 7 jours du jeton de renouvellement
IDEMPOTENCY_KEEP_DAYS = 90


def _is_overridden(vehicle, conditions) -> bool:
    """Toutes les conditions actives sont couvertes par la dernière remise en disponible forcée : la décision du
    responsable n'est pas défaite chaque matin. Une nouvelle condition a une nouvelle clé, donc n'est pas couverte."""
    last = MaintenanceOverride.objects.filter(vehicle=vehicle, context=OVERRIDE_CONTEXT_SET_AVAILABLE) \
        .order_by('-created_at', '-id').first()
    return last is not None and {condition['key'] for condition in conditions} <= set(last.condition_keys)


class Command(BaseCommand):
    help = "Notifications du garage liées au temps et mise en maintenance des véhicules bloqués"

    def add_arguments(self, parser):
        parser.add_argument('--dry-run', action='store_true', help="Affiche ce qui serait fait, sans rien écrire ni envoyer")

    def handle(self, *args, dry_run=False, **options):
        if dry_run:
            self.stdout.write("Simulation : rien n'est écrit ni envoyé.")
        stale = IdempotentRequest.objects.filter(created_at__lt=timezone.now() - timedelta(days=IDEMPOTENCY_KEEP_DAYS))
        if dry_run:
            self.stdout.write(f"Clés d'envoi à purger : {stale.count()}")
        else:
            stale.delete()
        retry = get_emails_to_retry()  # lus avant les nouvelles notifications : celles-ci partent à leur création

        today, errors = timezone.localdate(), 0
        # Un véhicule archivé n'est relu que pour régler ses notifications encore ouvertes
        to_settle = Notification.objects.filter(resolved_at__isnull=True, vehicle__archived=True).values('vehicle')
        for pk in Vehicle.objects.filter(Q(archived=False) | Q(pk__in=to_settle)).order_by('pk').values_list('pk', flat=True):
            try:
                with transaction.atomic():
                    lines = self.check_vehicle(pk, today)
                    if dry_run:
                        transaction.set_rollback(True)  # annule aussi les envois prévus après le commit
                for line in lines:
                    self.stdout.write(line)
            except Exception as error:  # une erreur sur un véhicule n'arrête pas les autres
                errors += 1
                sentry_sdk.capture_exception(error)
                self.stderr.write(f"Véhicule {pk} : {error!r}")
        # Après les véhicules : l'e-mail d'un problème réglé entre-temps ne part plus
        if retry:
            self.stdout.write(f"E-mails à renvoyer : {len(retry)}" if dry_run
                              else f"E-mails renvoyés : {send_emails(retry)} sur {len(retry)}")
        if errors:
            raise CommandError(f"{errors} véhicule(s) en erreur.")

    def check_vehicle(self, pk, today) -> list:
        vehicle = Vehicle.objects.select_for_update().get(pk=pk)
        data = load_alert_data([vehicle])
        lines = [f"{vehicle.imat} : {notification.kind} → {notification.recipient.get_full_name()}"
                 for notification in notify_technical_control(vehicle, data, today)]
        if vehicle.status == 'available' and not vehicle.archived:
            conditions = compute_blocking_conditions(data, vehicle, today, get_config())
            if conditions and not _is_overridden(vehicle, conditions) and apply_automatic_maintenance(vehicle):
                lines.append(f"{vehicle.imat} : passage en maintenance ({', '.join(c['code'] for c in conditions)})")
        settled = refresh_vehicle_notifications(pk)
        if settled:
            lines.append(f"{vehicle.imat} : notifications réglées ({settled})")
        return lines
