import { Button, Stack, Text } from '@mantine/core'
import { modals } from '@mantine/modals'

/** Déconnexion sans réseau (story 6.2, N4-4) : elle marche, mais on prévient d'abord, sinon on se retrouve bloqué dehors. */
export function confirmOfflineLogout(logout: () => void) {
  const id = 'offline-logout'
  modals.open({
    modalId: id,
    centered: true,
    radius: 'md',
    withCloseButton: false,
    title: <Text fw={700} fz={18}>Vous déconnecter ?</Text>,
    children: (
      <Stack gap="sm">
        <Text>Sans réseau, vous ne pourrez pas vous reconnecter.</Text>
        <Button size="md" mih={48} fullWidth data-autofocus onClick={() => modals.close(id)}>Rester connecté</Button>
        <Button variant="default" mih={48} fullWidth onClick={() => { modals.close(id); logout() }}>Me déconnecter</Button>
      </Stack>
    ),
  })
}
