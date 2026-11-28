from django.db import migrations

OLD_GROUP = 'referent'
NEW_GROUP = 'Référents'

# Les groupes s'additionnent : un responsable a aussi le groupe de base, qui porte désormais seul les droits de base.
BASE_GROUP_OF = {
    'Responsable garagiste': 'Garagiste',
    'Responsable référents': 'Référents',
}


def merge_referent_group(apps, schema_editor):
    """
    1. L'ancien groupe « referent » (application historique) est fusionné dans « Référents » (module Garage) : ses
       membres y passent, puis il est supprimé. Les permissions métier (contrats, bénéficiaires…) sont posées sur
       « Référents » par `garage.apps._setup_garage_groups` au post_migrate.
    2. Chaque membre d'un groupe « Responsable … » reçoit aussi le groupe de base, qui ne sera plus recopié dans le
       groupe responsable (même post_migrate) : personne ne perd de droit.
    """
    Group = apps.get_model('auth', 'Group')
    old = Group.objects.filter(name=OLD_GROUP).first()
    if old is not None:
        new, _ = Group.objects.get_or_create(name=NEW_GROUP)
        for user in old.user_set.all():
            user.groups.add(new)
        old.delete()

    for responsible_name, base_name in BASE_GROUP_OF.items():
        responsible = Group.objects.filter(name=responsible_name).first()
        if responsible is None:
            continue
        base, _ = Group.objects.get_or_create(name=base_name)
        for user in responsible.user_set.all():
            user.groups.add(base)


class Migration(migrations.Migration):

    dependencies = [
        ('garage', '0023_dismiss_signalement_permission'),
        ('auth', '0012_alter_user_first_name_max_length'),
        ('core', '0005_user_inspection_wear_input'),
    ]

    operations = [
        # Pas de retour arrière : l'ancien groupe et ses membres ne sont pas reconstruits.
        migrations.RunPython(merge_referent_group, migrations.RunPython.noop),
    ]
