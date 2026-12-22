import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { Notifications } from '@mantine/notifications'
import { hideStartedIfLeft, startedNotificationsStore } from './startedNotification'

/** Place des messages « commencé » et « gardé » (en haut) ; retire « commencé » dès qu'on quitte sa fiche. */
export function StartedNotifications() {
  const { pathname } = useLocation()
  useEffect(() => hideStartedIfLeft(pathname), [pathname])
  return <Notifications store={startedNotificationsStore} position="top-center" zIndex={9999} style={{ top: 'calc(64px + env(safe-area-inset-top))' }} />
}
