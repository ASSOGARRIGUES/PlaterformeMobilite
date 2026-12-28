import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { ActionIcon, Group, Image, Text } from '@mantine/core'
import { IconX, IconChevronLeft, IconChevronRight, IconZoomIn, IconZoomOut, IconZoomReset } from '@tabler/icons-react'

type PhotoLightboxProps = {
  photos: string[]
  index: number
  onIndexChange: (index: number) => void
  onClose: () => void
  /** Mot du compteur : « Photo 1/3 » par défaut, « Page 1/2 » pour un PDF. */
  itemLabel?: string
  /** Nombre réel d'éléments quand seuls les premiers sont affichés (PDF long) : le compteur le dit. */
  total?: number
}

const navButtonStyle: CSSProperties = {
  position: 'fixed',
  background: 'rgba(255,255,255,.1)',
  color: '#fff',
}

const MIN_SCALE = 1
const MAX_SCALE = 5
const clamp = (scale: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale))

/**
 * Visionneuse plein écran (overlay en portal) : flèches/compteur restent en position fixe, jamais poussés hors champ par
 * la taille de l'image (retour design story 2.6). Zoom (revue epic 4) : molette, pincement, double-clic ou boutons + / − ;
 * une image zoomée se déplace en la glissant.
 */
export function PhotoLightbox({ photos, index, onIndexChange, onClose, itemLabel = 'Photo', total }: PhotoLightboxProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(1)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  // Photo non chargée (hors ligne, pas en cache) : un message au lieu d'une image cassée (story 6.2)
  const [failed, setFailed] = useState(false)
  // Pointeurs actifs (pincement à deux doigts, glisser à un) et point de départ du geste en cours
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const gesture = useRef<{ distance: number; scale: number; x: number; y: number; offset: { x: number; y: number } } | null>(null)

  const zoomTo = (next: number) => {
    const value = clamp(next)
    setScale(value)
    if (value === 1) setOffset({ x: 0, y: 0 })
  }
  const src = photos[index]
  useEffect(() => { setScale(1); setOffset({ x: 0, y: 0 }); setFailed(false) }, [index, src])

  useEffect(() => {
    containerRef.current?.focus()
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      if (photos.length > 1 && e.key === 'ArrowLeft') onIndexChange((index - 1 + photos.length) % photos.length)
      if (photos.length > 1 && e.key === 'ArrowRight') onIndexChange((index + 1) % photos.length)
      if (e.key === '+' || e.key === '=') setScale((s) => clamp(s * 1.5))
      if (e.key === '-') zoomTo(scale / 1.5)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [index, photos.length, onClose, onIndexChange, scale])

  // Molette : écouteur natif non passif, pour empêcher la page derrière de défiler (React les rend passifs)
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      setScale((s) => {
        const next = clamp(s * (e.deltaY < 0 ? 1.2 : 1 / 1.2))
        if (next === 1) setOffset({ x: 0, y: 0 })
        return next
      })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    // Et rien ne défile derrière la visionneuse tant qu'elle est ouverte
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { el.removeEventListener('wheel', onWheel); document.body.style.overflow = overflow }
  }, [])

  const startGesture = () => {
    const points = [...pointers.current.values()]
    const distance = points.length === 2 ? Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y) : 0
    gesture.current = { distance, scale, x: points[0]?.x ?? 0, y: points[0]?.y ?? 0, offset }
  }
  const onPointerDown = (e: ReactPointerEvent) => {
    e.stopPropagation()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    startGesture()
  }
  const onPointerMove = (e: ReactPointerEvent) => {
    if (!pointers.current.has(e.pointerId) || !gesture.current) return
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const points = [...pointers.current.values()]
    if (points.length === 2 && gesture.current.distance) {
      zoomTo(gesture.current.scale * Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y) / gesture.current.distance)
    } else if (points.length === 1 && scale > 1) {
      const dx = e.clientX - gesture.current.x
      const dy = e.clientY - gesture.current.y
      // Borné (revue de code) : le bord de l'image ne dépasse jamais le centre de l'écran, elle reste visible
      const maxX = (window.innerWidth * scale) / 2
      const maxY = (window.innerHeight * scale) / 2
      const bound = (value: number, max: number) => Math.max(-max, Math.min(max, value))
      setOffset({ x: bound(gesture.current.offset.x + dx, maxX), y: bound(gesture.current.offset.y + dy, maxY) })
    }
  }
  const onPointerUp = (e: ReactPointerEvent) => {
    pointers.current.delete(e.pointerId)
    if (pointers.current.size) startGesture()
    else gesture.current = null
  }

  return createPortal(
    <div
      ref={containerRef}
      role="dialog"
      aria-modal="true"
      tabIndex={-1}
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(8,12,18,.94)',
        zIndex: 900,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        outline: 'none',
        overflow: 'hidden',
        touchAction: 'none',
      }}
    >
      {failed && (
        <Text c="white" fw={600} onClick={(e) => e.stopPropagation()}>
          {navigator.onLine ? 'Image indisponible' : 'Image indisponible sans réseau'}
        </Text>
      )}
      <Image
        src={src}
        onError={() => setFailed(true)}
        display={failed ? 'none' : undefined}
        fit="contain"
        draggable={false}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => { e.stopPropagation(); zoomTo(scale > 1 ? 1 : 2.5) }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        style={{
          width: 'min(90vw, 900px)', maxHeight: '84vh', borderRadius: 12, userSelect: 'none',
          transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})`,
          transition: gesture.current ? 'none' : 'transform 120ms ease-out',
          cursor: scale > 1 ? 'grab' : 'zoom-in',
        }}
      />

      <ActionIcon
        variant="filled"
        radius="xl"
        size={44}
        aria-label="Fermer"
        onClick={onClose}
        style={{ ...navButtonStyle, top: 22, right: 26 }}
      >
        <IconX size={22} />
      </ActionIcon>

      <Group gap={8} style={{ position: 'fixed', bottom: 22, right: 26 }} onClick={(e) => e.stopPropagation()}>
        <ActionIcon variant="filled" radius="xl" size={44} aria-label="Dézoomer" disabled={scale <= MIN_SCALE}
          onClick={() => zoomTo(scale / 1.5)} style={{ ...navButtonStyle, position: 'static' }}>
          <IconZoomOut size={22} />
        </ActionIcon>
        {scale > 1 && (
          <ActionIcon variant="filled" radius="xl" size={44} aria-label="Taille d'origine"
            onClick={() => zoomTo(1)} style={{ ...navButtonStyle, position: 'static' }}>
            <IconZoomReset size={22} />
          </ActionIcon>
        )}
        <ActionIcon variant="filled" radius="xl" size={44} aria-label="Zoomer" disabled={scale >= MAX_SCALE}
          onClick={() => zoomTo(scale * 1.5)} style={{ ...navButtonStyle, position: 'static' }}>
          <IconZoomIn size={22} />
        </ActionIcon>
      </Group>

      {photos.length > 1 && (
        <>
          <ActionIcon
            variant="filled"
            radius="xl"
            size={52}
            aria-label={`${itemLabel} précédente`}
            onClick={(e) => {
              e.stopPropagation()
              onIndexChange((index - 1 + photos.length) % photos.length)
            }}
            style={{ ...navButtonStyle, top: '50%', left: 22, transform: 'translateY(-50%)' }}
          >
            <IconChevronLeft size={24} />
          </ActionIcon>
          <ActionIcon
            variant="filled"
            radius="xl"
            size={52}
            aria-label={`${itemLabel} suivante`}
            onClick={(e) => {
              e.stopPropagation()
              onIndexChange((index + 1) % photos.length)
            }}
            style={{ ...navButtonStyle, top: '50%', right: 22, transform: 'translateY(-50%)' }}
          >
            <IconChevronRight size={24} />
          </ActionIcon>
          <Text
            style={{
              position: 'fixed',
              bottom: 26,
              left: '50%',
              transform: 'translateX(-50%)',
              color: '#fff',
              fontSize: 13,
              fontWeight: 600,
              background: 'rgba(255,255,255,.12)',
              padding: '7px 16px',
              borderRadius: 999,
            }}
          >
            {itemLabel} {index + 1}/{photos.length}
            {total && total > photos.length ? ` · ${photos.length} premières sur ${total}` : ''}
          </Text>
        </>
      )}
    </div>,
    document.body,
  )
}
