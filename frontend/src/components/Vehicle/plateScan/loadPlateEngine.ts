import type { PlateEngine } from './plateEngine'

let loading: Promise<PlateEngine> | null = null

/** Caméra possible : sans elle, rien à lire. */
export const canScanPlates = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia

/** Sans réponse à temps, échec : un worker mort ne répond jamais, et n'en prévient pas. */
export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Lecture de plaque : pas de réponse du moteur')), ms) })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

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

/** Après une erreur pendant une lecture : le prochain chargement repart de zéro. Moteur planté (worker mort) : ce
 * chargement échoue aussi, seul un rechargement de la page répare. */
export const forgetPlateEngine = () => {
  loading?.then((engine) => engine.release()).catch(() => undefined)
  loading = null
}

/** Dès l'appui sur le +, pendant le choix de la tuile. */
export const preloadPlateEngine = () => {
  if (canScanPlates()) void loadPlateEngine().catch(() => undefined)
}
