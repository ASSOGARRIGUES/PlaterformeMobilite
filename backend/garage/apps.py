from django.apps import AppConfig


class GarageAppConfig(AppConfig):
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'garage'

    def ready(self):
        from django.db.models.signals import post_migrate
        post_migrate.connect(_setup_garage_groups, sender=self)
        import garage.signals  # noqa — connecte les receivers


def _setup_garage_groups(sender, **kwargs):
    from django.contrib.auth.management import create_permissions
    from django.contrib.auth.models import Group, Permission
    from django.apps import apps as django_apps

    # Garantit que les permissions garage sont créées avant de les assigner,
    # même sur un premier déploiement où create_permissions n'a pas encore tourné.
    for app_label in ('garage', 'api', 'bugtracker', 'inappcom'):
        create_permissions(django_apps.get_app_config(app_label), verbosity=0)

    # Les groupes s'additionnent : un responsable a AUSSI le groupe de base (« Garagiste » ou « Référents »). Les groupes
    # « Responsable … » ne portent que les droits en plus, pour ne rien maintenir en double.
    GROUPS_PERMISSIONS = {
        'Garagiste': [
            'view_dashboard', 'view_vehicle', 'manage_intervention', 'manage_inspection',
            # Story 5.3 : toutes ses Actions, sans changer d'Action (les référents restent sur l'Action courante)
            'view_all_actions',
            'add_technicalcontrol', 'view_technicalcontrol', 'change_vehicle_status',
            # Entrée « Interventions » du menu (story 5.2 : /garage n'y mène plus)
            'view_interventionsheet',
        ],
        'Responsable garagiste': [
            'correct_mileage', 'override_maintenance_block', 'edit_validated_inspection', 'dismiss_signalement',
            'change_technicalcontrol',
        ],
        'Référents': [
            'view_dashboard', 'view_vehicle', 'view_technicalcontrol',
        ],
        'Responsable référents': [
            'correct_mileage', 'override_maintenance_block',
        ],
    }

    # Permissions de l'application historique (contrats, bénéficiaires…) reprises de l'ancien groupe « referent » de
    # la prod, fusionné dans « Référents » (migration 0024). Ajoutées sans retirer celles posées à la main.
    REFERENT_APP_PERMISSIONS = [
        f'api.{verb}_{model}'
        for model in ('beneficiary', 'contract', 'parking', 'payment', 'vehicle')
        for verb in ('add', 'change', 'delete', 'view')
    ] + [
        'bugtracker.add_bug', 'bugtracker.change_bug', 'bugtracker.delete_bug', 'bugtracker.view_bug',
        'inappcom.change_inappbroadcast', 'inappcom.view_inappbroadcast',
    ]
    APP_PERMISSIONS = {
        # Story 5.3 : entrée « Véhicules » du menu, modification et archivage des véhicules ; les seuls droits api.*
        # des garagistes
        'Garagiste': ['api.view_vehicle', 'api.change_vehicle'],
        'Référents': REFERENT_APP_PERMISSIONS,
    }

    garage_perms = {
        p.codename: p
        for p in Permission.objects.filter(content_type__app_label='garage')
    }
    app_perms = {
        f'{p.content_type.app_label}.{p.codename}': p
        for p in Permission.objects.filter(content_type__app_label__in=('api', 'bugtracker', 'inappcom'))
        .select_related('content_type')
    }

    for group_name, codenames in GROUPS_PERMISSIONS.items():
        group, _ = Group.objects.get_or_create(name=group_name)
        perms_to_set = [garage_perms[c] for c in codenames if c in garage_perms]
        # set() scoped aux permissions garage uniquement — préserve les perms tierces du groupe
        non_garage = set(group.permissions.exclude(content_type__app_label='garage'))
        non_garage |= {app_perms[c] for c in APP_PERMISSIONS.get(group_name, []) if c in app_perms}
        group.permissions.set(list(non_garage) + perms_to_set)
