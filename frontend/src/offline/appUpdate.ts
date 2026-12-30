/**
 * Mise à jour de l'application (story 6.1, AC 18). Une nouvelle version du service worker attend (`registerType:
 * 'prompt'`) ; elle n'est activée (`SKIP_WAITING`) que si aucune fiche n'est ouverte (le service worker vérifie toutes
 * les fenêtres) et que rien n'attend d'être envoyé. **Aucun rechargement** : la page en cours continue, la nouvelle version sert la prochaine ouverture.
 * L'enregistrement du service worker reste celui du plugin (`registerSW.js`).
 */
import { countSendingSheets } from '../hooks/garage/offlineInspection'

const CHECK_MS = 60_000
const SHEET_PAGE = /^\/garage\/(inspection|intervention)\/\d+/

export function registerAppUpdate() {
  if (typeof navigator === 'undefined' || !navigator.serviceWorker) return
  const tryActivate = async () => {
    const registration = await navigator.serviceWorker.getRegistration()
    const waiting = registration?.waiting
    if (!waiting || SHEET_PAGE.test(window.location.pathname) || (await countSendingSheets()) > 0) return
    waiting.postMessage({ type: 'SKIP_WAITING' })
  }
  setInterval(() => void tryActivate().catch(() => undefined), CHECK_MS)
  void tryActivate().catch(() => undefined)
}
