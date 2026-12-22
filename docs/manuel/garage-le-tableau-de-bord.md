# Le tableau de bord du garagiste

**Pour qui ?** Les garagistes (groupe « Garagiste »).
**À quoi ça sert ?** Sur le PC de l'atelier : savoir ce qu'il y a à faire au garage. Sur le téléphone : reprendre une fiche ou rouvrir vite un véhicule.

C'est ma page d'accueil : je la trouve en ouvrant l'application, avec **Tableau de bord** dans le menu, ou avec **Accueil** en bas de l'écran du téléphone. Pour retrouver un véhicule par sa plaque, voir [La liste des véhicules](la-liste-des-vehicules.md). Il n'y a aucun bouton pour créer une intervention : un clic sur un véhicule ouvre **sa fiche**, et c'est depuis la fiche que je travaille.

Si une fiche d'intervention ou de contrôle que j'ai commencée est encore ouverte, un bandeau **Reprendre** s'affiche en haut, sur le PC comme sur le téléphone.

## Sur le PC de l'atelier

![Tableau de bord sur ordinateur : des filtres (Tout 137, Contrôle technique 6, Usure 5, Entretien 57, Fiches ouvertes 0 en gris, À prévoir à l'atelier 69), la case « Masquer les véhicules en MàD », puis un tableau avec une ligne par véhicule. À gauche l'immatriculation, le modèle et le statut, au milieu les travaux à faire, à droite les travaux à prévoir. Les trois premières lignes, sur fond rouge, sont des véhicules en MàD malgré un blocage.](img/tableau-de-bord-garagiste-pc.png)

Une ligne par véhicule. Dans chaque ligne :

- le **véhicule** : immatriculation, modèle et **statut** (*Maintenance*, *Disponible* ou *A disposition*, avec la date de retour prévue s'il est prêté) ;
- **À faire** : ses travaux en retard ou proches de l'échéance, avec l'essentiel à côté (« en retard de 97 km, depuis le 24/11/2023 », « usure 2/10 »). Le détail est sur la fiche ;
- **À prévoir, à l'atelier** : ce que je peux faire en plus tant que le véhicule est là.

**Empêche la MàD**, sous le véhicule : tant que les travaux en rouge ne sont pas réglés, le véhicule ne peut pas être mis à disposition (voir [Pourquoi un véhicule est bloqué](pourquoi-un-vehicule-est-bloque.md)). Avec le filtre **À prévoir**, la mention disparaît : ces travaux-là ne bloquent rien.

**Fond rouge, « En MàD malgré un blocage »** : le véhicule est prêté alors qu'il ne devrait pas l'être. Ces véhicules sont toujours en haut.

Un clic n'importe où sur la ligne ouvre la fiche du véhicule : sur l'onglet **Contrôle technique** si c'est le premier travail affiché, sinon sur l'onglet **Entretien**.

### Dans quel ordre ?

1. Les véhicules **en MàD malgré un blocage**, puis ceux qu'un point **empêche** d'être mis à disposition, puis les autres alertes, puis ceux qui n'ont que des travaux **à prévoir**.
2. Dans chaque groupe, le véhicule qui a le travail **le plus en retard** en premier. Pour une échéance en kilomètres, l'application estime le nombre de jours avec les kilomètres parcourus par le véhicule ces 90 derniers jours. Sans relevés récents, le travail passe après ceux qui ont une date.
3. Puis par immatriculation.

Les travaux d'un même véhicule suivent le même ordre.

### Filtrer

Les filtres en haut donnent le nombre de travaux de chaque type : **Contrôle technique**, **Usure**, **Entretien**, **Fiches ouvertes** et **À prévoir (à l'atelier)**. Un filtre à 0 est grisé. **Tout** remet la liste complète.

La case **Masquer les véhicules en MàD** retire les véhicules prêtés : je ne peux pas y toucher tout de suite. L'application se souvient de mon choix sur ce PC.

### À prévoir, seulement à l'atelier

![Le filtre « À prévoir (à l'atelier) » choisi : une ligne par véhicule en maintenance, avec ses travaux à prévoir, comme « Biellettes, noté le 08/02/2023 » ou « Plaquettes de frein, usure 3/10 ».](img/tableau-de-bord-garagiste-a-prevoir.png)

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
