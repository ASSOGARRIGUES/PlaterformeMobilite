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

## 2. Sur ordinateur : la cloche

La cloche, en haut de l'écran, affiche le nombre de notifications **non lues**. Je clique dessus pour ouvrir la liste.

![Cloche ouverte sur ordinateur : trois notifications non lues sur fond bleu, avec les liens vers le véhicule et le contrat.](img/notifications-cloche.png)

- La plus récente est en haut. Les non lues sont sur **fond bleu**, avec un point.
- La liste réunit **toutes mes Actions**. Une notification d'une autre Action porte son nom (ici « En Chemin »).
- **Véhicule** et **Contrat** ouvrent la page et marquent la notification comme lue. Si elle vient d'une autre Action, l'application **change d'Action** pour l'ouvrir.
- Cliquer sur le **message** le marque comme lu, sans quitter la page. **Tout marquer comme lu** fait de même pour toute la liste.

Le nombre se met à jour toutes les 5 minutes et quand je reviens sur la fenêtre.

## 3. Sur téléphone : dans « Compte »

| Le menu « Compte » | La liste |
|---|---|
| ![Menu Compte ouvert : ligne Notifications avec 3 non lues, et le même nombre sur l'icône Compte.](img/notifications-compte-mobile.png) | ![Liste des notifications en plein écran sur téléphone, avec un lien vers chaque véhicule.](img/notifications-liste-mobile.png) |
| Le nombre de non lues s'affiche sur **Compte**. Je touche **Compte**, puis **Notifications**. | La liste s'ouvre en plein écran. **Tout lu** marque tout comme lu, la flèche ferme la liste. |

Un garagiste n'a pas de lien **Contrat** : il n'a pas accès aux contrats.

## 4. Par e-mail

Chaque notification part aussi par e-mail, avec le même message et les liens vers le véhicule et le contrat. Si le véhicule est dans une autre de mes Actions, le lien **change d'Action** avant d'ouvrir la page. Si le serveur d'e-mails est en panne, la notification reste visible dans l'application et l'e-mail est renvoyé à la vérification suivante, pendant 48 heures.

## 5. Régler ou arrêter les e-mails (administrateurs)

Dans l'administration :

| Je veux… | Où |
|---|---|
| Espacer les rappels | **Configuration de maintenance**, « Ct reminder interval days » : 1 = chaque jour, 3 = tous les 3 jours, **0 = aucun rappel** |
| Couper **tous** les e-mails de notification | **Configuration de maintenance**, décocher « Notification emails enabled ». Les notifications dans l'application continuent. Ce qui n'est pas parti pendant la coupure **ne partira pas** à la réactivation. |
| Arrêter les rappels d'**un seul véhicule** | **Notifications** : cocher une notification de ce véhicule (CT immobilisant ou rappel), puis l'action **Annuler les e-mails et les rappels** (superutilisateur). Les rappels de ce CT et de ce contrat s'arrêtent pour tout le monde ; les autres véhicules ne changent pas. |
