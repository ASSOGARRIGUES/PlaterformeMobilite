import { IconWifiOff } from '@tabler/icons-react'
import { isNetworkError } from '../../utils/networkError'

export const OFFLINE_SEARCH_MESSAGE = 'Recherche impossible sans réseau. Votre saisie est gardée.'

type QueryLike = { fetchStatus?: string; isError?: boolean; error?: unknown }

/** La liste d'une recherche n'a pas pu être lue faute de réseau (en pause, ou échec réseau). */
export const isOfflineQuery = (query: QueryLike) => query.fetchStatus === 'paused' || (!!query.isError && isNetworkError(query.error))

/**
 * Liste à choisir sans réseau (story 6.2, N3-F) : jamais de chargement sans fin, un message court dans la liste ; les
 * résultats déjà lus restent proposés. À étaler sur le `Select`, avant les props de l'appelant.
 */
export function offlineSelectProps(query: QueryLike) {
  return isOfflineQuery(query)
    ? { nothingFoundMessage: OFFLINE_SEARCH_MESSAGE, rightSection: <IconWifiOff size={16} aria-label="Hors ligne" color="var(--mantine-color-orange-7)" /> }
    : {}
}
