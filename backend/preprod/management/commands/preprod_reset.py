from django.contrib.auth import get_user_model
from django.core.management import BaseCommand, CommandError, call_command
from django.db import transaction

from api.models import Beneficiary, Parking, Vehicle
from garage.models import AuditLog, GaragePhoto, TechnicalControl
from preprod.guards import assert_preprod
from preprod.management.commands.preprod_seed import Command as SeedCommand


class Command(BaseCommand):
    help = "Efface les données métier de la préprod puis relance le seed"

    def add_arguments(self, parser):
        parser.add_argument('--yes', action='store_true', help="Ne pas demander de confirmation")
        parser.add_argument('--keep-users', action='store_true', help="Conserver les comptes (superutilisateurs toujours conservés)")

    def handle(self, *args, **options):
        assert_preprod()
        if not options['yes'] and input("Effacer toutes les données de la préprod ? [oui/N] ").strip().lower() != 'oui':
            raise CommandError("Annulé.")
        with transaction.atomic():
            # Les fichiers d'abord : la suppression en cascade ne les retire pas du disque
            for control in TechnicalControl.objects.exclude(scan=''):
                control.scan.delete(save=False)
            for photo in GaragePhoto.objects.all():
                photo.image.delete(save=False)
            # Clés génériques : pas de cascade depuis le véhicule
            GaragePhoto.objects.all().delete()
            # Une contre-visite protège son CT d'origine : elles partent d'abord
            TechnicalControl.objects.filter(original__isnull=False).delete()
            AuditLog.objects.all().delete()
            # Les véhicules emportent contrats, paiements, relevés km, fiches d'intervention et de contrôle
            Vehicle.objects.all().delete()
            Beneficiary.objects.all().delete()
            Parking.objects.all().delete()
            if not options['keep_users']:
                get_user_model().objects.filter(is_superuser=False).delete()
        call_command(SeedCommand(), stdout=self.stdout)
