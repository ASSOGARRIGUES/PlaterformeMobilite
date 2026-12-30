# Sans réseau

**Pour qui ?** Tout le monde.
**À quoi ça sert ?** Savoir ce que l'application fait quand le réseau coupe, et ce qui a été enregistré ou non.

## Le bandeau orange

Quand le réseau coupe, un bandeau orange s'affiche sous la barre du haut : **Hors ligne : consultation seulement**. Dans une intervention en cours, il dit **Hors ligne : enregistrez au retour du réseau** : ce que je tape reste à l'écran, mais rien ne part tant que le réseau n'est pas revenu. Dans un contrôle, il dit **Hors ligne : gardé sur le téléphone**.

Quand le réseau revient, il devient vert, **De retour en ligne**, puis disparaît. Les pages se mettent à jour toutes seules.

## Une page qui n'a jamais été ouverte

![Fiche d'un véhicule ouverte sans réseau. Sous la barre bleue, le bandeau orange « Hors ligne : consultation seulement ». Au milieu : une icône de wifi barré, « Cette page a besoin du réseau », « Elle s'affichera toute seule dès qu'il revient. » et le bouton « Retour à l'accueil ».](img/sans-reseau-page.png)

- La barre et le menu restent : je peux aller sur une autre page.
- Je n'ai rien à faire : la page s'affiche dès que le réseau revient.
- Si le réseau est là mais très lent, ou si le serveur ne répond pas, la page dit **Le chargement est long**, avec un bouton **Réessayer**. Elle ne dit jamais « a besoin du réseau » quand le réseau est là.

## Une page déjà ouverte

Les données déjà affichées restent. Une liste garde les résultats précédents et le dit. Sans réseau, les numéros de page sont grisés : je ne peux plus changer de page, et le numéro affiché est celui de la page que je vois.

![Liste des contrats sans réseau, recherche modifiée. Sous la recherche, en orange : « Sans réseau : résultats précédents. La liste se mettra à jour à son retour. » Le tableau montre toujours les contrats de la page 1, et la pagination en bas est grisée.](img/sans-reseau-liste.png)

Une liste à choisir (bénéficiaire, véhicule…) qui n'a pas encore été chargée dit **Recherche impossible sans réseau. Votre saisie est gardée.**

## Enregistrer sans réseau

Rien n'est mis de côté pour plus tard : un enregistrement part tout de suite, ou pas du tout. Ce que j'ai saisi reste à l'écran.

**Exception : le contrôle.** Il se saisit et se termine sans réseau ; tout est gardé sur le téléphone et part tout seul au retour du réseau. Voir [Je saisis un contrôle › Sans réseau](garage-saisir-un-controle.md#3-sans-réseau).

| Le message | Ce qui s'est passé | Ce que je fais |
|---|---|---|
| **Pas de réseau.** Rien n'a été enregistré. | L'envoi n'est pas parti. | Je réessaie quand le réseau revient. |
| **Réponse non reçue.** L'enregistrement est peut-être passé. | L'envoi est parti, la réponse s'est perdue. | Je **vérifie** (la liste des paiements, le contrat…) **avant** de recommencer, pour ne pas l'enregistrer deux fois. |
| **Envoi toujours en cours.** Ne fermez pas la page. | Le réseau est très lent. | J'attends. Si plus rien n'avance pendant 1 minute (ou au bout de 5 minutes en tout), l'application arrête d'attendre et affiche **Réponse non reçue**. |

Dans une fiche en cours, la croix ✕ pose toujours la question **Quitter la fiche ?** : **Garder pour plus tard** garde la fiche telle qu'elle est sur le serveur. **Supprimer** n'apparaît que si mes droits sont connus.

## Se connecter et se déconnecter

- **Se connecter** demande le réseau. Sans réseau, la page de connexion le dit et garde ce que j'ai tapé. Si le réseau est là mais que le serveur ne répond pas, elle dit **Serveur injoignable**.
- Une fois connecté, l'application s'ouvre même sans réseau : le menu et mes droits sont gardés sur l'appareil, 7 jours au plus.
- **Se déconnecter** sans réseau : l'application demande confirmation, car je ne pourrai pas me reconnecter avant le retour du réseau.
