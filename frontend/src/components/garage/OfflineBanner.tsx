import { useEffect, useState } from 'react'
import { Alert } from '@mantine/core'
import { IconWifiOff } from '@tabler/icons-react'

/**
 * Bandeau « Hors ligne ».
 * - par défaut : fixé en haut de l'écran (pages ordinaires) ;
 * - `inline` : dans le flux, pour les flows plein écran (steppers), où un bandeau fixe recouvrirait le titre.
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
      radius={inline ? 'md' : 0}
      mx={inline ? 'md' : undefined}
      mb={inline ? 'xs' : undefined}
      style={inline ? { flexShrink: 0 } : { position: 'fixed', top: 'env(safe-area-inset-top)', left: 0, right: 0, zIndex: 9999 }}
    >
      Hors ligne — les saisies ne sont pas enregistrées tant que la connexion n'est pas revenue
    </Alert>
  )
}
