import { Group, Text } from '@mantine/core'
import { IconAlertTriangle, IconCloudCheck, IconCloudUpload, IconDeviceMobileCheck } from '@tabler/icons-react'

/** Story 6.1 : « Enregistré » = reçu par le serveur ; « Non synchronisé » = gardé sur le téléphone, pas encore envoyé. */
export type SaveState = 'saved' | 'pending' | 'sending' | 'error'

const STATES = {
  saved: { Icon: IconCloudCheck, color: 'teal-7', label: 'Enregistré' },
  pending: { Icon: IconDeviceMobileCheck, color: 'orange-7', label: 'Non synchronisé' },
  sending: { Icon: IconCloudUpload, color: 'blue-7', label: 'Envoi…' },
  error: { Icon: IconAlertTriangle, color: 'red-7', label: 'À corriger' },
} as const

/** Jamais « Enregistré » pour une saisie qui n'est pas sur le serveur (E1, E3). */
export function SaveStatus({ state }: { state: SaveState }) {
  const { Icon, color, label } = STATES[state]
  return (
    <Group gap={4} wrap="nowrap" role="status" style={{ flexShrink: 0 }}>
      <Icon size={15} color={`var(--mantine-color-${color})`} aria-hidden />
      <Text fz={11.5} fw={600} c="dimmed" style={{ whiteSpace: 'nowrap' }}>
        {label}
      </Text>
    </Group>
  )
}
