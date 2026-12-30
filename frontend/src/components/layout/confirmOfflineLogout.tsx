import { Button, Stack, Text } from '@mantine/core'
import { modals } from '@mantine/modals'

/**
 * Déconnexion sans réseau (story 6.2, N4-4) : elle marche, mais on prévient d'abord, sinon on se retrouve bloqué dehors.
 * Contrôles pas encore envoyés (story 6.1, E10) : on prévient aussi en ligne ; ils restent sur le téléphone et partiront
 * à la prochaine connexion du même compte.
 */
export function confirmOfflineLogout(logout: () => void, unsent = 0, offline = true) {
  const id = 'offline-logout'
  // E10 : le titre dit ce qui attend ; « vous » en gras : un collègue connecté ensuite ne verra pas ces saisies
  const title = unsent === 0 ? 'Vous déconnecter ?'
    : unsent === 1 ? "1 contrôle n'est pas encore envoyé" : `${unsent} contrôles ne sont pas encore envoyés`
  modals.open({
    modalId: id,
    centered: true,
    radius: 'md',
    withCloseButton: false,
    title: <Text fw={700} fz={18}>{title}</Text>,
    children: (
      <Stack gap="sm">
        {unsent > 0 && (
          <Text>
            {unsent === 1 ? 'Il reste' : 'Ils restent'} sur ce téléphone et {unsent === 1 ? 'partira' : 'partiront'} quand <b>vous</b> vous reconnecterez ici, avec le réseau.
          </Text>
        )}
        {offline && <Text>Sans réseau, vous ne pourrez pas vous reconnecter.</Text>}
        <Button size="md" mih={48} fullWidth data-autofocus onClick={() => modals.close(id)}>Rester connecté</Button>
        <Button variant="default" mih={48} fullWidth onClick={() => { modals.close(id); logout() }}>{unsent > 0 ? 'Me déconnecter quand même' : 'Me déconnecter'}</Button>
      </Stack>
    ),
  })
}
