import { Box } from '@mantine/core'
import { IconClock } from '@tabler/icons-react'

/** Petite horloge sur une photo pas encore reçue par le serveur (story 6.1, E1-A). */
export function PendingPhotoMark() {
  return (
    <Box
      pos="absolute"
      left={4}
      bottom={4}
      w={22}
      h={22}
      bg="rgba(0, 0, 0, .6)"
      c="white"
      role="img"
      aria-label="Photo pas encore envoyée"
      style={{ borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}
    >
      <IconClock size={14} aria-hidden />
    </Box>
  )
}
