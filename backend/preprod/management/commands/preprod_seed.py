from django.core.management import BaseCommand, CommandError, call_command

from api.models import Vehicle
from preprod.guards import assert_preprod
from preprod.seed import TEST_PASSWORD, seed_all


class Command(BaseCommand):
    help = "Crée le jeu de données fictif de la préprod (flotte, bénéficiaires, contrats, paiements, historique garage, comptes de test)"

    def handle(self, *args, **options):
        assert_preprod()
        if Vehicle.objects.exists():
            raise CommandError("Des véhicules existent déjà : utiliser preprod_reset pour repartir de zéro.")
        counts = seed_all()
        # Comme la nuit en production : notifications (et e-mails), véhicules bloqués non loués mis en maintenance
        call_command('garage_daily_check', stdout=self.stdout)
        self.stdout.write(self.style.SUCCESS(
            f"Jeu de données créé : {counts['vehicles']} véhicules, {counts['beneficiaries']} bénéficiaires, "
            f"{counts['contracts']} contrats, {counts['users']} comptes de test (mot de passe : {TEST_PASSWORD})."
        ))
