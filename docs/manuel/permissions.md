# Les permissions du module Garage

**Pour qui ?** Les administrateurs et l'équipe produit : savoir **qui peut faire quoi** dans le module Garage.
**À tenir à jour :** chaque nouvelle permission s'ajoute ici, avec son effet, les groupes qui l'ont et une capture de ce qui change à l'écran.

## 1. Les groupes

Les permissions s'attribuent par **groupe**. Quatre groupes existent. Ils sont recréés à chaque déploiement par `garage/apps.py` : **ne pas modifier à la main leurs permissions garage**, elles seraient écrasées (les permissions des autres applications sont ajoutées, jamais retirées).

| Groupe | Qui |
|---|---|
| **Garagiste** | Le mécanicien : saisit les interventions et les contrôles. |
| **Responsable garagiste** | Le garagiste responsable : les corrections et les décisions sensibles. **S'ajoute** au groupe Garagiste. |
| **Référents** | L'accompagnant social : gère bénéficiaires, contrats et paiements ; dans le Garage, consulte l'état des véhicules sans rien modifier. |
| **Responsable référents** | Le responsable des référents : corrige un kilométrage, outrepasse un blocage. **S'ajoute** au groupe Référents. |

> L'ancien groupe `referent` (minuscule) a été **fusionné** dans « Référents » : ses membres y sont passés et ses permissions métier aussi (migration `garage 0024`). Il n'existe plus. La même migration a donné le groupe de base à chaque responsable.

**Les groupes s'additionnent.** Un responsable a **deux** groupes : le groupe de base (Garagiste ou Référents) et le groupe responsable. Le groupe responsable ne contient que les droits en plus : rien n'est maintenu en double.

## 2. Qui a quelle permission

*Les colonnes « Responsable » ne montrent que ce que ce groupe ajoute au groupe de base.*

| Permission | Garagiste | Responsable garagiste | Référents | Responsable référents |
|---|:-:|:-:|:-:|:-:|
| `view_dashboard` | ✅ | — | ✅ | — |
| `view_vehicle` | ✅ | — | ✅ | — |
| `view_all_actions` | ✅ | — | — | — |
| `manage_intervention` | ✅ | — | — | — |
| `manage_inspection` | ✅ | — | — | — |
| `change_vehicle_status` | ✅ | — | — | — |
| `view_interventionsheet` | ✅ | — | — | — |
| `correct_mileage` | — | ✅ | — | ✅ |
| `override_maintenance_block` | — | ✅ | — | ✅ |
| `edit_validated_inspection` | — | ✅ | — | — |
| `dismiss_signalement` | — | ✅ | — | — |
| `view_technicalcontrol` | ✅ | — | ✅ | — |
| `add_technicalcontrol` | ✅ | — | — | — |
| `change_technicalcontrol` | — | ✅ | — | — |
| `api.view_vehicle`, `api.change_vehicle` | ✅ | — | ✅ | — |
| Les autres `api.*` : bénéficiaires, contrats, parkings, paiements (ajout, modification, suppression, lecture), véhicules (ajout, suppression, transfert) | — | — | ✅ | — |
| `bugtracker.*` (bugs) et `inappcom.view/change_inappbroadcast` (annonces) | — | — | ✅ | — |

Un **superutilisateur** a toutes les permissions, y compris celles-ci.

**Les groupes décident aussi des notifications.** Les membres de « Garagiste » et de « Responsable référents » sont prévenus, dans l'application et par e-mail, pour les véhicules de leurs Actions. Le **référent d'un contrat** est prévenu pour le véhicule de ce contrat, quel que soit son groupe. Un superutilisateur qui n'est ni dans ces groupes ni référent d'un contrat ne reçoit rien. Voir [Les notifications](notifications.md).

