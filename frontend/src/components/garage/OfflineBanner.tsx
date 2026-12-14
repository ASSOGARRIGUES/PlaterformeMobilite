import { useEffect, useState } from 'react'
import { Alert } from '@mantine/core'
import { IconWifiOff } from '@tabler/icons-react'
import { PAGE_BAR_BOTTOM } from '../layout/PageBar'

/**
 * Bandeau « Hors ligne ».
 * - par défaut : en haut de la page, collé sous la barre au défilement (pages ordinaires) ;
 * - `inline` : dans le flux, pour les flows plein écran (steppers), où seul le contenu défile.
 */
export function OfflineBanner({ inline = false }: { inline?: boolean }) {
  const [isOffline, setIsOffline] = useState(!navigator.onLine)

  useEffect(() => {
    const goOffline = () => setIsOffline(true)
    const goOnline = () => setIsOffline(false)
    window.addEventListener('offline', goOffline)
    window.addEventListener('online', goOnline)
    return () => {
      window.removeEventListener('offline', goOffline)
      window.removeEventListener('online', goOnline)
    }
  }, [])

  if (!isOffline) return null

  return (
    <Alert
      icon={<IconWifiOff size={16} />}
      color="orange"
      bg={inline ? undefined : 'orange.1'}
      radius={inline ? 'md' : 0}
      mx={inline ? 'md' : undefined}
      mb="xs"
      style={inline ? { flexShrink: 0 } : { position: 'sticky', top: PAGE_BAR_BOTTOM, zIndex: 40 }}
    >
      Hors ligne — les saisies ne sont pas enregistrées tant que la connexion n'est pas revenue
    </Alert>
  )
}
