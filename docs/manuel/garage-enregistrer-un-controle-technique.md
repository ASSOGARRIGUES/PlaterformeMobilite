# J'enregistre un contrôle technique

**Pour qui ?** Le garagiste, au retour du centre de contrôle, avec le procès-verbal (PV) en main. Un référent peut aussi le faire si on lui a donné ce droit (voir [Les permissions](permissions.md)).
**Combien de temps ?** Moins d'une minute avec la lecture automatique du PV, 2 à 5 minutes à la main, sur téléphone ou sur ordinateur.

## 1. Où je le trouve

Fiche du véhicule, onglet **CT** (sur ordinateur : **Contrôle technique**).

En haut, une **carte de statut** dit où en est le véhicule. En dessous, l'**historique** des contrôles, du plus récent au plus ancien. Une contre-visite est décalée sous le CT dont elle dépend.

![Onglet CT sur téléphone : carte rouge « Immobilisé — défaillances critiques (CT du 01/12/2026) » avec le bouton « Enregistrer la contre-visite », puis le bouton « Ajouter un CT » et l'historique avec un CT « R · Défavorable — défaillances critiques ».](img/ct-onglet-mobile.png)

- **Ajouter un CT** : un nouveau contrôle périodique.
- **Enregistrer la contre-visite** : le bouton n'apparaît que si une contre-visite est attendue. Le CT d'origine est déjà choisi.
- Toucher une ligne de l'historique ouvre le détail du CT. Sur un grand écran, les boutons **Voir le CT** et **Modifier** s'affichent aussi sur la ligne ; **Modifier** apparaît si j'ai saisi ce CT (ou si je suis responsable). Sur un écran plus petit, **Modifier** est dans le détail.

## 2. Je remplis le formulaire

Le formulaire suit l'ordre du PV.

![Formulaire « Enregistrer une contre-visite » sur téléphone : section 1 « Scan du PV » avec les boutons « Prendre en photo » et « Importer un PDF », puis la section 2 « Contrôle ».](img/ct-formulaire-mobile.png)

1. **Scan du PV** (obligatoire) : **Prendre en photo** ouvre l'appareil photo ; **Importer un PDF** prend un PDF de **2 Mo au plus**. Une photo est compressée toute seule. Si le PDF est trop gros, je prends le PV en photo.
2. **Contrôle** : CT périodique ou contre-visite (avec son CT d'origine), la **date** du contrôle et le **kilométrage** relevé sur le PV.
3. **Résultat** : A, S ou R, comme sur le PV. La **date limite de validité** se remplit toute seule ; je la change si le PV indique autre chose.
4. **Défaillances** : une ligne par défaillance (gravité, libellé, code). Je touche une ligne pour la modifier ou la supprimer ; **Ajouter une défaillance** ouvre une nouvelle ligne.
5. **Informations du PV** : l'**immatriculation lue** est **obligatoire** et doit être **celle du véhicule** : sinon, l'enregistrement est impossible (c'est sans doute le PV d'un autre véhicule). Centre et numéro de PV sont facultatifs.

Si le bouton d'enregistrement est grisé, le message à côté dit **ce qui manque**. Le même CT ne peut pas être enregistré deux fois (même date, ou même numéro de PV).

![Section « Résultat » : les trois choix A Favorable, S Défavorable — défaillances majeures, R Défavorable — défaillances critiques ; « Favorable » est coché et la date limite de validité vaut 30/11/2028.](img/ct-formulaire-resultat-mobile.png)

Puis **Enregistrer le CT**. S'il a des défaillances majeures ou critiques, l'étape **Suivi d'entretien** suit (voir plus bas) ; sinon je reviens sur l'onglet CT, avec le statut à jour.

## 2 bis. Le formulaire se remplit tout seul

Dès que j'ajoute le scan, l'application **lit le PV** et remplit le formulaire : genre de contrôle, date, résultat, validité, kilométrage, immatriculation, centre, numéro de PV et défaillances. **La lecture se fait sur mon téléphone ou mon ordinateur : le PV n'est envoyé nulle part** avant que j'enregistre.

- **PDF** : lu en quelques secondes, presque toujours sans erreur.
- **Photo** : 10 à 30 secondes selon le téléphone. Pour une bonne lecture : **PV à plat, bien éclairé, cadré sur la page**, sans pli ni reflet. Une photo floue, sombre ou d'un PV plié donne moins de champs : je complète à la main.

![Lecture en cours : bandeau du scan collé en haut, « Lecture du PV en cours… » avec la progression et le bouton « Saisir à la main » ; les champs dessous sont grisés.](img/ct-lecture-en-cours-mobile.png)

Pendant la lecture, la progression reste visible (sur téléphone, dans le bandeau du scan collé en haut ; sur ordinateur, sur l'aperçu du PV) et **les champs sont verrouillés**. **Saisir à la main** arrête la lecture et rend la main.

À la fin, le bandeau dit combien de champs ont été remplis, et combien sont **à vérifier**.

![PV lu : bandeau du scan « PV lu · 7 champs remplis, 4 à vérifier », alerte orange sur l'immatriculation, bouton « Vérifier 4 champs ».](img/ct-pv-lu-mobile.png)

- Un champ **à vérifier** a un fond orange et, dessous, « Lu sur le PV, à vérifier » avec le bouton **Confirmer** : je le compare au PV, puis je le corrige ou je confirme. **Tant qu'il en reste, je ne peux pas enregistrer** : le bouton devient **Vérifier N champs** et m'emmène au suivant (comme **Suivant** dans le compteur en haut du formulaire).
- Un champ **vide** n'a pas pu être lu : je le remplis.
- Si l'**immatriculation lue** n'est pas celle du véhicule, l'alerte orange s'affiche **en haut** du formulaire et **l'enregistrement est impossible** : c'est sans doute le PV d'un autre véhicule. Si c'est une erreur de lecture, je corrige l'immatriculation.
- **Date de validité** : pour un résultat A, la date lue sur le PV est gardée si elle diffère du calcul (« Lue sur le PV ») ; **Utiliser la date calculée** la remplace. Une validité à **moins de 6 mois** de la date du contrôle est impossible pour un CT favorable (le plus souvent une erreur de lecture) : la date calculée est retenue, et une date saisie à la main dans ce cas bloque l'enregistrement. Pour S et R, la date est toujours le délai légal ; si le PV indique autre chose, un message me demande de vérifier la date et le résultat.

![Champ « Kilométrage relevé » sur fond orange, avec dessous « Lu sur le PV, à vérifier » et le bouton « Confirmer ».](img/ct-a-verifier-mobile.png)

**Si la lecture échoue** (photo illisible, document qui n'est pas un PV), un message l'indique : je garde le scan et je remplis le formulaire à la main, comme d'habitude. Un contrôle **volontaire**, un PV de **poids lourd** ou un PV d'**avant mai 2018** est signalé : je vérifie que c'est le bon document.

*Quand je modifie un CT et que je remplace son scan, une fenêtre me propose de **lire le nouveau PV** : les champs sont remplacés par les valeurs lues (à vérifier), sauf ce que j'ai déjà changé sur la page, le genre, le CT d'origine et les défaillances déjà enregistrées. « Non, garder les valeurs » ne lit rien.*

## 2 ter. Je crée les signalements (étape « Suivi d'entretien »)

Si le CT a une défaillance **majeure** ou **critique** qui n'a pas encore de signalement, l'écran **Suivi d'entretien** s'ouvre **après l'enregistrement du CT** (aussi après une modification) (le CT est déjà enregistré). Chaque tâche que je choisis deviendra un **signalement « à prévoir »** dans l'onglet **Entretien**, comme ceux des fiches de contrôle. **Créer N signalements** les crée ; **Passer** ne crée rien.

![Écran « Suivi d'entretien » : « CT enregistré », puis une carte par défaillance majeure ou critique, cochée, avec le choix des tâches du catalogue.](img/ct-signalements-mobile.png)

- Les défaillances majeures et critiques sont **cochées d'office** ; je décoche celles déjà réparées.
- **Tâches du catalogue** : je choisis la ou les tâches qui réparent la défaillance (par exemple « Disques et plaquettes » et « Étriers »). Chaque tâche devient **son propre signalement**, et l'**intervention qui réalise la tâche clôt ce signalement** toute seule.
- **Ajouter un signalement libre (hors catalogue)** : seulement si aucune tâche du catalogue ne convient. Je saisis le **nom de la tâche** (prérempli avec le libellé de la défaillance). Un signalement libre reste ouvert jusqu'à ce qu'un responsable l'**écarte**.
- Une défaillance cochée **sans tâche ni signalement libre** bloque l'étape : soit je choisis, soit je la décoche.
- **Contre-visite** : une défaillance déjà signalée sur le CT d'origine, dont le signalement est encore ouvert, est **décochée d'office**, avec la note « Déjà signalée sur le CT du … ». Pas de doublon ; je peux la recocher si besoin.

Dans l'onglet **Entretien**, le signalement indique son origine : **CT du 24/04 →** (le lien ouvre le CT si j'ai le droit de voir les CT).

![Onglet Entretien, section « À prévoir » : signalement « Biellettes » issu du CT, avec la défaillance et son code, et le lien « CT du 24/04 ».](img/ct-signalement-entretien-mobile.png)

*Plus tard, **Gérer les signalements** (détail du CT, section Défaillances) rouvre cet écran : j'ajoute des tâches à une défaillance ou je **retire un signalement** (croix à côté de son nom) : il disparaît de l'onglet Entretien. Si je supprime la défaillance elle-même, ses signalements disparaissent avec elle. Seule exception : un signalement déjà **écarté** par un responsable est gardé, comme trace de l'écartement. Sur le détail du CT, chaque signalement de la défaillance a son badge **Signalement · nom de la tâche**.*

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

*Le statut bloque déjà la location : un véhicule dont le CT bloque (expiré, défaillances critiques, contre-visite non faite) ne peut pas être loué, et un CT qui expire avant la fin prévue du contrat empêche aussi de créer ce contrat. L'écran qui explique le blocage, et qui permet à un responsable de l'outrepasser quand c'est possible, arrive dans une prochaine version.*

## 5. Je consulte un CT

**Voir le CT** ouvre le détail : le résultat, la validité, le kilométrage, le lien vers le CT d'origine ou vers la contre-visite qui a suivi, les défaillances de la plus grave à la moins grave, puis le procès-verbal. Toucher la **vignette du PV** l'affiche en grand (on peut zoomer, et un PDF s'affiche page par page).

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
6. `ct-lecture-en-cours-mobile.png` : lecture d'une photo de PV en cours (à refaire).
7. `ct-pv-lu-mobile.png` : PV lu, champs à vérifier, immatriculation différente (à refaire).
8. `ct-a-verifier-mobile.png` : champ à vérifier (à refaire).
9. `ct-signalements-mobile.png` : écran « Suivi d'entretien » (à refaire).
10. `ct-signalement-entretien-mobile.png` : signalement issu d'un CT dans l'onglet Entretien.

*Captures faites avec un PV de démonstration anonymisé (plaque et centre fictifs).*