Les garagistes n'ont que **deux** permissions `api.*`, `api.view_vehicle` et `api.change_vehicle` (voir et modifier un véhicule, l'archiver) : ils n'ouvrent ni les pages contrat ni les pages bénéficiaire, et l'onglet **Contrats** de la fiche véhicule ainsi que les tableaux de contrats du tableau de bord leur sont masqués. Le module Garage leur donne ce dont ils ont besoin (par exemple le nom du bénéficiaire dans l'historique kilométrique).

## 3. Ce que chaque permission change

| Permission | Effet |
|---|---|
| `api.view_vehicle` | Afficher l'entrée **Véhicules** du menu. Elle ne protège pas les données : toute personne connectée peut lire les véhicules de sa portée. |
| `api.change_vehicle` | Modifier la fiche d'un véhicule et l'**archiver** (bouton **Archiver** masqué sans ce droit). Avec `garage.view_all_actions`, sur les véhicules de toutes ses Actions ; sinon, de l'Action courante. Archiver ou désarchiver un véhicule qui a des **contrats** demande aussi `api.change_contract`, car ses contrats sont archivés ou désarchivés avec lui : un garagiste ne peut archiver qu'un véhicule sans contrat. |
| `garage.view_vehicle` | Malgré son nom, les **informations d'entretien** d'un véhicule : les onglets **Entretien**, **Contrôles** et **Historique kilométrique** de la fiche véhicule ; l'onglet **Contrôles** d'un contrat ; la colonne **À faire** de la [liste des véhicules](la-liste-des-vehicules.md). Les véhicules et fiches vus : ceux de l'Action courante, ou de toutes ses Actions avec `garage.view_all_actions`. |
| `garage.view_all_actions` | Voir les véhicules et les fiches de **toutes ses Actions**, et ouvrir leur fiche sans changer d'Action (liste des véhicules, tableau de bord, interventions, contrôles, CT). Sans ce droit : l'Action courante. Avec `api.change_vehicle`, modifier et archiver ces véhicules aussi. Le transfert, la suppression et le choix du véhicule d'un contrat restent sur l'Action courante. Le **sélecteur d'Action** est masqué pour qui a ce droit sans `api.view_contract` (garagistes) : il n'aurait rien à changer. |
| `garage.view_dashboard` | Ouvrir le [tableau de bord du garagiste](garage-le-tableau-de-bord.md) (`/garage`) : la liste des travaux sur PC (`GET /api/garage/dashboard/` ; avec `garage.view_all_actions`, véhicules de toutes ses Actions, sinon de l'Action courante), les véhicules ouverts récemment sur téléphone. Le statut de ces véhicules récents est relu par `GET /api/garage/vehicles/`, qui demande `garage.view_vehicle` : sans ce droit, la liste s'affiche sans badge de statut. **Tableau d'accueil** (`/`) : celui du garagiste pour qui a `garage.manage_intervention` (groupe « Garagiste »), celui des contrats pour les autres, référents compris, en attendant la page Paramètres où chacun choisira le sien. |
| `garage.view_interventionsheet` | Entrée **Interventions** du menu : la liste des fiches d'intervention (`/garage/intervention`). |
| `garage.manage_intervention` | Créer, modifier et valider une **fiche d'intervention** ; **supprimer** une intervention en cours, même celle d'un collègue (jamais une fiche validée) ; bouton **Continuer l'intervention** sur la fiche véhicule ; tuile **Intervention** du **+** de la barre du bas (PWA). |
| `garage.manage_inspection` | Créer et modifier une **fiche de contrôle** ; **supprimer** un contrôle en cours, même celui d'un collègue (jamais une fiche validée) ; bouton **Nouveau contrôle** ; tuile **Contrôle** du **+** de la barre du bas (PWA). |
| `garage.edit_validated_inspection` | Modifier une fiche de contrôle **validée depuis plus de 3 jours**. Avant 3 jours, tout garagiste peut la corriger. |
| `garage.change_vehicle_status` | Bouton **Placer en maintenance** / **Remettre en disponible** de la fiche véhicule et de la revue des véhicules au parking, pour les véhicules de **toutes ses Actions**, sans pouvoir modifier le reste de la fiche véhicule. Un véhicule loué ou archivé ne change pas de statut. La permission `api.change_vehicle` donne le même bouton : pour les véhicules de l'**Action active** chez les référents, de toutes ses Actions chez les garagistes. Sans l'une des deux, le bouton n'est pas affiché. La remise en disponible d'un véhicule bloqué reste refusée : voir [Pourquoi un véhicule est bloqué](pourquoi-un-vehicule-est-bloque.md). |
| `garage.correct_mileage` | **Corriger un kilométrage** erroné dans l'historique (lien « Corriger le kilométrage »). |
| `garage.override_maintenance_block` | **Outrepasser un blocage**, avec une raison obligatoire : remettre en **disponible** un véhicule bloqué, **créer un contrat**, **reporter la date de fin** d'un contrat en cours ou le **renouveler** malgré un blocage. Un véhicule est bloqué tant qu'une condition est active : CT expiré ou contre-visite en attente, usure critique mesurée, plus de 8 000 km sans intervention, tâche critique en retard. L'outrepassement accompagne l'action elle-même et ne vaut **que pour elle** : il est tracé (auteur, date, raison, conditions couvertes, contrat) et rien ne reste couvert ensuite. Il faut aussi le droit de faire l'action (changer le statut du véhicule, créer ou modifier le contrat). **Une immobilisation légale** (CT expiré, défaillances critiques, contre-visite non faite) **et un CT qui expire avant la fin du contrat ne s'outrepassent jamais.** Sans la permission, le panneau des raisons dit qui peut outrepasser. Voir [Pourquoi un véhicule est bloqué](pourquoi-un-vehicule-est-bloque.md). |
| `api.view_contract`, `api.view_beneficiary`, `api.view_payment` | **Lire** les contrats, bénéficiaires et paiements (pages, tableaux, API). Sans elles, l'API répond 403 et les pages affichent « Vous n'avez pas accès à cette page ». |
| `api.delete_contract` | **Supprimer un contrat** en cours créé depuis moins de 15 minutes, et **annuler une clôture** faite depuis moins de 15 minutes. Sans la permission, les deux boutons ne sont pas affichés. Voir [Je me suis trompé de contrat ou de kilométrage](pourquoi-un-vehicule-est-bloque.md#je-me-suis-trompé-de-contrat-ou-de-kilométrage). |
| `garage.view_technicalcontrol` | Voir l'onglet **CT** de la fiche véhicule, le détail d'un contrôle technique et son **procès-verbal**. La ligne « Contrôle technique » des Informations, elle, est visible par **toute personne qui voit le véhicule**. |
| `garage.add_technicalcontrol` | **Ajouter un CT** ou une contre-visite, et **modifier les CT qu'on a soi-même saisis**. Voir [J'enregistre un contrôle technique](garage-enregistrer-un-controle-technique.md). |
| `garage.change_technicalcontrol` | Modifier **tous** les contrôles techniques, quel qu'en soit l'auteur. Aucune permission ne permet de supprimer un CT. |
| `garage.dismiss_signalement` | **Écarter un signalement** d'entretien (bouton **Écarter** de l'onglet Entretien), pour une erreur de saisie uniquement, y compris un signalement issu d'une défaillance de **contrôle technique** (il n'est pas nécessaire de pouvoir voir les CT). Voir [J'écarte un signalement](garage-ecarter-un-signalement.md). |

## 4. Exemple : le bouton « Écarter »

Le même écran de l'onglet **Entretien**, selon la permission `dismiss_signalement` :

| Responsable garagiste (permission accordée) | Garagiste (permission absente) |
|---|---|
| ![Onglet Entretien avec un bouton « Écarter » à droite de chaque signalement.](img/entretien-responsable-avec-ecarter.png) | ![Onglet Entretien sans bouton « Écarter ».](img/entretien-garagiste-sans-ecarter.png) |
| Le bouton **Écarter** est affiché. | Aucun bouton. |

Le contrôle est **double** : le bouton disparaît à l'écran, et l'API refuse la demande (erreur 403) si on la forme à la main. Ce principe vaut pour toutes les permissions de ce document.

## 5. Exemple : modifier un contrôle validé

La même fiche de contrôle, validée **il y a plus de 3 jours**, selon la permission `edit_validated_inspection` :

| Responsable garagiste (permission accordée) | Garagiste (permission absente) |
|---|---|
| ![Détail d'un contrôle avec le bouton « Modifier » en haut à droite.](img/controle-responsable-modifier.png) | ![Détail du même contrôle : à la place du bouton, un cadenas et « Modification réservée aux responsables après 3 jours ».](img/controle-garagiste-verrouille.png) |
| Le bouton **Modifier** est affiché. | Un cadenas et « Modification réservée aux responsables après 3 jours ». |

Dans les 3 jours qui suivent la validation, les deux voient **Modifier**. L'API applique la même règle (403 au-delà du délai sans la permission).

## 6. Exemple : contrats et bénéficiaires

La même fiche véhicule, selon les permissions `api.view_contract` / `api.view_beneficiary` :

| Référent (permissions accordées) | Garagiste (permissions absentes) |
|---|---|
| ![Fiche véhicule d'un référent : menu avec Bénéficiaires, Véhicules et Contrats ; onglets Entretien, Contrôles, Contrats et Historique kilométrique.](img/vehicule-referent-avec-contrats.png) | ![La même fiche pour un garagiste : menu réduit à Tableau de bord, Véhicules et Interventions ; onglets Entretien, Contrôles et Historique kilométrique, sans Contrats.](img/vehicule-garagiste-sans-contrats.png) |
| Menu complet, onglet **Contrats**. | Ni pages Contrats et Bénéficiaires dans le menu, ni onglet **Contrats**. Une adresse `/contract/…` ou `/beneficiary/…` affiche « Vous n'avez pas accès à cette page ». |

## 7. Exemple : l'onglet « CT »

Le même onglet **CT**, selon les permissions `add_technicalcontrol` / `change_technicalcontrol` :

| Garagiste (`add_technicalcontrol`) | Référent (`view_technicalcontrol` seulement) |
|---|---|
| ![Onglet Contrôle technique d'un garagiste : carte rouge avec le bouton « Ajouter un CT », et « Voir le CT » et « Modifier » sur la ligne de l'historique.](img/ct-garagiste-ajouter.png) | ![Le même onglet pour un référent : carte rouge sans bouton, et seulement « Voir le CT » sur la ligne.](img/ct-referent-lecture.png) |
| **Ajouter un CT**, et **Modifier** sur les CT qu'il a saisis. | Lecture seule : **Voir le CT**. |

**Donner le droit d'ajouter des CT à quelques référents.** Les trois permissions s'attribuent dans l'administration, à un utilisateur (fiche de l'utilisateur, « Permissions de l'utilisateur ») ou à un groupe dédié (par exemple « Référents CT »). **Ne pas les ajouter au groupe « Référents »** : ses permissions garage sont réécrites à chaque déploiement. Un référent qui a `add_technicalcontrol` ajoute des CT et modifie ceux qu'il a saisis ; il lui faut `change_technicalcontrol` pour modifier ceux des autres.

## 8. Exemple : le bouton de statut

Avec `garage.change_vehicle_status` (ou `api.change_vehicle`), la fiche véhicule affiche le bouton de statut ; sans l'une des deux, il n'y est pas.

![Fiche d'un véhicule en maintenance vue par un garagiste : à droite, les boutons « Nouvelle intervention », « Nouveau contrôle » et « Remettre en disponible » en vert.](img/vehicule-garagiste-statut.png)
*Un garagiste remet le véhicule en disponible sans pouvoir modifier le reste de la fiche.*

## 9. Exemple : toutes ses Actions

La même page **Véhicules**, pour un garagiste et un référent rattachés tous les deux à deux Actions (Action courante : « Default ») :

| Garagiste (`view_all_actions`) | Référent (sans `view_all_actions`) |
|---|---|
| ![Liste des véhicules d'un garagiste : 43 véhicules, avec les colonnes Plaque et modèle, Action, Statut, Kilométrage et À faire.](img/vehicules-garagiste-pc.png) | ![Liste des véhicules d'un référent : 42 véhicules, les colonnes d'avant.](img/vehicules-referent-pc.png) |
| Les véhicules de ses deux Actions (43) ; la fiche d'un véhicule de l'autre Action s'ouvre sans changer d'Action. | Les véhicules de l'Action courante (42) ; ceux de l'autre Action n'apparaissent qu'après un changement d'Action, dans la liste comme dans le module Garage. |

## 10. Exemple : le bouton + de la barre du bas

La feuille du **+** (PWA) montre une tuile par droit de création. Sans aucun des deux droits, le **+** n'est pas affiché.

| Garagiste (`manage_inspection` et `manage_intervention`) | Sans `manage_inspection` |
|---|---|
| ![Feuille du + avec deux tuiles : Contrôle et Intervention.](img/plus-feuille-deux-tuiles.png) | ![Feuille du + avec une seule tuile, Intervention, sur toute la largeur.](img/plus-feuille-une-tuile.png) |

## 11. Ajouter une permission

1. Déclarer la permission dans le `Meta.permissions` d'un modèle `garage/models.py`, puis générer la migration.
2. L'attribuer aux groupes voulus dans `GROUPS_PERMISSIONS` (`garage/apps.py`).
3. La contrôler **côté API** (`has_perm`) **et** côté écran (`isAuthorized` / `CanAccess`).
4. Régénérer les types : `bash generateType.sh`.
5. Ajouter une ligne aux tableaux des sections 2 et 3, avec une capture si l'écran change.
