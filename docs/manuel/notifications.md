# Les notifications

**Pour qui ?** Les **référents**, les **garagistes** et les **responsables référents** ; la dernière partie concerne les **administrateurs**.
**À quoi ça sert ?** Être prévenu, dans l'application et par e-mail, quand un véhicule devient dangereux ou que son contrôle technique (CT) arrive à échéance.

## 1. Qui est prévenu, et de quoi

| Ce qui arrive | Référent du contrat | Garagistes | Responsables référents |
|---|:-:|:-:|:-:|
| Le CT d'un véhicule loué **expire bientôt** (14 jours par défaut) | ✅ | — | — |
| Le CT d'un véhicule loué **n'est plus valable** : il ne peut plus circuler | ✅ | ✅ | ✅ |
| **Rappel** chaque jour : ce véhicule n'est toujours pas rentré | ✅ | — | ✅ |
| Une **contre-visite** est à faire dans 14 jours ou moins | — | ✅ | ✅ |
| Le délai de 2 mois de la **contre-visite** est dépassé | — | ✅ | ✅ |
| Une fiche validée trouve un **problème bloquant** sur un véhicule loué | ✅ | ✅ | — |
| Un véhicule passe **en maintenance à son retour** | ✅ | ✅ | — |

- Les garagistes et les responsables référents sont prévenus pour les véhicules de **leurs Actions**.
- Pour un véhicule marqué loué **sans contrat en cours**, seuls les garagistes sont prévenus.
- Un **renouvellement** n'est pas un retour : il n'envoie rien.
- Je ne suis **pas prévenu de ce que je viens de faire** : le garagiste qui valide la fiche, ou le référent qui clôture le contrat, ne reçoit rien.
- Les messages ne contiennent **jamais le nom du bénéficiaire**.

Les échéances de CT et de contre-visite sont vérifiées **une fois par jour**. Les deux dernières lignes du tableau partent tout de suite.

## 2. Quand une notification disparaît

La liste ne montre que **ce qui reste à voir**. Une notification en sort dans deux cas :

- **je l'ai lue** ;
- **le problème est réglé** : elle disparaît toute seule, pour tout le monde, même sans avoir été lue.

| Notification | Réglée quand… |
|---|---|
| CT bientôt expiré, CT non valable et ses rappels | le véhicule est rentré, ou un CT valable est enregistré |
| Contre-visite | la contre-visite ou un nouveau CT est enregistré |
| Problème bloquant | le véhicule est rentré, ou plus rien ne le bloque. Si la clôture est **annulée**, elle revient, sans nouvel e-mail |
| Passage en maintenance au retour | le véhicule n'est plus en maintenance |

⚠️ Une notification lue ne revient pas tant que le problème dure. Elle revient seulement si le problème a été réglé, puis réapparaît (par exemple un CT saisi par erreur, puis corrigé). Seul un CT non valable est **rappelé**. Pour le reste, l'état du véhicule se voit sur sa fiche et dans le garage.

## 3. Sur ordinateur : la cloche

La cloche, à droite de [la barre du haut](la-barre-du-haut.md), affiche le nombre de notifications à voir. Elle devient **rouge et clignote** s'il y a une alerte critique. Je clique dessus pour ouvrir la liste.

![Cloche rouge ouverte sur ordinateur : une alerte « Interdit de circuler » sur fond rouge en tête, puis deux notifications ordinaires.](img/notifications-cloche.png)

- 🟥 **Fond rouge, « Interdit de circuler »** : un véhicule **loué** n'a plus de CT valable. Il faut le faire revenir **tout de suite**. Ces alertes restent toujours en haut.
- Les autres suivent, la plus récente en premier.
- La liste réunit **toutes mes Actions**. Une notification d'une autre Action porte son nom (ici « En Chemin »).
- **Véhicule** et **Contrat** ouvrent la page et marquent la notification comme lue. Si elle vient d'une autre Action, l'application **change d'Action** pour l'ouvrir. Il n'y a pas de lien si je n'ai pas accès à cette Action (véhicule transféré).
- Le bouton **✓** marque la notification comme lue, sans quitter la page. **Tout marquer comme lu** fait de même pour toute la liste.

Le nombre se met à jour après chacune de mes actions, toutes les 5 minutes et quand je reviens sur la fenêtre.

## 4. Sur téléphone : dans « Compte »

| Le menu « Compte » | La liste |
|---|---|
| ![Menu Compte ouvert : ligne Notifications avec 3 notifications à voir, en rouge, et le même nombre sur l'icône Compte.](img/notifications-compte-mobile.png) | ![Liste des notifications en plein écran sur téléphone : l'alerte « Interdit de circuler » en rouge, en tête.](img/notifications-liste-mobile.png) |
| Le nombre s'affiche sur **Compte**, en rouge s'il y a une alerte critique. Je touche **Compte**, puis **Notifications**. | La liste s'ouvre en plein écran. **Tout lu** marque tout comme lu, la flèche ferme la liste. |

Dans le **navigateur** du téléphone, il n'y a pas de barre en bas : le nombre s'affiche sur mes **initiales**, en haut à droite. Je les touche, puis **Notifications**.

Un garagiste n'a pas de lien **Contrat** : il n'a pas accès aux contrats.

## 5. Par e-mail

Chaque notification part aussi par e-mail, avec le même message, un lien vers le véhicule et, pour ceux qui ont accès aux contrats, un lien vers le contrat. L'objet commence par « Mobilité - », et par « Mobilité - **URGENT** - » pour une alerte critique. Si le véhicule est dans une autre de mes Actions, le lien **change d'Action** avant d'ouvrir la page. Si le serveur d'e-mails est en panne ou trop lent, la notification reste visible dans l'application et l'e-mail est renvoyé à la vérification suivante, pendant 48 heures, sauf si le problème est réglé entre-temps.

## 6. Régler ou arrêter les e-mails (administrateurs)

Dans l'administration, la liste **Notifications** garde tout l'historique, avec les dates « lue le » et « réglée le ».

| Je veux… | Où |
|---|---|
| Espacer les rappels | **Configuration de maintenance**, « Ct reminder interval days » : 1 = chaque jour, 3 = tous les 3 jours, **0 = aucun rappel** |
| Couper **tous** les e-mails de notification | **Configuration des notifications**, décocher « Envoyer les e-mails ». Les notifications dans l'application continuent. Ce qui n'est pas parti pendant la coupure **ne partira pas** à la réactivation. |
| Arrêter les rappels d'**un seul véhicule** | **Notifications** : cocher une notification de ce véhicule (CT immobilisant ou rappel), puis l'action **Annuler les e-mails et les rappels** (superutilisateur). Les rappels de ce CT et de ce contrat s'arrêtent pour tout le monde ; les autres véhicules ne changent pas. |
