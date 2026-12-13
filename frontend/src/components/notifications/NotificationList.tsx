import { useState } from 'react'
import { Alert, Anchor, Badge, Box, Button, Center, Group, Loader, Stack, Text, ThemeIcon, UnstyledButton } from '@mantine/core'
import { IconAlertTriangle, IconBellCheck, IconCalendarDue, IconCar, IconClipboardCheck, IconFileDescription, IconLock, IconTool } from '@tabler/icons-react'
import { useNavigate } from 'react-router-dom'
import { humanizeDateTime } from '../../constants'
import { useUserActions } from '../../context/UserActionsProvider'
import { NOTIFICATION_PAGE_SIZE, useMarkNotificationsRead, useNotificationList } from '../../hooks/useNotifications'
import useAccessControl from '../../hooks/useAccessControl'
import { AppNotification } from '../../types/notification'
import { NotificationKindEnum } from '../../types/schema.d'

const KIND_ICONS: Record<NotificationKindEnum, { Icon: typeof IconTool; color: string }> = {
  ct_expiring: { Icon: IconCalendarDue, color: 'orange' },
  ct_immobilized: { Icon: IconLock, color: 'red' },
  ct_reminder: { Icon: IconLock, color: 'red' },
  counter_visit_due: { Icon: IconClipboardCheck, color: 'orange' },
  counter_visit_deadline: { Icon: IconClipboardCheck, color: 'red' },
  blocking_condition: { Icon: IconAlertTriangle, color: 'red' },
  return_maintenance: { Icon: IconTool, color: 'gray' },
}

type ItemProps = { notification: AppNotification; onOpen: (path: string, actionId: number) => void; onRead: () => void }

function NotificationItem({ notification, onOpen, onRead }: ItemProps) {
  const { isAuthorized } = useAccessControl()
  const { current_action } = useUserActions()
  const { vehicle, contract, message } = notification
  const unread = !notification.read_at
  const { Icon, color } = KIND_ICONS[notification.kind]
  // Le message contient l'immatriculation
  const text = <Text size="sm" fw={unread ? 600 : undefined} className="sentry-mask">{message}</Text>
  const link = { component: 'button', type: 'button', size: 'sm', fw: 600, display: 'inline-flex', mih: { base: 48, sm: 32 }, style: { alignItems: 'center' } } as const

  return (
    <Group
      component="li" wrap="nowrap" align="flex-start" gap="sm" px="sm" py="sm"
      bg={unread ? 'var(--mantine-color-blue-light)' : undefined}
      style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}
    >
      <ThemeIcon variant="light" color={color} size={34} radius="md"><Icon size={19} /></ThemeIcon>
      <Box flex={1} miw={0}>
        {unread ? <UnstyledButton onClick={onRead} title="Marquer comme lue">{text}</UnstyledButton> : text}
        <Group gap="xs" mt={4}>
          <Text size="xs" c="dimmed">{humanizeDateTime(notification.created_at)}</Text>
          {current_action && vehicle && vehicle.action.id !== current_action.id &&
            <Badge size="sm" radius="sm" variant="light" color="cyan" tt="none">{vehicle.action.name}</Badge>}
        </Group>
        <Group gap="md" style={{ rowGap: 0 }}>
          {vehicle && (
            <Anchor {...link} onClick={() => onOpen(`/vehicle/${vehicle.id}`, vehicle.action.id)}>
              <Group gap={4} wrap="nowrap"><IconCar size={16} />Véhicule <span className="sentry-mask">{vehicle.imat}</span></Group>
            </Anchor>
          )}
          {contract && isAuthorized('api.view_contract') && (
            <Anchor {...link} onClick={() => onOpen(`/contract/${contract.id}`, contract.action)}>
              <Group gap={4} wrap="nowrap"><IconFileDescription size={16} />Contrat n° {contract.id}</Group>
            </Anchor>
          )}
        </Group>
      </Box>
      {unread && <Box role="img" aria-label="Non lue" w={9} h={9} mt={6} bg="blue.6" style={{ borderRadius: '50%', flexShrink: 0 }} />}
    </Group>
  )
}

/** Liste des notifications (story 4.5, maquettes A1 à A3, B2 et B3). `onClose` : fermer la liste, une fois le lien ouvert. */
export function NotificationList({ onClose }: { onClose: () => void }) {
  const [pageSize, setPageSize] = useState(NOTIFICATION_PAGE_SIZE)
  const { notifications, total, isLoading, isError, isFetching, refetch } = useNotificationList(pageSize)
  const { markRead } = useMarkNotificationsRead()
  const { current_action, changeCurrentAction } = useUserActions()
  const navigate = useNavigate()

  const open = (notification: AppNotification) => (path: string, actionId: number) => {
    if (!notification.read_at) markRead(notification.id)
    const go = () => {
      onClose()
      navigate(path)
    }
    // Les API véhicule et contrat filtrent sur l'Action active : en changer d'abord, puis ouvrir la page
    if (actionId === current_action?.id) go()
    else changeCurrentAction(actionId, go)
  }

  if (isLoading) return <Center p="xl"><Loader size="sm" /></Center>
  if (isError) return (
    <Alert color="red" role="alert" m="sm">
      <Stack gap="xs" align="flex-start">
        Les notifications n&apos;ont pas pu être chargées.
        <Button size="xs" variant="outline" color="red" loading={isFetching} onClick={() => refetch()}>Réessayer</Button>
      </Stack>
    </Alert>
  )
  if (notifications.length === 0) return (
    <Stack align="center" gap="xs" px="lg" py="xl" c="dimmed">
      <IconBellCheck size={34} />
      <Text size="sm" ta="center">Aucune notification.<br />Vous serez prévenu ici et par e-mail.</Text>
    </Stack>
  )
  return (
    <>
      <Box component="ul" m={0} p={0} style={{ listStyle: 'none' }}>
        {notifications.map((notification) => (
          <NotificationItem
            key={notification.id} notification={notification} onOpen={open(notification)} onRead={() => markRead(notification.id)}
          />
        ))}
      </Box>
      {total > notifications.length && (
        <Center p="xs">
          <Button variant="subtle" loading={isFetching} onClick={() => setPageSize((size) => size + NOTIFICATION_PAGE_SIZE)}>Afficher plus</Button>
        </Center>
      )}
    </>
  )
}
