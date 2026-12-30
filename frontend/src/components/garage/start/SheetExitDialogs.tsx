import { Button, Modal, Stack, Text } from '@mantine/core'
import { IconPlayerPause, IconTrash } from '@tabler/icons-react'
import type { SheetExit } from '../../../hooks/garage/useSheetExit'
import { DeleteSheetConfirm, SheetContent } from './DeleteSheetConfirm'
import { SHEET_KINDS, SheetKind } from './sheetKinds'
import { NetworkErrorAlert } from '../../network/NetworkErrorAlert'

type Props = { exit: SheetExit; kind: SheetKind; imat: string; content: SheetContent }

/** Fenêtres de sortie d'une fiche en cours (story 5.6) : « Quitter la fiche ? » en touchant la croix, et la confirmation
 * de suppression. */
export function SheetExitDialogs({ exit, kind, imat, content }: Props) {
  return (
    <>
      <Modal
        opened={exit.view === 'leave'}
        onClose={exit.dismiss}
        centered
        radius="md"
        withCloseButton={false}
        closeOnEscape={!exit.isKeeping}
        closeOnClickOutside={!exit.isKeeping}
        title={<Text fw={700} fz={18}>Quitter la fiche ?</Text>}
      >
        <Stack gap="sm">
          {exit.error && <Text c="red.8" size="sm" role="alert">{exit.error}</Text>}
          <NetworkErrorAlert failure={exit.view === 'leave' ? exit.failure : null} pending={exit.isKeeping} />
          <Button size="md" mih={56} fullWidth leftSection={<IconPlayerPause size={20} />} loading={exit.isKeeping} onClick={() => void exit.keep()}>
            Garder pour plus tard
          </Button>
          {exit.canDelete && (
            <Button variant="default" c="red.8" mih={48} fullWidth leftSection={<IconTrash size={20} />} disabled={exit.isKeeping} onClick={exit.askDelete}>
              Supprimer {SHEET_KINDS[kind].the}
            </Button>
          )}
          <Button variant="default" mih={48} fullWidth disabled={exit.isKeeping} onClick={exit.dismiss}>Continuer la saisie</Button>
        </Stack>
      </Modal>
      <DeleteSheetConfirm
        opened={exit.view === 'delete'}
        kind={kind}
        imat={imat}
        content={content}
        author={exit.author}
        isDeleting={exit.isDeleting}
        error={exit.error}
        failure={exit.view === 'delete' ? exit.failure : null}
        onCancel={exit.dismiss}
        onConfirm={() => void exit.confirmDelete()}
      />
    </>
  )
}
