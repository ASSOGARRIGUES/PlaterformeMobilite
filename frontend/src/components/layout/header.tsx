import { AppShell, Group } from '@mantine/core'
import ActionSelector from '../actions/ActionSelector'
import { NotificationBell } from '../notifications/NotificationBell'
import { AccountMenu } from './AccountMenu'
import { HamburgerMenu } from './hamburgerMenu'
import { PageBarSlot } from './PageBar'

/** Barre unique (story 5.5) : à gauche la page, à droite l'utilisateur. Dans la PWA, l'utilisateur est dans « Compte », en bas. */
const Header = ({ isMobile, isPWAMobile }: { isMobile: boolean; isPWAMobile: boolean }) => (
  <AppShell.Header
    withBorder={false}
    bg="brand"
    className="app-bar"
    style={{ paddingTop: 'env(safe-area-inset-top)' }}
  >
    <Group h="100%" gap={4} px={4} wrap="nowrap">
      {!isPWAMobile && <HamburgerMenu />}
      <PageBarSlot />
      {!isMobile && (
        <Group gap="xs" wrap="nowrap" style={{ flexShrink: 0 }}>
          <ActionSelector />
          <NotificationBell />
          <AccountMenu />
        </Group>
      )}
      {isMobile && !isPWAMobile && <AccountMenu compact />}
    </Group>
  </AppShell.Header>
)

export default Header
