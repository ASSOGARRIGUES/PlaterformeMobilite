from django.conf import settings
from django.db import migrations

TITLE = "La liste des véhicules : vos colonnes et la recherche par plaque"

BODY = """
<p>Bonjour à toutes et à tous,</p>
<p>La page <strong>Véhicules</strong> change un peu.</p>
<h4>Chercher par la plaque</h4>
<p>Tapez la plaque comme elle vous vient, avec ou sans tirets ni espaces : « ab123 », « AB 123 » et « AB-123 » trouvent aussi bien AB-123-CD que AB123CD.</p>
<h4>Choisir ses colonnes</h4>
<p>Sur ordinateur, le bouton à côté du champ de recherche permet d'afficher ou de masquer les colonnes : Kilométrage, Action, « À faire »… Votre choix est gardé sur ce navigateur, pour vous seul. « Colonnes par défaut » remet le réglage de départ. Si vous ne touchez à rien, la page reste comme avant.</p>
<p>La colonne <strong>« À faire »</strong> dit en un mot si le véhicule a besoin du garage : « Empêche la MàD » en rouge, un travail en retard en orange, ou « Fiche ouverte ».</p>
<h4>Sur téléphone</h4>
<p>La liste s'affiche en lignes faciles à toucher : la plaque, le modèle et le statut.</p>
<h4>Si vous êtes rattaché à plusieurs Actions</h4>
<ul>
<li><strong>Garagistes</strong> : vous voyez et ouvrez les véhicules de toutes vos Actions, sans changer d'Action.</li>
<li><strong>Référents</strong> : le module Garage ne montre plus que les véhicules de votre Action courante, comme le reste de l'application. Changez d'Action en haut à droite pour voir les autres.</li>
</ul>
<p>Le mode d'emploi complet est dans le manuel, page « La liste des véhicules ».</p>
"""


def create_changelog(apps, schema_editor):
    # Nobody to inform on a new database (dev, tests)
    if apps.get_model(settings.AUTH_USER_MODEL).objects.exists():
        apps.get_model('inappcom', 'InAppBroadcast').objects.create(title=TITLE, body=BODY)


def delete_changelog(apps, schema_editor):
    apps.get_model('inappcom', 'InAppBroadcast').objects.filter(title=TITLE).delete()


class Migration(migrations.Migration):

    dependencies = [
        ('inappcom', '0002_changelog_1_11_0'),
    ]

    operations = [
        migrations.RunPython(create_changelog, delete_changelog),
    ]
