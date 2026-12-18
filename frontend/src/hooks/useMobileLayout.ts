import { useMantineTheme } from '@mantine/core'
import { useMediaQuery } from '@mantine/hooks'

/** Mise en page téléphone (layout) : barre du bas, « tirer pour actualiser » et écrans propres au téléphone. */
export function useIsMobileLayout() {
  const theme = useMantineTheme()
  return !!useMediaQuery(`(max-width: ${theme.breakpoints.sm})`, false, { getInitialValueInEffect: false })
}

/** Application installée (PWA) : avec la mise en page téléphone, la barre du bas est affichée. */
export function useIsStandalone() {
  return !!useMediaQuery('(display-mode: standalone)', false, { getInitialValueInEffect: false })
}
