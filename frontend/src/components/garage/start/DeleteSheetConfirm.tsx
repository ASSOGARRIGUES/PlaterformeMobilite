import { Button, Box, Group, Modal, Paper, Stack, Text } from '@mantine/core'
import { IconAlertTriangle, IconCalendar, IconPhoto, IconTool, IconTrash } from '@tabler/icons-react'
import { plural } from '../../../constants'
import { useOnlineStatus } from '../../../hooks/garage/useOnlineStatus'
import { SHEET_KINDS, SheetKind } from './sheetKinds'
import { NetworkErrorAlert } from '../../network/NetworkErrorAlert'
import { NetworkFailure } from '../../../utils/networkError'

type WithPhotos = { photos: unknown[] }

/** Ce qui sera perdu : les listes telles qu'elles sont à l'écran, photos pas encore envoyées comprises. */
export type SheetContent = { tasks?: WithPhotos[]; damages?: WithPhotos[]; operations?: WithPhotos[] }

/** Compteurs de la confirmation (story 5.6) ; seuls ceux qui ne sont pas nuls. */
export function sheetLosses({ tasks = [], damages = [], operations = [] }: SheetContent) {
  const photos = [...tasks, ...damages, ...operations].reduce((total, item) => total + item.photos.length, 0)
  return [
    { count: tasks.length, label: plural(tasks.length, 'tâche', 'tâches'), Icon: IconTool },
    { count: damages.length, label: plural(damages.length, 'dégât', 'dégâts'), Icon: IconAlertTriangle },
    { count: operations.length, label: plural(operations.length, 'opération à prévoir', 'opérations à prévoir'), Icon: IconCalendar },
    { count: photos, label: plural(photos, 'photo', 'photos'), Icon: IconPhoto },
  ].filter((loss) => loss.count > 0)
}

type Props = {
  opened: boolean
  kind: SheetKind
  imat: string
  content: SheetContent
  /** Prénom de l'auteur, si la fiche est celle d'un collègue. */
  author?: string
  isDeleting: boolean
  error?: string | null
  /** Échec réseau (story 6.2) : « Réponse non reçue » invite à réessayer, sans risque pour une suppression. */
  failure?: NetworkFailure | null
  onCancel: () => void
  onConfirm: () => void
}

/** « Supprimer l'intervention ? » / « Supprimer le contrôle ? » : confirmation avant de supprimer une fiche ouverte (irréversible). */
export function DeleteSheetConfirm({ opened, kind, imat, content, author, isDeleting, error, failure, onCancel, onConfirm }: Props) {
  const isOnline = useOnlineStatus()
  const losses = sheetLosses(content)
  const isInspection = kind === 'inspection'
  const plate = <b className="sentry-mask" style={{ whiteSpace: 'nowrap' }}>{imat}</b>
  const by = author ? `, ${isInspection ? 'commencé' : 'commencée'} par ${author},` : ''
  return (
    <Modal
      opened={opened}
      onClose={onCancel}
      centered
      radius="md"
      withCloseButton={false}
      closeOnEscape={!isDeleting}
      closeOnClickOutside={!isDeleting}
      title={
        <Group gap={12} wrap="nowrap">
          <Box w={44} h={44} bg="red.0" c="red.8" style={{ borderRadius: 12, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <IconTrash size={24} aria-hidden />
          </Box>
          <Text fw={700} fz={18}>Supprimer {SHEET_KINDS[kind].the} ?</Text>
        </Group>
      }
    >
      <Stack gap="md">
        {isInspection ? (
          <Text>Le contrôle sur {plate}{by} sera supprimé avec toutes ses saisies{losses.length > 0 ? ', dont :' : '.'}</Text>
        ) : losses.length > 0 ? (
          <Text>L&apos;intervention sur {plate}{by} sera supprimée avec tout son contenu :</Text>
        ) : (
          <Text>L&apos;intervention sur {plate}{by} est vide : aucune tâche, aucune photo.</Text>
        )}
        {losses.length > 0 && (
          <Group gap="xs">
            {losses.map(({ count, label, Icon }) => (
              <Paper key={label} withBorder bg="gray.0" radius="md" px="sm" py={8} style={{ flex: '1 1 40%' }}>
                <Group gap={8} wrap="nowrap">
                  <Icon size={22} aria-hidden style={{ flexShrink: 0 }} color="var(--mantine-color-dimmed)" />
                  <Text size="sm"><Text component="span" fw={700} fz={20}>{count}</Text> {label}</Text>
                </Group>
              </Paper>
            ))}
          </Group>
        )}
        <Text>Cette action est définitive.</Text>
        {!isOnline && <Text c="dimmed" size="sm">Hors ligne : la suppression sera possible au retour de la connexion.</Text>}
        {error && <Text c="red.8" size="sm" role="alert">{error}</Text>}
        <NetworkErrorAlert failure={failure} pending={isDeleting} unknownMessage="La suppression est peut-être passée. Réessayez." />
        <Group grow>
          <Button variant="default" mih={48} onClick={onCancel} disabled={isDeleting}>Annuler</Button>
          <Button color="red.8" mih={48} onClick={onConfirm} loading={isDeleting} disabled={!isOnline}>Supprimer</Button>
        </Group>
      </Stack>
    </Modal>
  )
}
