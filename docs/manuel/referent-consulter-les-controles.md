# Je consulte les contrôles d'un véhicule

**Pour qui ?** Le référent (et le garagiste), sur téléphone ou sur ordinateur.
**À quoi ça sert ?** Savoir dans quel état était un véhicule à une date donnée, et en parler avec le bénéficiaire : « Les disques de frein étaient notés critiques le 3 octobre. »

> Captures faites sur les données de développement ; à regénérer avec le jeu de données de démo (action D2 de la rétro de l'epic 2).

## 1. Où trouver les contrôles

**Depuis la fiche du véhicule.** J'ouvre le véhicule, puis l'onglet **Contrôles** (deuxième onglet, juste après **Entretien**).

**Depuis la fiche du contrat.** J'ouvre le contrat, puis l'onglet **Contrôles** (le dernier). Je ne vois que les contrôles faits **pendant** le contrat : de la remise du véhicule à sa restitution (ou jusqu'à aujourd'hui si le contrat est en cours). Une phrase au-dessus de la liste rappelle la période.

*L'onglet **Contrôles** n'apparaît que si j'ai accès au module Garage.*

![Fiche d'un contrat, onglet Contrôles : la phrase « Contrôles du véhicule Citroën C3 AA-003-BB pendant le contrat, du 01/07/2026 au 30/08/2026 », puis le tableau des six contrôles de la période.](img/contrat-onglet-controles.png)

*Depuis le contrat : seuls les contrôles de la période du contrat, rappelée au-dessus de la liste.*

## 2. Lire la liste

Une ligne par contrôle, le plus récent en haut :

- **la date et le kilométrage** ;
- **les constats les plus graves, nommés** : « Disques de frein critique · Niveau lave-glace » en rouge, ou « Disques de frein à surveiller · 1 dégât » ; **RAS** quand il n'y a rien ; **Aucun défaut relevé** quand il n'y a que des opérations à prévoir ;
- **l'auteur**, puis les compteurs : « 1 à surveiller · 2 dégâts · 3 à prévoir ».

L'icône de gauche donne le tri d'un coup d'œil : triangle rouge (un défaut grave), œil orange (à surveiller), coche verte (rien à signaler). Elle n'est jamais seule : le texte dit toujours la même chose.

Sur téléphone, la liste affiche 10 contrôles puis **Voir plus**. Sur ordinateur, c'est un tableau paginé.

| Sur téléphone | Sur ordinateur |
|---|---|
| ![Onglet Contrôles d'un véhicule sur téléphone : une carte par contrôle, avec date, kilométrage, constats en rouge pour un défaut grave, « RAS » en vert, constats à surveiller en orange.](img/controles-liste-mobile.png) | ![Tableau des contrôles d'un véhicule sur ordinateur : colonnes Date, Kilométrage, Auteur, Constats ; en bas « 1 - 10 sur 13 » et les pages 1 et 2.](img/controles-tableau-desktop.png) |

## 3. Ouvrir un contrôle

J'appuie sur la ligne. La page s'ouvre avec, **tout en haut, « À retenir »** : une ligne par constat (rouges d'abord, puis orange, puis les opérations à prévoir). **Un appui sur une ligne descend directement à la section concernée.**

Dessous, les sections dans l'ordre de la saisie : kilométrage, niveaux, usure, éclairage, dégâts, essai routier, à prévoir. Les photos s'agrandissent d'un appui.

![Détail d'un contrôle sur téléphone : dans la barre, « Contrôle du 28/09/2026 » et le véhicule ; dessous, l'auteur et le moment de la validation, puis le bloc « À retenir » (deux usures critiques et le niveau d'huile en rouge, les pneus et un dégât en orange, une opération à prévoir), puis la section Kilométrage.](img/controle-detail-mobile.png)

La flèche en haut à gauche me ramène à la liste (ou au contrat).

## 4. Pourquoi je ne vois pas « Modifier » ?

Seul un garagiste peut corriger un contrôle, et seulement :

- **pendant 3 jours** après la validation de la fiche ; ce délai se règle dans la configuration du garage ;
- **ensuite**, uniquement le **responsable garagiste**.

Passé le délai, un garagiste voit « Modification réservée aux responsables après 3 jours » (voir [les permissions](permissions.md#5-exemple--modifier-un-contrôle-validé)). Un référent ne voit rien : il consulte, il ne modifie pas. Depuis la fiche d'un contrat, on ne modifie jamais.

*Les modifications sont tracées (qui, quand, avant, après), et la suppression d'une fiche en cours aussi (qui, quand, ce qu'elle contenait). Un responsable les lit dans l'administration, rubrique « Journal d'audit ».*

## 5. Dans l'onglet Entretien

Quand la dernière mesure d'un contrôle est plus récente que la dernière pose de la pièce, la ligne indique **« Mesuré à 5/10 le 3 oct. »** et un appui dessus ouvre ce contrôle. Si la pose est plus récente que la mesure, la mesure n'apparaît pas : elle concernait l'ancienne pièce.

![Onglet Entretien : les cartes Freins arrière, Plaquettes de frein et Pneus portent une ligne « Mesuré à 1/10 le 28 sept. » (ou 2/10, 3/10) suivie d'une flèche.](img/entretien-ligne-mesure.png)
