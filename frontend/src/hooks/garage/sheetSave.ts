import { useRef } from 'react'
import { errorStatus, isRetryableError } from './interventionStepperUtils'
import { networkFailure } from '../../utils/networkError'

/** Résultat de « Garder pour plus tard » (story 5.6) : tout est enregistré ; une saisie est refusée (l'erreur est sur la
 * fiche) ; l'envoi n'est pas parti, faute de réseau (`not_sent`) ; il est parti sans réponse et a peut-être été traité
 * (`unknown`, story 6.2 : recommencer pourrait créer un dégât ou une photo en double) ; le serveur a échoué (5xx) et
 * l'on peut réessayer ; ou l'utilisateur n'a plus le droit d'enregistrer. */
export type SaveResult = 'saved' | 'invalid' | 'not_sent' | 'partial' | 'unknown' | 'failed' | 'forbidden'

/**
 * `requests` : envois partis l'un après l'autre, celui qui a échoué compris. Un refus `not_sent` après au moins un envoi
 * réussi est `partial` : une partie est enregistrée, on ne dit pas « rien n'a été enregistré ». Recommencer est sans risque :
 * ce qui est passé a déjà son identifiant et n'est pas renvoyé.
 */
export function saveFailure(error: unknown, requests = 0): Exclude<SaveResult, 'saved'> {
  const network = networkFailure(error)
  if (network === 'not_sent' && requests > 1) return 'partial'
  if (network) return network
  if (isRetryableError(error)) return 'failed'
  return errorStatus(error) === 403 ? 'forbidden' : 'invalid'
}

type SheetQuery<T> = { data?: { data: T }; isFetchedAfterMount?: boolean; fetchStatus?: string; isError?: boolean }

/** Fiche lue depuis l'ouverture de l'écran. Celle du cache peut dater d'avant le dernier « Garder », et les saisies n'en sont
 * recopiées qu'une fois : on attend la relecture en cours (hors ligne, elle est en pause : le cache sert). Une fois rendue, la
 * fiche ne disparaît plus : au retour du réseau, l'écran serait vidé et la saisie recopiée depuis le serveur.
 *
 * `fromServer` (intervention, décision de Simon du 2026-12-30) : en ligne, seule une relecture réussie depuis l'ouverture
 * ouvre la fiche, jamais le cache après un échec ou une relecture coupée (« Réessayer ») : ses champs n'ont pas d'heure
 * d'écriture, un « Garder » écraserait une version plus récente. Hors ligne, le cache sert toujours (story 6.3). */
export function useFreshSheet<T>(query: SheetQuery<T>, { fromServer = false } = {}): T | undefined {
  const served = useRef(false)
  const ready = fromServer
    ? query.fetchStatus === 'paused' || (query.isFetchedAfterMount !== false && !query.isError && query.fetchStatus !== 'fetching')
    : !(query.fetchStatus === 'fetching' && query.isFetchedAfterMount === false)
  if (ready && query.data) served.current = true
  return served.current ? query.data?.data : undefined
}
