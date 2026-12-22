from django.conf import settings
from django.core.management import CommandError


def assert_preprod():
    """Refuse de tourner hors préprod : ces commandes suppriment ou réécrivent des données."""
    if not settings.PREPROD:
        raise CommandError("Commande réservée à la préprod (PREPROD=True).")
    if settings.DB_TYPE == 'postgres' and not settings.DB_NAME.endswith('_preprod'):
        raise CommandError(
            f"Base « {settings.DB_NAME} » refusée : en préprod son nom doit se terminer par « _preprod »."
        )
    if settings.DB_TYPE == 'sqlite' and not str(settings.DB_NAME).endswith('db_preprod.sqlite3'):
        raise CommandError(f"Base « {settings.DB_NAME} » refusée : en local, la préprod utilise db_preprod.sqlite3.")
