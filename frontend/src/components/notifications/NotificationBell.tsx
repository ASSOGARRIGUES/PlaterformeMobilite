import { useState } from 'react'
import { ActionIcon, Box, Button, Group, Indicator, Popover, Title } from '@mantine/core'
import { IconBell, IconBellRinging } from '@tabler/icons-react'
import { useMarkNotificationsRead, useUnreadNotifications } from '../../hooks/useNotifications'
import { NotificationList } from './NotificationList'

/** Cloche de l'en-tête (story 4.5, maquettes A1 à A3). Rouge et animée seulement s'il y a une alerte critique. Dans la PWA, la liste s'ouvre depuis « Compte » (GarageBottomNav). */
export function NotificationBell() {
  const [opened, setOpened] = useState(false)
  const { unread, count, critical, label } = useUnreadNotifications()
  const { markAllRead } = useMarkNotificationsRead()

  return (
    <Popover opened={opened} onChange={setOpened} width={430} position="bottom-end" shadow="md" radius="md" trapFocus returnFocus>
      <Popover.Target>
        <Indicator label={count} disabled={unread === 0} size={18} color={critical ? 'red.9' : 'blue.9'} processing={critical} offset={6}>
          <ActionIcon
            size={36} radius="md" variant="filled" bg={critical ? 'red.9' : 'rgba(255, 255, 255, 0.14)'} onClick={() => setOpened((o) => !o)}
            aria-label={label || 'Notifications'}
            aria-haspopup="dialog" aria-expanded={opened}
          >
            {critical ? <IconBellRinging size={21} /> : <IconBell size={21} />}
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
