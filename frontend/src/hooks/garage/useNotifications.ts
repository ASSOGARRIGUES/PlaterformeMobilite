import { useApiUrl, useCustomMutation, useInvalidate, useList } from '@refinedev/core'
import { showNotification } from '@mantine/notifications'
import { GarageNotification } from '../../types/garage'

const RESOURCE = 'garage/notification'
export const NOTIFICATION_PAGE_SIZE = 20
const REFRESH_MS = 5 * 60 * 1000

/** Nombre de notifications non lues (story 4.5), relu toutes les 5 minutes et au retour sur la fenêtre. 0 tant qu'il est
 * inconnu : pas de compteur faux. Un échec reste silencieux : la lecture suivante réessaiera. */
export function useUnreadCount(): number {
  const { data } = useList<GarageNotification>({
    resource: RESOURCE,
    filters: [{ field: 'unread', operator: 'eq', value: true }],
    pagination: { current: 1, pageSize: 1 },
    errorNotification: false,
    queryOptions: { refetchInterval: REFRESH_MS, refetchOnWindowFocus: true },
  })
  return data?.total ?? 0
}

/** Mes notifications, toutes Actions confondues, la plus récente en premier. « Afficher plus » agrandit `pageSize`. */
export function useNotificationList(pageSize: number) {
  const { data, isLoading, isError, isFetching, refetch } = useList<GarageNotification>({
    resource: RESOURCE,
    pagination: { current: 1, pageSize },
    errorNotification: false, // l'erreur s'affiche dans la liste
    queryOptions: { keepPreviousData: true, refetchInterval: REFRESH_MS, refetchOnWindowFocus: true },
  })
  return { notifications: data?.data ?? [], total: data?.total ?? 0, isLoading, isError, isFetching, refetch }
}

export function useMarkNotificationsRead() {
  const apiUrl = useApiUrl()
  const invalidate = useInvalidate()
  const { mutateAsync } = useCustomMutation()

  const post = async (path: string) => {
    try {
      await mutateAsync({
        url: `${apiUrl}/${RESOURCE}/${path}/`, method: 'post', values: {}, successNotification: false, errorNotification: false,
      })
    } catch {
      showNotification({ color: 'red', message: "La notification n'a pas pu être marquée comme lue." })
    } finally {
      invalidate({ resource: RESOURCE, invalidates: ['list'] })
    }
  }

  return { markRead: (id: number) => post(`${id}/read`), markAllRead: () => post('read-all') }
}
