import { useRef } from 'react'
import { errorStatus, isRetryableError } from './interventionStepperUtils'

/** Résultat de « Garder pour plus tard » (story 5.6) : tout est enregistré ; une saisie est refusée (l'erreur est sur la
 * fiche) ; ou l'envoi a échoué (réseau, serveur) et l'on peut réessayer ; ou l'utilisateur n'a plus le droit d'enregistrer. */
export type SaveResult = 'saved' | 'invalid' | 'failed' | 'forbidden'

export function saveFailure(error: unknown): Exclude<SaveResult, 'saved'> {
  if (isRetryableError(error)) return 'failed'
  return errorStatus(error) === 403 ? 'forbidden' : 'invalid'
}

/** Avant chaque envoi de « Garder » : hors ligne, React Query mettrait la requête en pause et l'écran attendrait sans fin. */
export function requireOnline() {
  if (!navigator.onLine) throw Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' })
}

type SheetQuery<T> = { data?: { data: T }; isFetchedAfterMount?: boolean; fetchStatus?: string }

/** Fiche lue depuis l'ouverture de l'écran. Celle du cache peut dater d'avant le dernier « Garder », et les saisies n'en sont
 * recopiées qu'une fois : on attend la relecture en cours (hors ligne, elle est en pause : le cache sert). Une fois rendue, la
 * fiche ne disparaît plus : au retour du réseau, l'écran serait vidé et la saisie recopiée depuis le serveur. */
export function useFreshSheet<T>(query: SheetQuery<T>): T | undefined {
  const served = useRef(false)
  const waiting = query.fetchStatus === 'fetching' && query.isFetchedAfterMount === false
  if (!waiting && query.data) served.current = true
  return served.current ? query.data?.data : undefined
}
