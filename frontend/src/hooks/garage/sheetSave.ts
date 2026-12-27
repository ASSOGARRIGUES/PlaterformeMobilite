import { useRef } from 'react'
import { errorStatus, isRetryableError } from './interventionStepperUtils'
import { networkFailure } from '../../utils/networkError'

/** Résultat de « Garder pour plus tard » (story 5.6) : tout est enregistré ; une saisie est refusée (l'erreur est sur la
 * fiche) ; l'envoi n'est pas parti, faute de réseau (`not_sent`) ; il est parti sans réponse et a peut-être été traité
 * (`unknown`, story 6.2 : recommencer pourrait créer un dégât ou une photo en double) ; le serveur a échoué (5xx) et
 * l'on peut réessayer ; ou l'utilisateur n'a plus le droit d'enregistrer. */
export type SaveResult = 'saved' | 'invalid' | 'not_sent' | 'unknown' | 'failed' | 'forbidden'

export function saveFailure(error: unknown): Exclude<SaveResult, 'saved'> {
  const network = networkFailure(error)
  if (network) return network
  if (isRetryableError(error)) return 'failed'
  return errorStatus(error) === 403 ? 'forbidden' : 'invalid'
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
