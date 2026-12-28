import { Box, Button, Stack, Text, Title } from '@mantine/core'
import { modals } from '@mantine/modals'
import { IconAlertTriangle, IconEye, IconTrash } from '@tabler/icons-react'
import { SyncFailure } from '../../../offline/types'

const TEXTS: Record<'sheet_validated' | 'sheet_expired' | 'sheet_deleted', { title: string; body: string }> = {
  sheet_validated: {
    title: 'Contrôle déjà validé',
    body: "Ce contrôle a été validé depuis un autre appareil. Vos dernières saisies n'ont pas été ajoutées.",
  },
  sheet_expired: {
    title: 'Contrôle expiré',
    body: "Il n'a pas été terminé dans les 24 h. Vos saisies sont encore sur ce téléphone.",
  },
  sheet_deleted: {
    title: 'Contrôle supprimé',
    body: 'Un collègue a supprimé ce contrôle. Vos saisies sont encore sur ce téléphone.',
  },
}

type Props = {
  failure: SyncFailure
  imat: string
  photoCount: number
  onReview: () => void
  onDrop: () => Promise<void>
  onSeeValidated?: () => void
}

/**
 * Envoi refusé pour de bon (E6) : validée ailleurs, expirée ou supprimée. Les saisies restent sur le téléphone tant que
 * le garagiste n'a pas décidé ; pas de « Réessayer » (D10). Supprimer n'efface que la copie du téléphone.
 */
export function OfflineRefusalScreen({ failure, imat, photoCount, onReview, onDrop, onSeeValidated }: Props) {
  const text = TEXTS[failure.code as keyof typeof TEXTS]
  const photos = photoCount ? ` et ${photoCount === 1 ? 'la photo' : `les ${photoCount} photos`}` : ''
  const confirmDrop = () =>
    modals.openConfirmModal({
      centered: true,
      withCloseButton: false,
      title: <Text fw={700} fz={18}>Supprimer mes saisies ?</Text>,
      children: (
        <Text>
          Les saisies{photos} du contrôle de{' '}
          <Text component="span" ff="monospace" fw={700} className="sentry-mask">{imat}</Text>{' '}
          seront effacées de ce téléphone. Cette action est définitive.
        </Text>
      ),
      labels: { confirm: 'Supprimer', cancel: 'Annuler' },
      confirmProps: { color: 'red', mih: 48 },
      cancelProps: { mih: 48 },
      onConfirm: () => void onDrop(),
    })
  return (
    <Stack align="center" justify="center" gap={14} px="lg" mih="60vh" ta="center">
      <Box w={84} h={84} bg="orange.0" c="orange.7" style={{ borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <IconAlertTriangle size={44} aria-hidden />
      </Box>
      <Title order={2}>{text.title}</Title>
      <Text maw={300}>{text.body}</Text>
      <Stack gap="sm" w="100%" maw={320} mt={8}>
        {failure.code === 'sheet_validated' && onSeeValidated && (
          <Button mih={48} onClick={onSeeValidated}>Voir le contrôle validé</Button>
        )}
        <Button mih={48} variant="default" leftSection={<IconEye size={18} />} onClick={onReview}>Relire mes saisies</Button>
        <Button mih={48} variant="default" c="red.8" leftSection={<IconTrash size={18} />} onClick={confirmDrop}>
          Supprimer mes saisies
        </Button>
      </Stack>
    </Stack>
  )
}
