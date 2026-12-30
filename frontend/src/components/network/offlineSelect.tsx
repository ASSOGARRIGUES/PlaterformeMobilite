import { IconCloudQuestion, IconWifiOff } from '@tabler/icons-react'
import { networkWaitOf } from './NeedsNetwork'

export const OFFLINE_SEARCH_MESSAGE = 'Recherche impossible sans réseau. Votre saisie est gardée.'
/** Réseau présent, serveur muet ou injoignable (story 6.2) : on ne dit pas « sans réseau ». */
export const SERVER_SEARCH_MESSAGE = 'Recherche impossible : le serveur ne répond pas. Votre saisie est gardée.'

type QueryLike = { fetchStatus?: string; isError?: boolean; error?: unknown }

/** La liste d'une recherche n'a pas pu être lue : `offline` (en pause, ou échec sans réseau), `slow` (réseau présent, le
 * serveur ne répond pas), `false` sinon. */
export const isOfflineQuery = (query: QueryLike) => networkWaitOf(query)

/**
 * Liste à choisir sans réseau (story 6.2, N3-F) : jamais de chargement sans fin, un message court dans la liste ; les
 * résultats déjà lus restent proposés. À étaler sur le `Select`, avant les props de l'appelant.
 */
export function offlineSelectProps(query: QueryLike) {
  const wait = isOfflineQuery(query)
  if (wait === 'slow') {
    return { nothingFoundMessage: SERVER_SEARCH_MESSAGE, rightSection: <IconCloudQuestion size={16} aria-label="Serveur injoignable" color="var(--mantine-color-orange-7)" /> }
  }
  return wait
    ? { nothingFoundMessage: OFFLINE_SEARCH_MESSAGE, rightSection: <IconWifiOff size={16} aria-label="Hors ligne" color="var(--mantine-color-orange-7)" /> }
    : {}
}
