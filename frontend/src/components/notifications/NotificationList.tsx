import { useState } from 'react'
import { ActionIcon, Alert, Anchor, Badge, Box, Button, Center, Group, Loader, Stack, Text, ThemeIcon } from '@mantine/core'
import { IconAlertTriangle, IconBellCheck, IconCalendarDue, IconCar, IconCheck, IconClipboardCheck, IconFileDescription, IconLock, IconTool } from '@tabler/icons-react'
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

// Titre d'une alerte critique. Aujourd'hui toutes viennent d'un CT non valable sur un véhicule loué.
const CRITICAL_TITLES: Partial<Record<NotificationKindEnum, string>> = {
  ct_immobilized: 'Interdit de circuler',
  ct_reminder: 'Interdit de circuler',
  blocking_condition: 'Interdit de circuler',
}

type ItemProps = { notification: AppNotification; onOpen: (path: string, actionId: number) => void; onRead: () => void }

function NotificationItem({ notification, onOpen, onRead }: ItemProps) {
  const { isAuthorized } = useAccessControl()
  const { current_action, actions } = useUserActions()
  // Véhicule transféré ou droit retiré depuis : pas de lien vers une Action qui n'est pas la mienne
  const canOpen = (actionId: number) => actionId === current_action?.id || actions.some((action) => action.id === actionId)
  const { vehicle, contract, message, critical } = notification
  const { Icon, color } = KIND_ICONS[notification.kind]
  const link = {
    component: 'button', type: 'button', size: 'sm', fw: 600, display: 'inline-flex', mih: { base: 48, sm: 32 }, style: { alignItems: 'center' },
    ...(critical && { c: 'white', underline: 'always' as const }),
  } as const

  return (
    <Group
      component="li" wrap="nowrap" align="flex-start" gap="sm" px="sm" py="sm"
      bg={critical ? 'red.9' : undefined} c={critical ? 'white' : undefined}
      style={{ borderBottom: `1px solid ${critical ? 'white' : 'var(--mantine-color-default-border)'}` }}
    >
      <ThemeIcon variant={critical ? 'white' : 'light'} color={critical ? 'red.9' : color} size={34} radius="md">
        {critical ? <IconAlertTriangle size={22} /> : <Icon size={19} />}
      </ThemeIcon>
      <Box flex={1} miw={0}>
        {critical && <Text size="md" fw={800} tt="uppercase">{CRITICAL_TITLES[notification.kind] ?? 'Urgent'}</Text>}
        {/* Le message contient l'immatriculation */}
        <Text size="sm" fw={critical ? 600 : undefined} className="sentry-mask">{message}</Text>
        <Group gap="xs" mt={4}>
          <Text size="xs" c={critical ? 'white' : 'dimmed'}>{humanizeDateTime(notification.created_at)}</Text>
          {current_action && vehicle && vehicle.action.id !== current_action.id &&
            <Badge size="sm" radius="sm" variant={critical ? 'white' : 'light'} color={critical ? 'red.9' : 'brand'} tt="none">{vehicle.action.name}</Badge>}
        </Group>
        <Group gap="md" style={{ rowGap: 0 }}>
          {vehicle && canOpen(vehicle.action.id) && (
            <Anchor {...link} onClick={() => onOpen(`/vehicle/${vehicle.id}`, vehicle.action.id)}>
              <Group gap={4} wrap="nowrap"><IconCar size={16} />Véhicule <span className="sentry-mask">{vehicle.imat}</span></Group>
            </Anchor>
          )}
          {contract && canOpen(contract.action) && isAuthorized('api.view_contract') && (
            <Anchor {...link} onClick={() => onOpen(`/contract/${contract.id}`, contract.action)}>
              <Group gap={4} wrap="nowrap"><IconFileDescription size={16} />Contrat n° {contract.id}</Group>
            </Anchor>
          )}
        </Group>
      </Box>
      <ActionIcon
        variant={critical ? 'outline' : 'default'} color={critical ? 'white' : undefined} miw={{ base: 48, sm: 32 }} mih={{ base: 48, sm: 32 }}
        onClick={onRead} aria-label="Marquer comme lue" title="Marquer comme lue"
      >
        <IconCheck size={18} />
      </ActionIcon>
    </Group>
  )
}

/** Liste des notifications (story 4.5, maquettes A1 à A3, B2 et B3) : une notification en sort dès qu'elle est lue ou réglée. `onClose` : fermer la liste, une fois le lien ouvert. */
export function NotificationList({ onClose }: { onClose: () => void }) {
  const [pageSize, setPageSize] = useState(NOTIFICATION_PAGE_SIZE)
  const { notifications, total, isLoading, isError, isFetching, refetch } = useNotificationList(pageSize)
  const { markRead } = useMarkNotificationsRead()
  const { current_action, changeCurrentAction } = useUserActions()
  const navigate = useNavigate()

  const open = (notification: AppNotification) => (path: string, actionId: number) => {
    const go = () => {
      markRead(notification.id) // seulement une fois le lien ouvert : une notification lue ne revient pas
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
