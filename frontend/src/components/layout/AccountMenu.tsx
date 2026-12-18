import { useEffect, useState } from 'react'
import { ActionIcon, Avatar, Badge, Box, Divider, Indicator, Popover, Stack, Text, UnstyledButton } from '@mantine/core'
import { IconBell } from '@tabler/icons-react'
import { useGetIdentity } from '@refinedev/core'
import { useLocation } from 'react-router-dom'
import { WhoAmI } from '../../types/auth'
import { useUnreadNotifications } from '../../hooks/useNotifications'
import ActionSelector from '../actions/ActionSelector'
import OpenBugReportButton from '../bugreporter/OpenBugReportButton'
import CanAccess from '../CanAccess'
import WearInputSetting from '../garage/WearInputSetting'
import { NotificationsDrawer } from '../notifications/NotificationsDrawer'

/** Contenu du menu du compte, commun à la barre (avatar) et à la barre du bas de la PWA (« Compte »).
 * Sur ordinateur, les notifications et l'Action sont déjà dans la barre : sans `onOpenNotifications`, elles n'y figurent pas. */
export function AccountMenuContent({ onClose, onOpenNotifications }: { onClose: () => void; onOpenNotifications?: () => void }) {
  const { data } = useGetIdentity()
  const user = data as WhoAmI | undefined
  const { unread, count, critical } = useUnreadNotifications()
  return (
    <Stack gap="sm" style={{ minWidth: 180 }}>
      {user?.first_name && <Text size="sm" fw={500}>{user.first_name} {user.last_name}</Text>}
      {onOpenNotifications && (
        <>
          <UnstyledButton
            onClick={() => { onClose(); onOpenNotifications() }}
            px="sm" mih={48} bg="var(--mantine-color-brand-light)"
            style={{ display: 'flex', alignItems: 'center', gap: 10, borderRadius: 8 }}
          >
            <IconBell size={20} />
            <Text size="sm" fw={500} flex={1}>Notifications</Text>
            {unread > 0 && <Badge color={critical ? 'red.9' : 'blue.9'} circle={unread < 100}>{count}</Badge>}
          </UnstyledButton>
          <Divider />
          {/* Liste rendue dans le menu : rendue ailleurs, la toucher fermerait le menu avant que le choix soit pris */}
          <ActionSelector comboboxProps={{ withinPortal: false }} />
        </>
      )}
      <CanAccess permKey="garage.manage_inspection">
        <WearInputSetting />
      </CanAccess>
      <Box onClick={onClose}><OpenBugReportButton /></Box>
    </Stack>
  )
}

/** Avatar de la barre. Sur mobile (`compact`), il porte aussi les notifications et l'Action. */
export function AccountMenu({ compact = false }: { compact?: boolean }) {
  const [opened, setOpened] = useState(false)
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const { data } = useGetIdentity()
  const user = data as WhoAmI | undefined
  const { unread, count, critical, label } = useUnreadNotifications()
  const location = useLocation()
  // Retour Android : la page change sous le menu et la liste, qui resteraient ouverts
  useEffect(() => { setOpened(false); setNotificationsOpen(false) }, [location.pathname])

  const initials = `${user?.first_name?.[0] ?? ''}${user?.last_name?.[0] ?? ''}`.toUpperCase()
  return (
    <>
      <Popover opened={opened} onChange={setOpened} position="bottom-end" shadow="md" radius="md" trapFocus returnFocus>
        <Popover.Target>
          <ActionIcon variant="transparent" size={48} onClick={() => setOpened((o) => !o)} aria-label={compact && label ? `Compte, ${label}` : 'Compte'} aria-haspopup="dialog" aria-expanded={opened}>
            <Indicator label={count} disabled={!compact || unread === 0} size={18} offset={4} color={critical ? 'red.9' : 'blue.9'} processing={critical}>
              <Avatar size={34} radius="xl" variant="white" color="brand" src={user?.avatar} alt="">{initials}</Avatar>
            </Indicator>
          </ActionIcon>
        </Popover.Target>
        <Popover.Dropdown>
          <AccountMenuContent onClose={() => setOpened(false)} onOpenNotifications={compact ? () => setNotificationsOpen(true) : undefined} />
        </Popover.Dropdown>
      </Popover>
      {compact && <NotificationsDrawer opened={notificationsOpen} onClose={() => setNotificationsOpen(false)} />}
    </>
  )
}
