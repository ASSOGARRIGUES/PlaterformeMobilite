import { CSSProperties, ReactNode, useEffect, useRef, useState } from 'react'
import { Box, Loader, Paper } from '@mantine/core'
import { IconRefresh } from '@tabler/icons-react'
import { useRefreshPage } from '../../hooks/useRefreshPage'
import { PAGE_BAR_BOTTOM } from './PageBar'

/** Descente du rond (px) à partir de laquelle relâcher recharge les données. */
export const PULL_THRESHOLD = 60
const PULL_MAX = 90
/** Le geste ne part pas d'un champ, d'un curseur ni d'une liste déroulante rendue sur place (filtres des listes). */
const NO_PULL = '[role="slider"], [role="listbox"], input, textarea, select, [contenteditable="true"]'

/** Vrai si la fenêtre et tous les blocs défilants sous le doigt sont tout en haut (les listes ont leur propre défilement). */
const atTop = (target: Element, root: Element) => {
  if (window.scrollY > 0) return false
  for (let element: Element | null = target; element && element !== root; element = element.parentElement) {
    if (element.scrollTop > 0) return false
  }
  return true
}

/**
 * Tirer vers le bas pour recharger les données (mobile et PWA, story 5.5). Les fenêtres et tiroirs Mantine sont rendus hors
 * de ce bloc : le geste n'y agit pas. Écouteurs natifs, car ceux de React sont passifs et ne peuvent pas bloquer le défilement.
 */
export function PullToRefresh({ enabled, style, children }: { enabled: boolean; style?: CSSProperties; children: ReactNode }) {
  const rootRef = useRef<HTMLDivElement>(null)
  const [pull, setPull] = useState(0)
  const { refresh, refreshing } = useRefreshPage()
  const active = enabled && !refreshing

  useEffect(() => {
    const root = rootRef.current
    if (!root || !active) return
    let start: { x: number; y: number } | null = null
    let pulling = false
    let distance = 0

    const reset = () => {
      start = null
      pulling = false
      distance = 0
      setPull(0)
    }
    const onStart = (event: TouchEvent) => {
      reset()
      const target = event.target as Element
      if (event.touches.length !== 1 || target.closest(NO_PULL) || !atTop(target, root)) return
      start = { x: event.touches[0].clientX, y: event.touches[0].clientY }
    }
    const onMove = (event: TouchEvent) => {
      if (!start) return
      const dx = event.touches[0].clientX - start.x
      const dy = event.touches[0].clientY - start.y
      if (!pulling) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return
        // Premier mouvement vers le haut ou de côté : un défilement ordinaire
        if (dy <= Math.abs(dx)) { start = null; return }
        pulling = true
      }
      if (event.cancelable) event.preventDefault()
      distance = Math.max(0, Math.min(PULL_MAX, dy * 0.5))
      setPull(distance)
    }
    const onEnd = () => {
      const release = pulling && distance >= PULL_THRESHOLD
      reset()
      if (release) void refresh()
    }

    root.addEventListener('touchstart', onStart, { passive: true })
    root.addEventListener('touchmove', onMove, { passive: false })
    root.addEventListener('touchend', onEnd)
    root.addEventListener('touchcancel', reset)
    return () => {
      root.removeEventListener('touchstart', onStart)
      root.removeEventListener('touchmove', onMove)
      root.removeEventListener('touchend', onEnd)
      root.removeEventListener('touchcancel', reset)
      setPull(0)
    }
  }, [active, refresh])

  const visible = enabled && (pull > 0 || refreshing)
  return (
    <Box ref={rootRef} style={style}>
      {visible && (
        <Paper
          role="status" aria-label={refreshing ? 'Actualisation en cours' : undefined} shadow="md" radius="xl" w={40} h={40} pos="fixed" left="50%" ml={-20}
          style={{
            top: `calc(${PAGE_BAR_BOTTOM} + ${refreshing ? 12 : pull - 40}px)`, opacity: refreshing ? 1 : Math.min(1, pull / PULL_THRESHOLD),
            zIndex: 50, display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none',
          }}
        >
          {refreshing ? <Loader size={22} color="brand" /> : <IconRefresh size={22} color="var(--mantine-color-brand-filled)" style={{ transform: `rotate(${pull * 3}deg)` }} />}
        </Paper>
      )}
      {children}
    </Box>
  )
}
