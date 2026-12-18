import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useApiUrl, useCustomMutation, useInvalidate, useList } from '@refinedev/core'
import { showNotification } from '@mantine/notifications'
import { AppNotification } from '../types/notification'

const RESOURCE = 'notification'
export const NOTIFICATION_PAGE_SIZE = 20
const REFRESH_MS = 5 * 60 * 1000

/** Nombre de notifications qui restent à voir (ni lues, ni réglées) et présence d'une critique, relus toutes les 5 minutes,
 * au retour sur la fenêtre et après chaque action réussie (elle a pu régler un problème : clôture, CT, fiche validée…). 0 tant qu'il est inconnu : pas de compteur faux. Un échec reste silencieux : la lecture
 * suivante réessaiera. `label` : texte pour les lecteurs d'écran, vide s'il n'y en a aucune. */
export function useUnreadNotifications() {
  const queryClient = useQueryClient()
  const invalidate = useInvalidate()
  useEffect(() => queryClient.getMutationCache().subscribe((event) => {
    if (event.type === 'updated' && event.action.type === 'success') invalidate({ resource: RESOURCE, invalidates: ['list'] })
  }), [queryClient, invalidate])

  const { data } = useList<AppNotification>({
    resource: RESOURCE,
    pagination: { current: 1, pageSize: 1 }, // les critiques sont en tête : la première suffit
    errorNotification: false,
    queryOptions: { refetchInterval: REFRESH_MS, refetchOnWindowFocus: true },
  })
  const unread = data?.total ?? 0
  const critical = data?.data[0]?.critical ?? false
  const label = unread === 0 ? '' : `${unread} ${unread > 1 ? 'notifications non lues' : 'notification non lue'}${critical ? ', alerte critique' : ''}`
  // Au-delà de 99, le nombre déborderait de la pastille
  const count = unread > 99 ? '99+' : unread
  return { unread, count, critical, label }
}

/** Mes notifications qui restent à voir, toutes Actions confondues, les critiques puis les plus récentes en premier. « Afficher plus » agrandit `pageSize`. */
export function useNotificationList(pageSize: number) {
  const { data, isLoading, isError, isFetching, refetch } = useList<AppNotification>({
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
