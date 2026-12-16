from django.conf import settings
from django.db import migrations

TITLE = "Clôture des contrats : un bilan et 15 minutes pour annuler"

BODY = """
<p>Bonjour à toutes et à tous,</p>
<p>Des contrats clôturés ou supprimés par erreur laissaient parfois un véhicule noté « Disponible » alors qu'il était prêté. Cette mise à jour évite ces erreurs et permet de les rattraper.</p>
<h4>Quand vous clôturez un contrat</h4>
<ul>
<li>La fenêtre rappelle le véhicule, le bénéficiaire et les dates. Prenez le temps de les vérifier.</li>
<li>Un <strong>bilan</strong> compare ce qui était prévu et le réel : jours après la fin prévue, kilomètres parcourus et kilomètres de trop. À vous de voir si le prix doit être ajusté.</li>
<li>Si le kilométrage semble trop élevé (plus de 250 km par jour) ou si le contrat vient d'être créé, une alerte vous demande de vérifier puis de cocher une case.</li>
</ul>
<h4>Vous avez clôturé le mauvais contrat ?</h4>
<p>Vous avez <strong>15 minutes</strong> pour cliquer sur <strong>« Annuler la clôture »</strong>, depuis la fiche du contrat ou le menu de la liste des contrats. Le contrat repasse « En cours » et les paiements sont conservés. Ce bouton n'apparaît que si vous avez le droit de supprimer un contrat.</p>
<p>Passé ce délai, ou si l'annulation est refusée, utilisez « Signaler un bug » en indiquant le numéro du contrat.</p>
<h4>Problèmes corrigés</h4>
<ul>
<li>Supprimer un contrat déjà clôturé rendait le véhicule « Disponible », même s'il avait été reloué entre-temps.</li>
<li>Un même contrat pouvait être clôturé deux fois.</li>
<li>Il fallait changer le numéro de flotte d'un véhicule pour pouvoir modifier sa fiche. Si vous avez dû le faire, pensez à remettre le bon numéro.</li>
<li>La fiche d'un contrat dépassait de l'écran sur téléphone.</li>
</ul>
<h4>À savoir</h4>
<p>Le statut d'un véhicule « A disposition » ne peut plus être changé à la main. Pour le passer en maintenance, clôturez d'abord son contrat.</p>
<p>Merci pour vos signalements, ils ont permis de trouver ces problèmes.</p>
"""


def create_changelog(apps, schema_editor):
    # Nobody to inform on a new database (dev, tests)
    if apps.get_model(settings.AUTH_USER_MODEL).objects.exists():
        apps.get_model('inappcom', 'InAppBroadcast').objects.create(title=TITLE, body=BODY)


def delete_changelog(apps, schema_editor):
    apps.get_model('inappcom', 'InAppBroadcast').objects.filter(title=TITLE).delete()


class Migration(migrations.Migration):

    dependencies = [
        ('inappcom', '0001_initial'),
    ]

    operations = [
        migrations.RunPython(create_changelog, delete_changelog),
    ]
