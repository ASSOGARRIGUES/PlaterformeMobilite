# Pourquoi un véhicule est bloqué

**Pour qui ?** Les **garagistes** et les **référents** ; la dernière partie concerne les **responsables** (Responsable garagiste, Responsable référents).
**À quoi ça sert ?** Comprendre pourquoi l'application refuse de remettre un véhicule en disponible ou de le louer, savoir quoi faire, et ce qui se passe au retour d'un contrat.

## 1. Ce qui bloque un véhicule

Un véhicule est **bloqué** tant qu'une de ces conditions est active :

- contrôle technique expiré, défaillances critiques ou contre-visite non faite (**immobilisation légale**) ;
- contre-visite à faire ;
- usure **en dessous du seuil critique** mesurée sur une pièce ;
- tâche d'entretien critique en retard ;
- trop de kilomètres parcourus depuis la dernière intervention ;
- pour un contrat : contrôle technique qui expire **avant la fin du contrat** prévue, ou bientôt ; véhicule en maintenance.

Le blocage disparaît de lui-même dès que la cause est réglée (intervention validée, nouveau CT enregistré…).

## 2. Ce qui est refusé

Tant qu'un véhicule est bloqué, l'application refuse :

- de le **remettre en disponible** (bouton **Remettre en disponible**) ;
- de **créer un contrat** avec ce véhicule ;
- de **reporter la date de fin** d'un contrat en cours ;
- de **renouveler** un contrat.

Au lieu d'enregistrer, une fenêtre s'ouvre, par exemple « Remise en disponible impossible » ou « Report de la date de fin impossible ». Elle liste **chaque raison** (en rouge) et, sous chacune, **ce qu'il faut faire** (flèche). J'appuie sur **Fermer** : ce que j'avais saisi dans le formulaire est conservé.

![Fenêtre « Remise en disponible impossible » sur la fiche d'une Renault Clio : deux encadrés rouges, contre-visite à faire et plaquettes de frein à 1/10, chacun avec l'action à mener, puis un seul bouton, « Fermer ».](img/blocage-garagiste.png)
*Ce que voit un garagiste : chaque raison, et ce qu'il faut faire.*

En bas de la fenêtre, une phrase dit si le blocage peut être outrepassé :

- « Seul un responsable garagiste ou un responsable référents peut outrepasser ce blocage. » : je règle la cause, ou je demande à un responsable ;
- « Ce blocage ne peut pas être outrepassé, même par un responsable. » : il faut régler la cause. Pour un **renouvellement**, la fenêtre invite à **clôturer le contrat** pour récupérer le véhicule.

### Pour un contrat, le blocage est annoncé pendant la saisie

Je n'ai pas à remplir tout le formulaire pour découvrir un blocage. L'application vérifie le véhicule quand j'appuie sur **Étape suivante** :

| Moment | Ce qui est vérifié |
|---|---|
| Fin de l'étape 1 : **Cibles** (création) ou **Clôture** (renouvellement) | Le véhicule, avec le kilométrage saisi (initial pour une création, final pour un renouvellement) |
| Fin de l'étape 2 : **Objet du contrat** | La même chose, plus la **date de fin** : c'est ici que peut apparaître « CT valable jusqu'au…, avant la fin du contrat » |
| **Enregistrer** | Une dernière vérification, au cas où la situation aurait changé entre-temps |

Si le véhicule est bloqué, la fenêtre s'ouvre et je **reste à l'étape** : je peux choisir un autre véhicule, corriger le kilométrage ou raccourcir le contrat.

![Formulaire « Créer un contrat » à l'étape 1 : la fenêtre « Création du contrat impossible » liste six problèmes sur AA125VV, dont « Vidange (tâche critique) : dépassée de 25 000 km. » et 40 000 km sans intervention, chacun avec l'action à faire.](img/blocage-contrat-etape1.png)
*Un référent apprend le blocage dès l'étape 1.*

Si le message « Vérification du véhicule impossible » s'affiche (connexion coupée par exemple), ma saisie est gardée : j'appuie de nouveau sur **Étape suivante**.

Le **report de la date de fin** d'un contrat en cours n'a pas d'étapes : il est vérifié à l'enregistrement.

## 3. Le bouton de statut

