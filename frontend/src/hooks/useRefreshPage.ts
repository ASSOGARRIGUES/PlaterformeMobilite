import { useCallback, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { showNotification } from '@mantine/notifications'

const notifyFailure = (message: string) => showNotification({ id: 'refresh-page', color: 'red', title: 'Données non actualisées', message })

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
    try {
      await queryClient.refetchQueries({ type: 'active' }, { throwOnError: true })
    } catch {
      notifyFailure('Vérifiez la connexion, puis réessayez.')
    } finally {
      setRefreshing(false)
    }
  }, [queryClient])

  return { refresh, refreshing }
}
