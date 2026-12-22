# Je démarre un contrôle ou une intervention avec le +

**Pour qui ?** Le garagiste, sur téléphone, devant le véhicule.
**Combien de temps ?** Quelques secondes : deux touchers, puis la plaque.

## 1. Je choisis le type de fiche

J'appuie sur le bouton **+** au milieu de la barre du bas. Une feuille monte du bas de l'écran avec deux grandes tuiles : **Contrôle** (bleu) et **Intervention** (orange). Je touche celle que je veux.

![Feuille du bouton + : en bas de l'écran, deux grandes tuiles côte à côte, « Contrôle » avec un presse-papiers coché sur fond bleu, « Intervention » avec une clé sur fond orange. Une croix en haut à droite ferme la feuille.](img/plus-feuille.png)

- Pour fermer sans rien choisir : la croix, un toucher sur le fond grisé ou le bouton retour du téléphone.
- Je ne vois qu'**une seule tuile** si je n'ai le droit de créer qu'un des deux types de fiche. Sans aucun des deux droits, le **+** n'apparaît pas (voir [Les permissions](permissions.md)).
- **Sans réseau**, la feuille l'annonce (« Pas de réseau : attendez qu'il revienne. ») et les tuiles sont grisées : une fiche ne peut pas être créée hors ligne.

## 2. Je tape la plaque

L'appareil photo s'ouvre. Le type de fiche est rappelé en haut à gauche. La plaque est **en bas**, sous le pouce.

![Vue de l'appareil photo : l'image de la caméra, la pastille « Contrôle » en haut à gauche, un viseur vide au centre, et en bas « Ou tapez la plaque » au-dessus d'un champ en forme de plaque française (bande bleue avec F, AB-123-CD en gris).](img/plus-appareil-photo.png)

*Pour l'instant, l'appareil photo ne lit pas la plaque : il faut la taper. La lecture automatique viendra plus tard.*

La première fois, le téléphone demande l'autorisation d'utiliser l'appareil photo. Je peux taper la plaque sans répondre. Si je refuse, ou s'il n'y a pas d'appareil photo (sur un ordinateur par exemple), le fond devient clair et « Appareil photo indisponible » s'affiche sous la plaque : tout le reste marche pareil. Aucune image n'est enregistrée.

Je touche la plaque : le clavier s'ouvre et la liste des véhicules apparaît dès 2 caractères. Je tape la plaque comme elle me vient, en majuscules ou minuscules, avec ou sans tirets : `ab12`, `AB 12` et `AB-12` trouvent `AB-123-CD` comme `AB123CD`. La partie tapée est surlignée. Chaque ligne montre la photo, la plaque, la marque, le modèle, la couleur et l'**Action** : c'est elle qui départage deux véhicules qui ont la même plaque. Je touche la bonne ligne : c'est comme si j'avais tapé la plaque en entier, la carte du véhicule apparaît (étape suivante).

![Vue clavier : en haut la plaque « AB12 » entourée de bleu, puis « 2 véhicules » et une ligne « AB-123-CD, Peugeot 208 · grise, Default » avec AB-12 surligné en jaune ; le clavier du téléphone occupe le bas.](img/plus-vue-clavier.png)

## 3. Je vérifie le véhicule et je commence

Quand la plaque est complète et qu'un seul véhicule la porte, ou quand je touche une ligne, le clavier se ferme et une carte apparaît : photo, plaque, modèle, couleur et Action. J'appuie sur **Commencer le contrôle** (ou **Commencer l'intervention**). Pour corriger la plaque, je la retouche.

![Plaque complète AA002BB : la plaque est remontée au centre, et une carte en bas montre AA-002-BB, Peugeot 208 · Bleu, Default, avec un grand bouton « Commencer le contrôle ».](img/plus-carte-vehicule.png)

La fiche s'ouvre. Pendant quelques secondes, un message en haut dit « Contrôle commencé : AA-002-BB » avec un bouton **Annuler** : si je me suis trompé de véhicule, **Annuler** supprime la fiche qui vient d'être créée et me ramène à l'appareil photo.

Aucun véhicule ne porte cette plaque ? La plaque s'entoure de rouge : « Aucun véhicule. Vérifiez la plaque. Un véhicule archivé n'apparaît pas. » **Effacer et retaper** vide le champ.

![Plaque ZZ999ZZ entourée de rouge, et une carte « Aucun véhicule » : « Vérifiez la plaque. Un véhicule archivé n'apparaît pas. », avec le bouton « Effacer et retaper ».](img/plus-aucun-vehicule.png)

## 4. Une fiche est déjà ouverte sur ce véhicule

Un véhicule n'a qu'une fiche ouverte de chaque type. Si elle existe déjà, la carte le dit : depuis quand, à quelle étape pour un contrôle, et par qui si c'est un collègue. Le bouton devient **Reprendre**.

![Carte du véhicule AA-004-BB : « Contrôle déjà commencé il y a 2 heures · étape 2 · Niveaux », puis un grand bouton « Reprendre » et, en dessous, « Abandonner et créer une nouvelle » en rouge.](img/plus-fiche-deja-ouverte.png)

- **Contrôle** : **Abandonner et créer une nouvelle** supprime la fiche ouverte (la mienne ou celle d'un collègue) après confirmation, puis en crée une nouvelle. Les saisies de l'ancienne fiche sont perdues.
- **Intervention** : seulement **Reprendre**.

## Sortir de la fiche, ou l'abandonner

Pendant la saisie, la **croix ✕** en haut à droite ferme la fiche et ramène à l'accueil du garage. La fiche reste ouverte : un message le rappelle (« Contrôle gardé : AB123CD. Reprenez-le avec le + ou depuis la fiche du véhicule. »). Ce qui est enregistré est gardé ; « Enregistré », en haut de la fiche, le confirme.

![Fiche de contrôle à l'étape 2 : la croix en haut à droite, à côté des initiales de l'utilisateur ; en bas, « Retour » et « Suivant ».](img/fiche-croix-fermer.png)

- **Retour**, en bas, et le **bouton retour du téléphone** reviennent à l'étape précédente. À la première étape, le bouton retour du téléphone quitte la fiche.
- **Contrôle** : à la première étape, **Abandonner** supprime la fiche, après confirmation. Les saisies sont perdues.
- **Intervention** : pas d'abandon dans l'application pour l'instant (story 5.6).

## Depuis la fiche d'un véhicule

Les boutons **Nouveau contrôle** et **Nouvelle intervention** de la fiche véhicule démarrent toujours la fiche directement, sans plaque à taper. Un contrôle que j'ai ouvert sur un **autre** véhicule ne bloque plus rien : je peux en commencer un nouveau.
