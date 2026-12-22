import type { PlateEngine } from './plateEngine'

let loading: Promise<PlateEngine> | null = null

/** Caméra possible : sans elle, rien à lire. */
export const canScanPlates = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia

/** Moteur de lecture, une seule fois par visite (la promesse est gardée, pas le résultat : deux appels en parallèle ne
 * créent qu'un moteur). Un échec n'est pas gardé : l'appel suivant réessaie. */
export function loadPlateEngine(): Promise<PlateEngine> {
  if (!loading) {
    if (!navigator.onLine) return Promise.reject(new Error('offline'))
    const attempt = import('./plateEngine').then((module) => module.createPlateEngine())
    loading = attempt
    attempt.catch(() => { if (loading === attempt) loading = null })
  }
  return loading
}

/** Après une erreur pendant une lecture : le prochain chargement repart de zéro. */
export const forgetPlateEngine = () => { loading = null }

/** Dès l'appui sur le +, pendant le choix de la tuile. */
export const preloadPlateEngine = () => {
  if (canScanPlates()) void loadPlateEngine().catch(() => undefined)
}
