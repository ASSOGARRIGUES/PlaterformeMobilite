import { useRef } from 'react'
import { MantineStyleProp } from '@mantine/core'
import { useOnlineStatus } from '../../hooks/garage/useOnlineStatus'

type QueryLike = { data?: unknown; isPreviousData?: boolean }

const GREYED: MantineStyleProp = { opacity: 0.5, pointerEvents: 'none' }

/**
 * Pagination d'un tableau sans réseau (story 6.2, décision de Simon du 2026-12-30) : on ne change plus de page, la
 * pagination est grisée ; et l'indicateur montre la page des résultats vraiment affichés (`keepPreviousData` garde ceux
 * d'avant), pas celle demandée (coupure juste après un clic, retour arrière dans l'adresse).
 */
export function useOfflinePagination(query: QueryLike, current: number, setCurrent: (page: number) => void) {
  const isOnline = useOnlineStatus()
  const shown = useRef(current)
  if (query.data !== undefined && !query.isPreviousData) shown.current = current
  return {
    page: query.isPreviousData ? shown.current : current,
    onPageChange: (page: number) => {
      if (isOnline) setCurrent(page)
    },
    /** À fusionner dans `styles.pagination` du `DataTable`. */
    paginationStyle: isOnline ? undefined : GREYED,
    disabled: !isOnline,
  }
}
