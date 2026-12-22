import { CSSProperties, ReactNode } from 'react'
import { Box, Group, Loader, Text } from '@mantine/core'
import { IconCircleCheck, IconFocus2, IconZoomIn } from '@tabler/icons-react'
import type { PlateScanStatus } from '../../../hooks/vehicle/usePlateScan'
import { AIM_CENTER } from './plateReading'

/** Fond sombre opaque derrière le texte posé sur l'image (contraste 4,5:1 quelle que soit l'image). */
export const ON_IMAGE = 'rgba(10, 14, 20, .78)'

/** Quatre coins autour de `children`, affichés ou non, pour que le contenu reste le même élément. */
export const Aim = ({ color, children, size, corners = true }: { color: string; children?: ReactNode; size?: { w: number; h: number }; corners?: boolean }) => {
  const corner = (top: boolean, left: boolean): CSSProperties => ({
    position: 'absolute',
    width: 26,
    height: 26,
    [top ? 'top' : 'bottom']: 0,
    [left ? 'left' : 'right']: 0,
    borderColor: color,
    borderStyle: 'solid',
    borderWidth: 0,
    [`border${top ? 'Top' : 'Bottom'}Width`]: 4,
    [`border${left ? 'Left' : 'Right'}Width`]: 4,
    [`border${top ? 'Top' : 'Bottom'}${left ? 'Left' : 'Right'}Radius`]: 8,
  })
  return (
    <Box p={corners ? 18 : 0} {...size} style={{ position: 'relative' }}>
      {corners && (
        <>
          <span style={corner(true, true)} aria-hidden />
          <span style={corner(true, false)} aria-hidden />
          <span style={corner(false, true)} aria-hidden />
          <span style={corner(false, false)} aria-hidden />
        </>
      )}
      {children}
    </Box>
  )
}

const ORANGE = 'var(--mantine-color-orange-4)'
const GREEN = 'var(--mantine-color-green-4)'
const MESSAGES = {
  loading: { text: 'Préparation de la lecture…', color: 'white', icon: <Loader size={18} color="white" /> },
  aiming: { text: 'Visez la plaque', color: 'white', icon: <IconFocus2 size={21} aria-hidden /> },
  unsure: { text: 'Rapprochez-vous', color: ORANGE, icon: <IconZoomIn size={21} color={ORANGE} aria-hidden /> },
  read: { text: 'Plaque lue', color: GREEN, icon: <IconCircleCheck size={21} color={GREEN} aria-hidden /> },
}

/** Viseur (story 9.3), voitures et deux-roues, et son message dessous. Sans `status` (pas de caméra) : les coins seuls. */
export const Viewfinder = ({ status }: { status?: Exclude<PlateScanStatus, 'unavailable'> }) => {
  const message = status && MESSAGES[status]
  return (
    // Le message est hors du flux : le viseur reste centré sur la zone lue
    <Box style={{ position: 'absolute', left: '50%', top: `${AIM_CENTER * 100}%`, transform: 'translate(-50%, -50%)', zIndex: 2 }}>
      <Aim color={message?.color ?? 'var(--mantine-color-gray-4)'} size={{ w: 280, h: 140 }} />
      <Box role="status" style={{ position: 'absolute', top: 'calc(100% + 12px)', left: 0, right: 0, display: 'flex', justifyContent: 'center' }}>
        {message && (
          <Group gap={8} wrap="nowrap" bg={ON_IMAGE} c="white" px={14} py={8} style={{ borderRadius: 20 }}>
            {message.icon}
            <Text fz={15} fw={600} inherit>{message.text}</Text>
          </Group>
        )}
      </Box>
    </Box>
  )
}
