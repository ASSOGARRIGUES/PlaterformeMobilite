import { ActionIcon, Button, Drawer, Group, Title } from '@mantine/core'
import { IconArrowLeft } from '@tabler/icons-react'
import { useMarkNotificationsRead, useUnreadNotifications } from '../../hooks/useNotifications'
import { NotificationList } from './NotificationList'

/** Liste plein écran des notifications dans la PWA (story 4.5, maquettes B2 et B3). */
export function NotificationsDrawer({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const { unread } = useUnreadNotifications()
  const { markAllRead } = useMarkNotificationsRead()

  return (
    <Drawer opened={opened} onClose={onClose} position="bottom" size="100%" padding={0} withCloseButton={false} aria-label="Notifications">
      <Group
        gap="xs" wrap="nowrap" pr="xs" bg="var(--mantine-color-body)"
        style={{ position: 'sticky', top: 0, zIndex: 1, paddingTop: 'env(safe-area-inset-top)', borderBottom: '1px solid var(--mantine-color-default-border)' }}
      >
        <ActionIcon variant="subtle" color="gray" size={48} onClick={onClose} aria-label="Fermer"><IconArrowLeft size={22} /></ActionIcon>
        <Title order={2} size="h4" flex={1}>Notifications</Title>
        {unread > 0 && <Button variant="subtle" h={48} onClick={markAllRead}>Tout lu</Button>}
      </Group>
      <NotificationList onClose={onClose} />
    </Drawer>
  )
}
