import { useEffect } from 'react'
import useAccessControl from '../../hooks/useAccessControl'
import { requestSync, writeSyncSession } from '../../hooks/garage/offlineInspection'

/** Nouvel essai tant que l'appli est ouverte : un envoi en échec réseau ne doit pas attendre la prochaine saisie. */
export const SYNC_RETRY_MS = 30_000

/**
 * Envoi des contrôles gardés sur le téléphone (story 6.1), monté une fois dans le cadre. Envoie au démarrage, au retour du
 * réseau, quand l'appli revient au premier plan, et toutes les 30 s ; rien n'est affiché ici.
 */
export function OfflineSync() {
  const { isAuthorized } = useAccessControl()
  const enabled = !!isAuthorized('garage.manage_inspection')

  useEffect(() => {
    if (!enabled) return
    const sync = () => void requestSync()
    void writeSyncSession().catch(() => undefined).then(sync)
    const visible = () => document.visibilityState === 'visible' && sync()
    window.addEventListener('online', sync)
    document.addEventListener('visibilitychange', visible)
    const timer = setInterval(() => navigator.onLine && sync(), SYNC_RETRY_MS)
    return () => {
      window.removeEventListener('online', sync)
      document.removeEventListener('visibilitychange', visible)
      clearInterval(timer)
    }
  }, [enabled])

  return null
}
