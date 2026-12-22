# Je saisis un contrôle

**Pour qui ?** Le garagiste, sur téléphone, à côté du véhicule.
**Combien de temps ?** 5 à 15 minutes. Tout se fait d'une main.

> Les captures d'écran de chaque étape seront ajoutées avec le jeu de données de démo (action D2 de la rétro de l'epic 2). Les textes alternatifs sont déjà prévus dans la liste ci-dessous.

## 1. Je commence

1. Dans l'application, j'appuie sur le bouton **+** en bas, puis sur la tuile **Contrôle**, et je tape la plaque : voir [Je démarre un contrôle ou une intervention avec le +](garage-demarrer-une-fiche.md). Depuis la fiche d'un véhicule, le bouton **Nouveau contrôle** choisit déjà le véhicule.
2. Si ce véhicule a déjà un contrôle ouvert, la carte du véhicule le dit : **Reprendre** reprend là où on s'était arrêté, **Abandonner et créer une nouvelle** supprime la fiche en cours (une confirmation est demandée).

*Une fiche ouverte reste reprenable pendant 24 h. Au-delà, l'écran « Fiche expirée » apparaît : il faut en créer une nouvelle.*

## 2. Les 7 étapes

Un indicateur « 3 / 7 » reste affiché en haut, avec « Enregistré » ou « Non enregistré ».

| # | Étape | Ce que je fais |
|---|---|---|
| 1 | Kilométrage | Je note le compteur. |
| 2 | Niveaux | Huile, refroidissement, lave-glace : un appui = OK, deux appuis = défaut, trois appuis = non vérifié. |
| 3 | Usure | Pour chaque pièce (plaquettes, pneus…), j'appuie sur **À changer**, **À surveiller** ou **Bon**. Je retouche le bouton choisi pour effacer. Une pièce « critique » passe en rouge, sans bloquer le contrôle ; une ligne rouge l'annonce alors : **« Le véhicule passera en maintenance à la validation »** (ou **« … à son retour »** si le véhicule est loué). Je la touche pour voir les pièces en cause et leur valeur (par exemple « Plaquettes de frein : 1/10 »). Elle n'apparaît pas si le véhicule est déjà en maintenance. **Toutes les pièces doivent être mesurées** pour passer à l'étape suivante : l'application me dit lesquelles manquent. |
| 4 | Éclairage | **OK** ou **Défaut** (je peux préciser le défaut). |
| 5 | Dégâts | **Aucun**, ou **À signaler** : une carte par dégât avec photos et description. |
| 6 | Essai | **Réalisé** ou **Non réalisé**, avec des observations facultatives. |
| 7 | À prévoir | J'ajoute les opérations à programmer. |

Puis le **Récapitulatif** : je relis, puis j'appuie sur **Valider la fiche**.

### Si la fiche va bloquer le véhicule

Si, une fois la fiche prise en compte, le véhicule est bloqué (usure critique, contrôle technique, entretien en retard, trop de kilomètres…), **rien n'est encore enregistré** : une fenêtre orange s'ouvre avant.

- **« Passage en maintenance »** : le véhicule passera en maintenance dès la validation, et aucun contrat ne pourra être créé tant qu'il n'est pas remis en disponible.
- **« Maintenance au retour du véhicule »** : le véhicule est loué ; il passera en maintenance à son retour. Le référent et les garagistes sont prévenus ([Les notifications](notifications.md)).

La fenêtre liste chaque raison et ce qu'il faut faire. J'ai deux choix :

- **Modifier la saisie** : la fenêtre se ferme, la fiche reste ouverte avec tout ce que j'ai saisi. Je corrige une erreur de saisie, puis je valide de nouveau.
- **Confirmer et valider** : la fiche est validée. Si la situation du véhicule a changé entre-temps (par exemple un contrôle technique enregistré au même moment), la fenêtre se rouvre avec la liste à jour : je confirme de nouveau. Si l'envoi échoue, un message rouge s'affiche comme pour les autres étapes ; j'appuie de nouveau sur **Valider la fiche**.

