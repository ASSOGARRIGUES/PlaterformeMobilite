import { useState } from 'react'
import { ActionIcon, Box, Button, Group, Indicator, Popover, Title } from '@mantine/core'
import { IconBell } from '@tabler/icons-react'
import { useMarkNotificationsRead, useUnreadCount } from '../../../hooks/garage/useNotifications'
import { NotificationList } from './NotificationList'

/** Cloche de l'en-tête (story 4.5, maquettes A1 à A3). Dans la PWA, la liste s'ouvre depuis « Compte » (GarageBottomNav). */
export function NotificationBell() {
  const [opened, setOpened] = useState(false)
  const unread = useUnreadCount()
  const { markAllRead } = useMarkNotificationsRead()

  return (
    <Popover opened={opened} onChange={setOpened} width={380} position="bottom-end" shadow="md" radius="md" trapFocus returnFocus>
      <Popover.Target>
        <Indicator label={unread} disabled={unread === 0} size={18} color="red.9" offset={6}>
          <ActionIcon
            size={36} radius="md" variant="filled" bg="rgba(255, 255, 255, 0.14)" onClick={() => setOpened((o) => !o)}
            aria-label={unread > 0 ? `${unread} ${unread > 1 ? 'notifications non lues' : 'notification non lue'}` : 'Notifications'}
            aria-haspopup="dialog" aria-expanded={opened}
          >
            <IconBell size={21} />
          </ActionIcon>
        </Indicator>
      </Popover.Target>
      <Popover.Dropdown p={0} maw="calc(100vw - 16px)" aria-label="Notifications">
        <Group justify="space-between" px="sm" mih={52} style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}>
          <Title order={3} size="md">Notifications</Title>
          {unread > 0 && <Button variant="subtle" size="compact-sm" onClick={markAllRead}>Tout marquer comme lu</Button>}
        </Group>
        <Box mah={500} style={{ overflowY: 'auto' }}>
          <NotificationList onClose={() => setOpened(false)} />
        </Box>
      </Popover.Dropdown>
    </Popover>
  )
}
