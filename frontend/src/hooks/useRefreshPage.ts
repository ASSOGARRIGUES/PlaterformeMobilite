import { useCallback, useState } from 'react'
import { isCancelledError, useQueryClient } from '@tanstack/react-query'
import { showNotification } from '@mantine/notifications'

const notifyFailure = (message: string) => showNotification({ id: 'refresh-page', color: 'red', title: 'Données non actualisées', message })

/** Au-delà, on abandonne : une requête en pause (réseau perdu en route) ne se terminerait qu'au retour du réseau. */
export const REFRESH_TIMEOUT = 10_000
const TIMED_OUT = Symbol('timeout')

/** Recharge toutes les données affichées, sans recharger la page (story 5.5). En cas d'échec, les données restent affichées. */
export function useRefreshPage() {
  const queryClient = useQueryClient()
  const [refreshing, setRefreshing] = useState(false)

  const refresh = useCallback(async () => {
    // Hors ligne, React Query met les requêtes en pause : la promesse ne se terminerait qu'au retour du réseau
    if (!navigator.onLine) {
      notifyFailure('Vous êtes hors ligne.')
      return
    }
    setRefreshing(true)
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(TIMED_OUT), REFRESH_TIMEOUT) })
    try {
      await Promise.race([queryClient.refetchQueries({ type: 'active' }, { throwOnError: true }), timeout])
    } catch (error) {
      // Relancée par une autre (enregistrement, changement d'Action) : les données sont rechargées quand même
      if (isCancelledError(error)) return
      // Annuler remet les données d'avant : elles restent affichées
      if (error === TIMED_OUT) void queryClient.cancelQueries({ type: 'active' })
      notifyFailure('Vérifiez la connexion, puis réessayez.')
    } finally {
      clearTimeout(timer)
      setRefreshing(false)
    }
  }, [queryClient])

  return { refresh, refreshing }
}