Pas de fenêtre si rien ne bloque, ou si le véhicule est déjà en maintenance. Même chose pour une fiche d'intervention : là aussi, rien de ce qui est saisi au récapitulatif (dates) n'est enregistré avant ma réponse. Voir aussi [Pourquoi un véhicule est bloqué](pourquoi-un-vehicule-est-bloque.md).

![Sur téléphone, étape Usure : la ligne rouge « Le véhicule passera en maintenance à la validation » est dépliée et montre « Freins arrière : 1/10 », au-dessus de la carte de la pièce, en rouge, et de celle des plaquettes, en bon état.](img/controle-usure-critique-mobile.png)
*À l'étape Usure, je touche la ligne rouge pour voir les pièces en cause.*

![Sur téléphone, fenêtre « Passage en maintenance » : un encadré rouge avec l'usure des freins arrière et l'action à mener, puis les boutons « Confirmer et valider » et « Modifier la saisie ».](img/controle-avertissement-mobile.png)
*À la validation, je confirme ou je reviens à la saisie.*

## Je corrige un contrôle déjà validé

Un contrôle validé se rouvre depuis la fiche du véhicule : onglet **Contrôles**, je touche la ligne, puis **Modifier**.

- Le bouton n'est là que **pendant 3 jours** après la validation (le **responsable garagiste** peut corriger au-delà).
- En mode édition, **chaque changement est enregistré aussitôt**. Le champ affiche « Enregistrement… » puis « Enregistré ». Il n'y a pas de bouton « Annuler » : je corrige simplement la valeur.
- Je touche **Terminer** quand j'ai fini.
- Le **kilométrage** ne se change pas ici : le lien **Corriger le kilométrage** (réservé aux responsables) ouvre la correction kilométrique.
- Supprimer un dégât, une photo ou une opération demande une confirmation.
- Si un enregistrement échoue (réseau coupé, serveur), **seul le champ concerné** revient à sa valeur précédente et s'entoure de rouge. Un message dit ce qui s'est passé, avec **Réessayer**. Les autres modifications sont conservées. Sur téléphone, un bandeau en bas rappelle les champs non enregistrés.
- Un message rappelle que modifier la fiche peut changer le statut d'entretien du véhicule.
- Une pièce déjà mesurée ne peut pas être « démesurée » : je corrige sa valeur.

## 3. Si le réseau coupe

- **Chaque étape est enregistrée quand j'appuie sur Suivant.** Sans réseau, l'étape n'est pas enregistrée : un message rouge le dit, mes saisies restent à l'écran, et le bouton devient **Réessayer**.
- **Ne fermez pas l'application sans réseau** : la saisie de l'étape en cours serait perdue. Les étapes déjà franchies, elles, sont conservées : en rouvrant la fiche, je reprends à la dernière étape enregistrée.
- Hors ligne, **Valider la fiche** est grisé : il faut retrouver du réseau.

*La saisie hors ligne complète (envoi automatique au retour du réseau, même application fermée) est prévue dans une version suivante (epic 6).*

## 4. Réglage de la saisie d'usure

Dans **Compte**, le sélecteur **Saisie de l'usure** permet de choisir **Curseur** (par défaut, note de 0 à 10) ou **Boutons**. Le choix suit mon compte d'un téléphone à l'autre.

## Légende des captures prévues

1. Accueil avec le bandeau « Fiche de contrôle en cours ».
2. Modale « Une fiche est déjà en cours ».
3. Étape Usure avec deux pièces, dont une critique, et la ligne « Le véhicule passera en maintenance à la validation » (déjà là : `controle-usure-critique-mobile.png`).
4. Message « Étape non enregistrée » avec le bouton Réessayer.
5. Récapitulatif.
6. Fenêtre « Passage en maintenance » à la validation (déjà là : `controle-avertissement-mobile.png`).
