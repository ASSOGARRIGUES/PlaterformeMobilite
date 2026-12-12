# J'enregistre un contrôle technique

**Pour qui ?** Le garagiste, au retour du centre de contrôle, avec le procès-verbal (PV) en main. Un référent peut aussi le faire si on lui a donné ce droit (voir [Les permissions](permissions.md)).
**Combien de temps ?** 2 à 5 minutes, sur téléphone ou sur ordinateur.

## 1. Où je le trouve

Fiche du véhicule, onglet **CT** (sur ordinateur : **Contrôle technique**).

En haut, une **carte de statut** dit où en est le véhicule. En dessous, l'**historique** des contrôles, du plus récent au plus ancien. Une contre-visite est décalée sous le CT dont elle dépend.

![Onglet CT sur téléphone : carte rouge « Immobilisé — défaillances critiques (CT du 01/12/2026) » avec le bouton « Enregistrer la contre-visite », puis le bouton « Ajouter un CT » et l'historique avec un CT « R · Défavorable — défaillances critiques ».](img/ct-onglet-mobile.png)

- **Ajouter un CT** : un nouveau contrôle périodique.
- **Enregistrer la contre-visite** : le bouton n'apparaît que si une contre-visite est attendue. Le CT d'origine est déjà choisi.
- **Voir le CT** ouvre le détail ; **Modifier** apparaît si j'ai saisi ce CT (ou si je suis responsable).

## 2. Je remplis le formulaire

Le formulaire suit l'ordre du PV.

![Formulaire « Enregistrer une contre-visite » sur téléphone : section 1 « Scan du PV » avec les boutons « Prendre en photo » et « Importer un PDF », puis la section 2 « Contrôle ».](img/ct-formulaire-mobile.png)

1. **Scan du PV** (obligatoire) : **Prendre en photo** ouvre l'appareil photo ; **Importer un PDF** prend un PDF de **2 Mo au plus**. Une photo est compressée toute seule. Si le PDF est trop gros, je prends le PV en photo.
2. **Contrôle** : CT périodique ou contre-visite (avec son CT d'origine), la **date** du contrôle et le **kilométrage** relevé sur le PV.
3. **Résultat** : A, S ou R, comme sur le PV. La **date limite de validité** se remplit toute seule ; je la change si le PV indique autre chose.
4. **Défaillances** : pour chacune, la gravité, le libellé et, si je l'ai, le code du PV.
5. **Informations du PV** (facultatif) : immatriculation lue, centre, numéro de PV. Si l'immatriculation ne correspond pas au véhicule, un message orange me demande de vérifier que c'est le bon PV.

![Section « Résultat » : les trois choix A Favorable, S Défavorable — défaillances majeures, R Défavorable — défaillances critiques ; « Favorable » est coché et la date limite de validité vaut 30/11/2028.](img/ct-formulaire-resultat-mobile.png)

Puis **Enregistrer**. Je reviens sur l'onglet CT, avec le statut à jour.

*Le kilométrage du PV entre dans l'historique kilométrique du véhicule. S'il est plus bas que le dernier relevé connu à cette date, l'enregistrement est refusé. Pour corriger un kilométrage déjà enregistré, je passe par l'historique kilométrique (responsables).*

## 3. Les trois résultats

| Code | Résultat | Validité | Contre-visite |
|---|---|---|---|
| **A** | Favorable | 2 ans pour une voiture, 3 ans pour un scooter | aucune |
| **S** | Défavorable — défaillances majeures | 2 mois, le véhicule peut rouler | dans les 2 mois |
| **R** | Défavorable — défaillances critiques | le jour du contrôle seulement | dans les 2 mois |

La date limite est le **dernier jour valide** : un CT favorable du 14/05/2025 est valable jusqu'au 13/05/2027.

**Contre-visite favorable** : la nouvelle validité part de la **date du CT d'origine**, pas de la contre-visite. Exemple : CT défavorable le 05/06/2026, contre-visite favorable le 04/07/2026 → valable jusqu'au 04/06/2028.

**Contre-visite faite trop tard** : passé le délai de 2 mois, la loi impose un **nouveau contrôle complet**. L'application propose alors **Ajouter un CT**.

## 4. Ce que dit le statut

La ligne **Contrôle technique** des Informations du véhicule est visible par tous ceux qui voient le véhicule. Sur téléphone, un badge court s'ajoute dans l'en-tête quand le statut est orange ou rouge.

| Statut | Ce que je vois | Ce que je fais |
|---|---|---|
| Valide | « valide jusqu'au 30/11/2027 » | Rien. |
| Expire bientôt | orange : « expire le 14/12/2026 » (14 jours avant) | Je prends rendez-vous au centre. |
| Contre-visite en attente | orange : « contre-visite avant le 19/01/2027 » | Je fais réparer, puis contre-visite. |
| Immobilisé | rouge, avec la raison : CT expiré, défaillances critiques, ou contre-visite non faite | Le véhicule ne doit plus circuler. |
| Non requis | gris : « non requis » | Ce type de véhicule n'est pas soumis au CT (réglage de l'administration). |
| Non renseigné | gris : « non renseigné » | Aucun CT enregistré : j'ajoute le dernier. |

![Fiche véhicule sur ordinateur : ligne « Contrôle technique : immobilisé — CT expiré le 31/10/2026 » en rouge, carte rouge en tête de l'onglet, bouton « Ajouter un CT ».](img/ct-garagiste-ajouter.png)

*Pour l'instant le statut s'affiche seulement : il ne bloque pas encore la location du véhicule (prévu dans une prochaine version).*

## 5. Je consulte un CT

**Voir le CT** ouvre le détail : le résultat, la validité, le kilométrage, le lien vers le CT d'origine ou vers la contre-visite qui a suivi, les défaillances de la plus grave à la moins grave, puis le procès-verbal. **Ouvrir le PV** affiche le scan.

![Détail du « CT du 20/11/2026 » : résultat S, « Contre-visite avant le 19/01/2027 », lien « Contre-visite faite le 06/12/2026 : favorable », puis deux défaillances (majeure, mineure) avec leur code.](img/ct-detail-mobile.png)

*Le lien du PV est temporaire : il expire au bout de quelques heures. Pour le partager, je rouvre la page plutôt que de copier l'adresse.*

## 6. Je corrige un CT

**Modifier**, depuis la ligne de l'historique ou le détail. Je peux tout changer **sauf le kilométrage** : un lien envoie vers l'historique kilométrique. Je peux remplacer le scan, mais pas le retirer. Il n'y a pas de bouton de suppression : le scan conservé sert de preuve.

## Légende des captures

1. `ct-onglet-mobile.png` : onglet CT d'un véhicule immobilisé pour défaillances critiques.
2. `ct-formulaire-mobile.png` : début du formulaire de contre-visite.
3. `ct-formulaire-resultat-mobile.png` : résultat et date limite pré-remplie.
4. `ct-garagiste-ajouter.png` : fiche véhicule sur ordinateur, CT expiré.
5. `ct-detail-mobile.png` : détail d'un CT suivi d'une contre-visite.
