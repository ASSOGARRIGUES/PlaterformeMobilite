# La liste des véhicules

**Pour qui ?** Tout le monde : garagistes et référents.
**À quoi ça sert ?** Retrouver un véhicule et ouvrir sa fiche. Sur le PC, chacun choisit les colonnes qu'il veut voir.

Je l'ouvre avec **Véhicules** dans le menu, ou avec **Véhicules** en bas de l'écran du téléphone. Un clic sur une ligne ouvre la **fiche du véhicule**.

## Quels véhicules ?

- **Garagiste** : les véhicules de **toutes mes Actions**. Je n'ai jamais besoin de changer d'Action pour ouvrir un véhicule : sa fiche s'ouvre directement, avec ses onglets Entretien, Contrôles et CT. Je n'ai d'ailleurs pas de sélecteur d'Action.
- **Référent** : les véhicules de mon **Action courante**, comme avant. Pour voir ceux d'une autre Action, je change d'Action en haut à droite.

## Sur le PC

![Liste des véhicules d'un garagiste sur ordinateur : un champ de recherche, puis un tableau avec les colonnes « Plaque et modèle » (la plaque en gras, la marque et le modèle dessous), « Action », « Statut », « Kilométrage » et « À faire ». Dans « À faire », un cadenas rouge « Empêche la MàD » avec en dessous « 2 travaux » ou le travail en retard ; un tiret quand il n'y a rien à faire.](img/vehicules-garagiste-pc.png)

### La colonne « À faire »

Elle reprend, en un mot, ce que dit le [tableau de bord du garagiste](garage-le-tableau-de-bord.md) :

- 🔒 **Empêche la MàD**, en rouge : le véhicule ne peut pas être mis à disposition tant que ce point n'est pas réglé. Dessous : le point en question, ou le nombre de travaux s'il y en a plusieurs (voir [Pourquoi un véhicule est bloqué](pourquoi-un-vehicule-est-bloque.md)).
- 🔒 **En MàD malgré un blocage**, en rouge : le même point bloquant, sur un véhicule déjà mis à disposition. Le véhicule est prêté alors qu'il ne devrait pas l'être, comme au [tableau de bord](garage-le-tableau-de-bord.md).
- ⚠️ en **orange** : un travail en retard ou bientôt dû, ou le nombre de travaux.
- **Fiche ouverte**, en bleu : une fiche d'intervention est en cours sur ce véhicule.
- **—** : rien à faire.

Le détail reste sur le tableau de bord et dans l'onglet **Entretien** de la fiche. La colonne n'existe que pour qui voit le module Garage.

### Choisir ses colonnes

Le bouton à côté du champ de recherche ouvre la liste des colonnes. Je coche celles que je veux voir, je décoche les autres. Mon choix est gardé **dans ce navigateur, pour moi** : un collègue qui se connecte sur le même PC garde le sien. **Colonnes par défaut** revient au réglage de départ.

![Menu « Colonnes affichées » ouvert : une case par colonne (ID, Photo, Type, Marque, Modèle, Plaque et modèle, Immatriculation, Action, Statut, Kilométrage, À faire), puis « Colonnes par défaut ». La case « Plaque et modèle » est grisée : c'est la seule colonne de plaque affichée, elle ne peut pas être masquée.](img/vehicules-colonnes-menu.png)

Il reste toujours une colonne avec la plaque : **Plaque et modèle** ou **Immatriculation**.

Au départ :

- **Garagiste** : Plaque et modèle, Action (si j'ai plusieurs Actions), Statut, Kilométrage, À faire. Tri par plaque.
- **Référent** : les colonnes d'avant, dans le même ordre (ID, Photo, Type, Marque, Modèle, Immatriculation, Statut, Actions avec le bouton Modifier). Rien ne change si je ne touche à rien.

![Liste des véhicules d'un référent sur ordinateur : les colonnes ID, Photo, Type, Marque, Modèle, IMMAT, Statut et Actions, comme avant.](img/vehicules-referent-pc.png)

## Chercher par la plaque

Je tape la plaque comme elle me vient : majuscules ou minuscules, avec ou sans tirets ni espaces. `ab123`, `AB 123` et `AB-123` trouvent aussi bien `AB-123-CD` que `AB123CD`. La recherche porte aussi sur la marque, le modèle et le numéro de flotte, comme avant.

La partie de la plaque qui correspond est **surlignée**, tirets compris : `ab123` surligne `AB-123` dans `AB-123-CD`. C'est la même recherche que celle du bouton **+** ([Je démarre un contrôle ou une intervention avec le +](garage-demarrer-une-fiche.md)).

![Recherche « ab123 » sur le téléphone : deux lignes, AB-123-CD (Peugeot 208 · Default) et AB123CD (Renault Clio · Action test 5.3), avec AB-123 et AB123 surlignés en jaune.](img/vehicules-plaque-surlignee.png)

![Recherche « aa 125 » : la liste montre AA-125-BB et AA125VV, une plaque avec tirets et une sans.](img/vehicules-recherche-plaque.png)

## Scanner la plaque (téléphone)

À droite du champ de recherche, le bouton **appareil photo** ouvre le scanner. Je vise la plaque : la **fiche du véhicule s'ouvre** toute seule. Le bouton retour ramène à la liste. C'est la même lecture que celle du bouton **+** ([Je démarre un contrôle ou une intervention avec le +](garage-demarrer-une-fiche.md)) : elle se fait dans le téléphone, aucune image n'est enregistrée ni envoyée.

![Scanner en plein écran : « Scanner une plaque, La fiche du véhicule s'ouvre », l'arrière d'une voiture dans un cadre blanc, « Visez la plaque », et en bas le bouton « Taper la plaque ». Une croix en haut à gauche ferme le scanner.](img/vehicules-scanner.png)

- **Taper la plaque** ferme le scanner et place le curseur dans la recherche.
- **Aucun véhicule** : il est peut-être archivé. Pour un référent, il est peut-être aussi dans une autre Action.
- Deux véhicules ont la même plaque : je touche le bon.

## Sur le téléphone

![Liste des véhicules sur le téléphone : un grand champ « Plaque, marque ou modèle » avec un bouton appareil photo, puis une ligne par véhicule avec la plaque en gras, « marque modèle · Action » dessous, le statut à droite et, sous le statut, « Empêche la MàD » en rouge si besoin. En bas : Accueil, le bouton +, Véhicules (actif) et Compte.](img/vehicules-telephone.png)

**Garagiste** : une ligne par véhicule : la plaque, la marque, le modèle et l'Action, le statut, et sous le statut **une seule** marque, la plus grave (« Empêche la MàD », un travail en retard, ou « Fiche ouverte »). Je touche une ligne pour ouvrir la fiche. **Voir plus**, en bas, charge la suite. Ici, pas de choix des colonnes.

**Référent** : je garde mon tableau et mes colonnes, avec le bouton **+** pour ajouter un véhicule. Faute de place, la marque, le modèle et l'immatriculation sont réunis dans « Plaque et modèle ». Le tableau défile de côté pour voir les autres colonnes.

![Liste des véhicules d'un référent sur le téléphone : la recherche avec son bouton appareil photo, le bouton des colonnes et le bouton +, puis le tableau avec ID, Photo, Type et « Plaque et modèle » (la plaque en gras, la marque et le modèle dessous).](img/vehicules-telephone-referent.png)
