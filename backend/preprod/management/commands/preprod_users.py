from django.contrib.auth import get_user_model
from django.core.management import BaseCommand, CommandError

from preprod.guards import assert_preprod


class Command(BaseCommand):
    help = "Liste les comptes de la préprod avec leurs groupes et leurs Actions"

    def add_arguments(self, parser):
        parser.add_argument('--set-password', nargs=2, metavar=('EMAIL', 'MOT_DE_PASSE'),
                            help="Change le mot de passe d'un compte")

    def handle(self, *args, **options):
        assert_preprod()
        User = get_user_model()
        if options['set_password']:
            email, password = options['set_password']
            try:
                user = User.objects.get(email=email)
            except User.DoesNotExist:
                raise CommandError(f"Aucun compte {email}.")
            user.set_password(password)
            user.save()
            self.stdout.write(self.style.SUCCESS(f"Mot de passe de {email} modifié."))
            return
        for user in User.objects.order_by('-is_superuser', 'email').prefetch_related('groups', 'actions'):
            roles = 'superutilisateur' if user.is_superuser else ', '.join(g.name for g in user.groups.all()) or '—'
            actions = ', '.join(a.name for a in user.actions.all()) or '—'
            self.stdout.write(f"{user.email:42} {roles:45} Actions : {actions}")
