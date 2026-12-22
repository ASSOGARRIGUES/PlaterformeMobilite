import { useEffect, useState } from 'react'
import { ActionIcon, Indicator, Text, Popover, UnstyledButton, Box, useMantineTheme } from '@mantine/core'
import {
  IconLayoutDashboard,
  IconCar,
  IconPlus,
  IconUserCircle,
} from '@tabler/icons-react'
import { useNavigate, useLocation } from 'react-router-dom'
import useAccessControl from '../../hooks/useAccessControl'
import { useOnlineStatus } from '../../hooks/garage/useOnlineStatus'
import { preloadPlateEngine } from '../Vehicle/plateScan/loadPlateEngine'
import { NewSheetDrawer } from './start/NewSheetDrawer'
import { availableKinds, SHEET_KINDS } from './start/sheetKinds'
import { AccountMenuContent } from '../layout/AccountMenu'
import { NotificationsDrawer } from '../notifications/NotificationsDrawer'
import { useUnreadNotifications } from '../../hooks/useNotifications'

const NAV_HEIGHT = 64

export function GarageBottomNav() {
  const navigate = useNavigate()
  const theme = useMantineTheme()
  const location = useLocation()
  const [fabOpen, setFabOpen] = useState(false)
  const [accountOpen, setAccountOpen] = useState(false)
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const { unread, count, critical, label } = useUnreadNotifications()
  const { isAuthorized } = useAccessControl()
  const isOnline = useOnlineStatus()
  // Le + seulement avec au moins un des deux droits de création (story 9.1, R2, R3)
  const kinds = availableKinds(isAuthorized)

  // Retour Android : la page change sous le menu « Compte », la liste et la feuille du +, qui resteraient ouverts (la barre du bas n'est pas démontée)
  useEffect(() => { setAccountOpen(false); setNotificationsOpen(false); setFabOpen(false) }, [location.pathname])

  const isActive = (path: string) =>
    location.pathname === path || location.pathname.startsWith(path + '/')

  const navItemStyle = (active: boolean) => ({
    display: 'flex' as const,
    flexDirection: 'column' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: 4,
    minWidth: 48,
    minHeight: 48,
    color: active ? 'var(--mantine-color-brand-filled)' : 'var(--mantine-color-dimmed)',
  })

  return (
    <Box
      style={{
        height: `calc(${NAV_HEIGHT}px + env(safe-area-inset-bottom))`,
        backgroundColor: 'var(--mantine-color-body)',
        borderTop: '1px solid var(--mantine-color-default-border)',
        display: 'flex',
        alignItems: 'flex-start',
        paddingTop: `calc((${NAV_HEIGHT}px - 48px) / 2)`,
        position: 'relative',
      }}
    >
      {/* Groupe gauche */}
      <Box style={{ flex: 1, display: 'flex', justifyContent: 'center' }}>
        <UnstyledButton
          onClick={() => navigate('/')}
          style={navItemStyle(location.pathname === '/')}
        >
          <IconLayoutDashboard size={22} />
          <Text size="xs">Accueil</Text>
        </UnstyledButton>
      </Box>

      {/* FAB central absolu : ouvre la feuille du + (story 9.1) */}
      {kinds.length > 0 && (
        <ActionIcon
          onClick={() => {
            setFabOpen(true)
            // Pendant le choix de la tuile (story 9.3) : la lecture de plaque est prête plus tôt
            preloadPlateEngine()
          }}
          size={56}
          radius="xl"
          style={{
            backgroundColor: 'var(--mantine-color-brand-filled)',
            border: `4px solid ${theme.white}`,
            position: 'absolute',
            top: -28,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 10,
            minWidth: 56,
            minHeight: 56,
          }}
          aria-label="Nouvelle fiche"
        >
          <IconPlus size={28} color={theme.white} />
        </ActionIcon>
      )}

      {/* Groupe droite */}
      <Box style={{ flex: 1, display: 'flex', justifyContent: 'space-around' }}>
        <UnstyledButton
          onClick={() => navigate('/vehicle')}
          style={navItemStyle(isActive('/vehicle'))}
        >
          <IconCar size={22} />
          <Text size="xs">Véhicules</Text>
        </UnstyledButton>

        {/* Bouton Compte */}
        <Popover
          opened={accountOpen}
          onChange={setAccountOpen}
          position="top-end"
          withArrow
          shadow="md"
          offset={20}
        >
          <Popover.Target>
            <UnstyledButton
              onClick={() => setAccountOpen((o) => !o)}
              style={navItemStyle(false)}
              aria-label={label ? `Compte, ${label}` : undefined}
            >
              <Indicator label={count} disabled={unread === 0} size={18} color={critical ? 'red.9' : 'blue.9'} processing={critical}>
                <IconUserCircle size={22} style={{ display: 'block' }} />
              </Indicator>
              <Text size="xs">Compte</Text>
            </UnstyledButton>
          </Popover.Target>

          <Popover.Dropdown>
            <AccountMenuContent onClose={() => setAccountOpen(false)} onOpenNotifications={() => setNotificationsOpen(true)} />
          </Popover.Dropdown>
        </Popover>
      </Box>

      <NotificationsDrawer opened={notificationsOpen} onClose={() => setNotificationsOpen(false)} />
      <NewSheetDrawer
        opened={fabOpen}
        onClose={() => setFabOpen(false)}
        kinds={kinds}
        online={isOnline}
        onPick={(kind) => {
          setFabOpen(false)
          navigate(`${SHEET_KINDS[kind].route}/create`)
        }}
      />
    </Box>
  )
}
