import { Button, Group, Text } from '@mantine/core'
import { createNotificationsStore, notifications } from '@mantine/notifications'
import { IconCircleCheck } from '@tabler/icons-react'
import { SHEET_KINDS, SheetKind } from './sheetKinds'

/** Store à part pour « Contrôle commencé · Annuler » (story 9.1, R7) : affiché en haut, il ne couvre pas les boutons collés
 * en bas de la fiche ; les autres notifications gardent leur place (`<Notifications>` global, en bas à droite). */
export const startedNotificationsStore = createNotificationsStore()

type Started = { kind: SheetKind; id: number; imat: string; onUndo: () => void }

// Un seul « commencé » à la fois, lié à sa fiche : il disparaît dès qu'on la quitte (« Annuler » ailleurs supprimerait une
// fiche que l'utilisateur a gardée). Un seul « gardé » à la fois aussi. Ids uniques : Mantine ignore un `show` dont l'id
// est déjà affiché.
let started: { id: string; path: string } | null = null
let keptId: string | null = null

const hideStarted = () => {
  if (started) notifications.hide(started.id, startedNotificationsStore)
  started = null
}

/** Message lancé après la navigation vers la fiche créée : il porte tout ce qu'il faut pour « Annuler » (la vue est démontée). */
export function showStartedNotification({ kind, id: sheetId, imat, onUndo }: Started) {
  hideStarted()
  const id = `sheet-started-${kind}-${sheetId}`
  started = { id, path: `${SHEET_KINDS[kind].route}/${sheetId}` }
  notifications.show(
    {
      id,
      autoClose: 6000,
      withCloseButton: false,
      color: SHEET_KINDS[kind].mantineColor,
      icon: <IconCircleCheck size={22} aria-hidden />,
      message: (
        <Group gap="xs" wrap="nowrap" justify="space-between">
          <Text size="sm" role="status">
            {SHEET_KINDS[kind].started} : <b className="sentry-mask" style={{ whiteSpace: 'nowrap' }}>{imat}</b>
          </Text>
          <Button
            variant="subtle"
            mih={44}
            px={8}
            style={{ flexShrink: 0 }}
            onClick={() => {
              hideStarted()
              onUndo()
            }}
          >
            Annuler
          </Button>
        </Group>
      ),
    },
    startedNotificationsStore,
  )
}

/** « Contrôle gardé » : la fiche a été fermée par la croix de la barre, elle reste ouverte et se reprend plus tard
 * (story 9.1, revue de Simon du 22/12). Même place que « commencé », en haut. */
export function showKeptNotification(kind: SheetKind, imat: string) {
  hideStarted()
  if (keptId) notifications.hide(keptId, startedNotificationsStore)
  keptId = notifications.show(
    {
      autoClose: 4000,
      color: SHEET_KINDS[kind].mantineColor,
      icon: <IconCircleCheck size={22} aria-hidden />,
      message: (
        <Text size="sm" role="status">
          <b>{SHEET_KINDS[kind].kept} : <span className="sentry-mask" style={{ whiteSpace: 'nowrap' }}>{imat}</span></b>
          <br />
          {SHEET_KINDS[kind].keptHint}
        </Text>
      ),
    },
    startedNotificationsStore,
  )
}

/** Retire « commencé » si l'on n'est plus sur sa fiche (appelé à chaque changement de page). */
export function hideStartedIfLeft(pathname: string) {
  if (started && pathname !== started.path) hideStarted()
}
