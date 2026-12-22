import { Box, Button, Group, Modal, Stack, Text } from '@mantine/core'
import { IconTrash } from '@tabler/icons-react'

type Props = {
  opened: boolean
  imat: string
  /** Prénom de l'auteur, si la fiche est celle d'un collègue. */
  author?: string
  isAbandoning: boolean
  error?: string | null
  onCancel: () => void
  onConfirm: () => void
}

/** « Abandonner la fiche ? » : confirmation avant de supprimer un contrôle ouvert (irréversible). Sortie de l'ancienne
 * modale « Une fiche est déjà en cours » (story 9.1, D7). */
export function AbandonSheetConfirm({ opened, imat, author, isAbandoning, error, onCancel, onConfirm }: Props) {
  return (
    <Modal
      opened={opened}
      onClose={onCancel}
      centered
      radius="md"
      withCloseButton={false}
      closeOnEscape={!isAbandoning}
      closeOnClickOutside={!isAbandoning}
      title={
        <Group gap={12} wrap="nowrap">
          <Box w={44} h={44} bg="red.0" c="red.8" style={{ borderRadius: 12, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <IconTrash size={24} aria-hidden />
          </Box>
          <Text fw={700} fz={18}>Abandonner la fiche ?</Text>
        </Group>
      }
    >
      <Stack gap="md">
        <Text>
          Les saisies de la fiche <b className="sentry-mask">{imat}</b>{author ? `, commencée par ${author},` : ''} seront supprimées. Cette action est définitive.
        </Text>
        {error && <Text c="red" size="sm" role="alert">{error}</Text>}
        <Group grow>
          <Button variant="default" mih={48} onClick={onCancel} disabled={isAbandoning}>Annuler</Button>
          <Button color="red" mih={48} onClick={onConfirm} loading={isAbandoning}>Abandonner</Button>
        </Group>
      </Stack>
    </Modal>
  )
}