Les garagistes et les référents changent le statut d'un véhicule avec le bouton **Placer en maintenance** / **Remettre en disponible**, sur la fiche du véhicule et dans la revue des véhicules au parking. Un garagiste peut le faire pour les véhicules de **toutes ses Actions**. Un référent, pour ceux de l'**Action active** (choisie dans le sélecteur d'Action). Le bouton n'agit pas sur un véhicule **loué** : son statut change au retour du contrat.

## 4. Au retour d'un contrat

Quand je **clôture** un contrat, la fenêtre de clôture vérifie le véhicule avec le **kilométrage de retour** que je saisis. Si une condition est active, elle annonce :

> **À la clôture, ce véhicule passera en maintenance**

avec la liste des raisons. Si le contrat avait été créé (ou renouvelé) malgré ce blocage, elle rappelle **la raison donnée, son auteur et la date**.

Il n'y a **rien à choisir** : à la clôture, le véhicule passe en maintenance. Pour le remettre en disponible ensuite, je passe par le bouton de statut (section 3), une fois la cause réglée.

L'annonce apparaît **dès que j'ai saisi le kilométrage** et le suit : si je le corrige, elle peut apparaître ou disparaître.

![Fenêtre « Clôturer le contrat » : le véhicule et le bénéficiaire en haut, puis le kilométrage au retour et, dessous, un encadré gris « À la clôture, ce véhicule passera en maintenance » avec la raison « Disques de frein : usure 1/10 », puis le bilan prévu et réel, les montants et les boutons « Ne pas clôturer » et « Clôturer le contrat ».](img/blocage-cloture.png)
*L'annonce apparaît sous le kilométrage de retour.*

### Je me suis trompé de contrat ou de kilométrage

Pendant **15 minutes**, je peux **Annuler la clôture** : depuis la notification qui suit la clôture, le menu de la liste des contrats ou la fiche du contrat. Il faut le droit de supprimer un contrat (voir [les permissions](permissions.md)).

![Fenêtre « Annuler la clôture » : un tableau compare maintenant et après annulation. Le contrat passe de « Clôturé » à « En cours », le véhicule de « Maintenance » à « A disposition », le compteur de 10 300 à 10 000 km.](img/cloture-annuler.png)
*La fenêtre montre ce qui va changer avant que je confirme.*

- Le contrat reprend et le véhicule est de nouveau loué, même s'il était passé en maintenance.
- Le relevé de la clôture disparaît de l'historique kilométrique, et le véhicule retrouve son kilométrage d'avant. Un relevé plus récent est gardé.
- Si le relevé de la clôture a été **corrigé** dans l'historique, l'annulation est refusée : elle effacerait la correction.
- Si le **statut du véhicule a changé** depuis la clôture (mis en maintenance à la main, par exemple), l'annulation est refusée : elle effacerait ce changement.
- Un contrat clôturé ne se **supprime** pas : j'annule d'abord la clôture, puis je supprime le contrat.

Un **renouvellement** n'est pas un retour : le véhicule reste loué et aucune annonce n'apparaît.

## 5. À la validation d'une fiche

Quand je valide une fiche de contrôle ou d'intervention qui laisse le véhicule bloqué, l'application me prévient **avant d'enregistrer** : fenêtre « Passage en maintenance » (ou « Maintenance au retour du véhicule » s'il est loué), avec les raisons. **Modifier la saisie** me ramène à la fiche, intacte ; **Confirmer et valider** valide la fiche, et le véhicule passe en maintenance s'il n'est pas loué ; si les raisons ont changé entre-temps, la fenêtre se rouvre avec la liste à jour. Pour un véhicule loué, le référent et les garagistes sont [prévenus](notifications.md). Détails dans [Je saisis un contrôle](garage-saisir-un-controle.md).

Toutes les conditions actives comptent, même celles qui existaient déjà avant la fiche. Un véhicule **remis en disponible malgré un blocage** (section 6) dont le problème n'est pas réglé repasse donc en maintenance à la **fiche validée suivante**, après cet avertissement : il faut outrepasser de nouveau.

Pas d'avertissement si rien ne bloque, ou si le véhicule est déjà en maintenance.

## 6. Pour les responsables : outrepasser un blocage

**Pour qui ?** Responsable garagiste et Responsable référents (permission `garage.override_maintenance_block`, voir [les permissions](permissions.md)).

Quand toutes les raisons peuvent être outrepassées, la fenêtre affiche « En tant que responsable, vous pouvez outrepasser ce blocage en donnant une raison. » et un bouton rouge : **Forcer la disponibilité**, **Créer le contrat malgré tout**, **Reporter malgré tout** ou **Renouveler malgré tout**. Pendant la saisie d'un contrat, il s'appelle **Continuer malgré tout** : il mène à l'étape suivante.

1. J'appuie sur le bouton rouge.
2. J'écris la **raison** (obligatoire). Elle est enregistrée avec mon nom et la date.
3. J'appuie de nouveau sur le bouton rouge : l'action est refaite avec ma raison (pour un contrat en cours de saisie, je passe à l'étape suivante).

**Retour** revient à la liste des raisons. Si l'enregistrement échoue pour une autre raison, le message s'affiche dans la fenêtre et ma raison reste saisie.

**Pour un contrat**, je donne la raison **dès que le blocage est annoncé**, puis je passe à l'étape suivante. Elle est gardée et enregistrée avec le contrat à la fin : la fenêtre ne se rouvre pas pour les mêmes raisons. Elle se rouvre seulement si une raison **que je n'ai pas encore vue** apparaît : je donne alors une nouvelle raison, qui remplace la première. Si je change de véhicule, ma raison est oubliée.

L'outrepassement ne vaut **que pour cette action** : rien ne reste couvert ensuite. Au retour du contrat, le véhicule passe en maintenance si la cause n'est pas réglée, et la fenêtre de clôture rappelle ma raison.

**Ne s'outrepassent jamais**, même par un responsable : l'immobilisation légale (CT expiré, défaillances critiques, contre-visite non faite) et un CT qui expire avant la fin du contrat. Le bouton rouge n'est alors pas affiché.

![Fenêtre « Outrepasser le blocage » : le champ « Raison » contient « Pièce commandée, trajets courts uniquement », puis les boutons « Retour » et « Forcer la disponibilité ».](img/blocage-raison.png)
*La raison est obligatoire ; elle est enregistrée avec le nom du responsable et la date.*

![La même fenêtre « Création du contrat impossible » pour un responsable : le bouton rouge « Continuer malgré tout » apparaît à côté de « Fermer ».](img/blocage-contrat-continuer.png)
*Pendant la saisie d'un contrat, un responsable peut continuer malgré tout.*
