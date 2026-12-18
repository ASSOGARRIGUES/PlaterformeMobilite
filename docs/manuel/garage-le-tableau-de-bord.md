# Le tableau de bord du garagiste

**Pour qui ?** Les garagistes (groupe « Garagiste »).
**À quoi ça sert ?** Sur le PC de l'atelier : savoir ce qu'il y a à faire au garage. Sur le téléphone : reprendre une fiche ou rouvrir vite un véhicule.

C'est ma page d'accueil : je la trouve en ouvrant l'application, avec **Tableau de bord** dans le menu, ou avec **Accueil** en bas de l'écran du téléphone. Il n'y a aucun bouton pour créer une intervention : un clic sur un véhicule ouvre **sa fiche**, et c'est depuis la fiche que je travaille.

Si une fiche d'intervention ou de contrôle que j'ai commencée est encore ouverte, un bandeau **Reprendre** s'affiche en haut, sur le PC comme sur le téléphone.

## Sur le PC de l'atelier

![Tableau de bord sur ordinateur : des filtres (Tout 137, Contrôle technique 6, Usure 5, Entretien 57, Fiches ouvertes 0 en gris, À prévoir à l'atelier 69), la case « Masquer les véhicules en MàD », puis un tableau. Chaque ligne donne ce qu'il y a à faire et l'action en dessous, l'immatriculation et le modèle, le statut du véhicule et, en rouge, « Empêche la MàD ». La première ligne, grisée, concerne un véhicule à disposition qui revient le 18/12.](img/tableau-de-bord-garagiste-pc.png)

Une ligne par chose à faire. Dans chaque ligne :

- **Ce qu'il y a à faire**, en gras, et en dessous ce qu'il faut faire pour le régler ;
- le **véhicule** : son immatriculation ouvre sa fiche ;
- son **statut** : *Maintenance*, *Disponible* ou *A disposition*, avec la date de retour prévue s'il est prêté ;
- 🔒 **Empêche la MàD** : tant que ce point n'est pas réglé, le véhicule ne peut pas être mis à disposition (voir [Pourquoi un véhicule est bloqué](pourquoi-un-vehicule-est-bloque.md)).

### Dans quel ordre ?

1. D'abord ce qui **empêche la MàD**, puis les autres alertes, puis les travaux **à prévoir**.
2. Dans chaque groupe, **le plus en retard** en premier. Pour une échéance en kilomètres, l'application estime le nombre de jours avec les kilomètres parcourus par le véhicule ces 90 derniers jours. Sans relevés récents, la ligne passe après celles qui ont une date.
3. Puis par immatriculation.

### Filtrer

Les filtres en haut donnent le nombre de lignes de chaque type : **Contrôle technique**, **Usure**, **Entretien**, **Fiches ouvertes** et **À prévoir (à l'atelier)**. Un filtre à 0 est grisé. **Tout** remet la liste complète.

La case **Masquer les véhicules en MàD** retire les véhicules prêtés : je ne peux pas y toucher tout de suite. Leurs lignes sont grisées quand elles restent affichées. L'application se souvient de mon choix sur ce PC.

### À prévoir, seulement à l'atelier

![Le filtre « À prévoir (à l'atelier) » choisi : des lignes avec un drapeau gris, comme « Biellettes : noté « À prévoir » le 08/02/2023. » ou « Plaquettes de frein : usure 3/10 mesurée le 17/04/2025. », toutes sur des véhicules en maintenance.](img/tableau-de-bord-garagiste-a-prevoir.png)

Quand un véhicule est **en maintenance**, il est à l'atelier : c'est le moment de tout faire. La liste reprend alors aussi la section « À prévoir » de son onglet **Entretien** : travaux notés « À prévoir » dans une fiche, usure proche du seuil, échéance proche. Pour les véhicules au parc ou prêtés, ces travaux restent sur leur fiche.

### Rien à faire

Quand rien n'est en retard ni proche de l'échéance, la page le dit. Le détail de chaque véhicule reste sur sa fiche.

## Sur le téléphone

| Avec des véhicules ouverts | Première ouverture |
|---|---|
| ![Tableau de bord dans l'application installée sur téléphone : « Ouverts récemment », puis cinq véhicules, chacun avec son immatriculation, son modèle, « Consulté il y a quelques secondes », son statut et une flèche. En bas : Accueil, le bouton +, Véhicules et Compte.](img/tableau-de-bord-garagiste-telephone.png) | ![Le même écran sans véhicule : « Les véhicules que vous ouvrez sur ce téléphone s'afficheront ici. Pour commencer, touchez + en bas de l'écran. »](img/tableau-de-bord-garagiste-telephone-vide.png) |

Le téléphone sert à agir vite. Sous le bandeau **Reprendre**, **Ouverts récemment** montre les **5 derniers véhicules** dont j'ai ouvert la fiche sur ce téléphone, le plus récent en haut. Je touche une ligne pour rouvrir la fiche.

- Le statut est relu à chaque affichage. Sans réseau, les lignes s'affichent sans statut.
- Un véhicule archivé, ou qui n'est plus dans mes Actions, disparaît de la liste.
- La liste est propre à chaque personne et à chaque appareil : un collègue qui se connecte sur le même téléphone a la sienne.
- Pour un autre véhicule : le bouton **+** en bas de l'écran, ou **Véhicules**.

La liste des travaux n'est pas sur le téléphone : pour savoir ce qu'il y a à faire, c'est le PC de l'atelier.
