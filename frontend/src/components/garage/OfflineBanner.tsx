import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { Group, Text } from '@mantine/core'
import { IconWifi, IconWifiOff } from '@tabler/icons-react'
import { useOnlineStatus } from '../../hooks/garage/useOnlineStatus'

/** Hauteur fixe du bandeau (une ligne) : retirée de la hauteur des pages et ajoutée aux éléments collés sous la barre. */
export const OFFLINE_BANNER_HEIGHT = 36
/** « De retour en ligne » reste affiché ce temps, puis le bandeau disparaît (N2-2). */
export const BACK_ONLINE_MS = 3000

/** Hors ligne, de retour en ligne depuis moins de 3 s, ou en ligne. */
export function useBannerState(): 'offline' | 'back' | 'online' {
  const online = useOnlineStatus()
  const wasOffline = useRef(!online)
  const [back, setBack] = useState(false)
  useEffect(() => {
    if (!online) {
      wasOffline.current = true
      setBack(false)
      return
    }
    if (!wasOffline.current) return
    wasOffline.current = false
    setBack(true)
    const timer = setTimeout(() => setBack(false), BACK_ONLINE_MS)
    return () => clearTimeout(timer)
  }, [online])
  return !online ? 'offline' : back ? 'back' : 'online'
}

/** Une page qui montre le bandeau dans son flux (fiche en cours) le dit au layout, qui n'affiche pas le sien. */
export const InlineBannerContext = createContext<(inline: boolean) => void>(() => undefined)

type Props = {
  /** Dans le flux, pour les fiches en cours (steppers), où seul le contenu défile. Sinon collé sous la barre. */
  inline?: boolean
  message?: string
}

/** Bandeau « Hors ligne » (story 6.2, N2) : une ligne, sans rien recouvrir ; « De retour en ligne » pendant 3 s. */
export function OfflineBanner({ inline = false, message = 'Hors ligne : consultation seulement' }: Props) {
  const state = useBannerState()
  const declareInline = useContext(InlineBannerContext)
  useEffect(() => {
    if (!inline) return
    declareInline(true)
    return () => declareInline(false)
  }, [inline, declareInline])

  if (state === 'online') return null
  const back = state === 'back'
  return (
    <Group
      role="status"
      gap={8}
      wrap="nowrap"
      px="md"
      bg={back ? 'teal.0' : 'orange.0'}
      c={back ? 'teal.9' : 'orange.9'}
      style={{
        // En pixels, comme --offline-banner-height du layout
        height: OFFLINE_BANNER_HEIGHT,
        flexShrink: 0,
        borderBottom: `1px solid var(--mantine-color-${back ? 'teal' : 'orange'}-2)`,
        ...(inline ? {} : { position: 'sticky', top: 'var(--page-bar-height, 0px)', zIndex: 40 }),
      }}
    >
      {back ? <IconWifi size={18} aria-hidden style={{ flexShrink: 0 }} /> : <IconWifiOff size={18} aria-hidden style={{ flexShrink: 0 }} />}
      <Text size="sm" fw={600} truncate>{back ? 'De retour en ligne' : message}</Text>
    </Group>
  )
}
