import { RefObject, useCallback, useEffect, useRef, useState } from 'react'
import { useDocumentVisibility } from '@mantine/hooks'
import * as Sentry from '@sentry/react'
import type { FrameReading, PlateEngine } from '../../components/Vehicle/plateScan/plateEngine'
import { canScanPlates, forgetPlateEngine, loadPlateEngine, withTimeout } from '../../components/Vehicle/plateScan/loadPlateEngine'
import { betterRejected, Box, confirmedPlate, formatPlate, GravitySample, Reading, scanZone, sensorAngle } from '../../components/Vehicle/plateScan/plateReading'

/** « Préparation », « Visez la plaque », « Rapprochez-vous », « Plaque lue », ou lecture impossible (la saisie reste). */
export type PlateScanStatus = 'loading' | 'aiming' | 'unsure' | 'read' | 'unavailable'

/** Un message reste affiché le temps d'être lu. */
const MIN_MESSAGE_MS = 1200
/** Plaque sortie de l'image depuis ce temps : la lecture refusée est oubliée, la suivante est peut-être celle d'une autre voiture. */
const FORGET_REJECTED_MS = 1000
/** Bien plus que la lecture d'une image sur un téléphone lent. */
const READ_TIMEOUT_MS = 10_000
/** En dessous, l'image n'est pas redressée. */
const MIN_ANGLE = 3

type Options = {
  videoRef: RefObject<HTMLVideoElement>
  /** Caméra en marche et rien d'autre à l'écran (saisie, carte…) : les images sont lues en continu. */
  active: boolean
  /** Plaque confirmée sur 2 des 3 dernières images, « AB-123-CD ». */
  onConfirmed: (plate: string) => void
}

const nextFrame = () => new Promise<void>((resolve) => { requestAnimationFrame(() => resolve()) })

/** Copie la zone du viseur dans `canvas`, redressée de −angle (rotation autour du centre du viseur). */
function drawZone(video: HTMLVideoElement, canvas: HTMLCanvasElement, angle: number | null) {
  const zone = scanZone({ width: video.videoWidth, height: video.videoHeight }, { width: video.clientWidth, height: video.clientHeight })
  canvas.width = Math.round(zone.width)
  canvas.height = Math.round(zone.height)
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Lecture de plaque : canvas indisponible')
  if (angle === null || Math.abs(angle) <= MIN_ANGLE) {
    context.drawImage(video, zone.x, zone.y, zone.width, zone.height, 0, 0, canvas.width, canvas.height)
    return
  }
  const side = Math.hypot(canvas.width, canvas.height)
  const scale = zone.width / canvas.width
  context.fillStyle = 'rgb(114,114,114)'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.translate(canvas.width / 2, canvas.height / 2)
  context.rotate((-angle * Math.PI) / 180)
  context.drawImage(
    video,
    zone.x + zone.width / 2 - (side / 2) * scale, zone.y + zone.height / 2 - (side / 2) * scale, side * scale, side * scale,
    -side / 2, -side / 2, side, side,
  )
}

/**
 * Lecture de la plaque visée par la caméra (story 9.3). Une image à la fois ; la lecture s'arrête dès qu'une plaque est
 * confirmée, jusqu'à `restart()`. Une image en cours de lecture est jetée si `active` est passé à faux ou si la page est
 * cachée. Aucune plaque n'est journalisée, aucune image n'est gardée.
 */
export function usePlateScan({ videoRef, active, onConfirmed }: Options) {
  const [engine, setEngine] = useState<PlateEngine | null>(null)
  const [failed, setFailed] = useState(!canScanPlates())
  const [confirmed, setConfirmed] = useState(false)
  const [aim, setAim] = useState<'aiming' | 'unsure'>('aiming')
  const [run, setRun] = useState(0)
  const visible = useDocumentVisibility() === 'visible'
  const rejected = useRef<Reading | null>(null)
  const previousLoop = useRef<Promise<void>>(Promise.resolve())
  const onConfirmedRef = useRef(onConfirmed)
  onConfirmedRef.current = onConfirmed

  // Un échec vaut jusqu'à la prochaine ouverture
  const fail = useCallback((error: unknown, step: 'loading' | 'reading') => {
    setFailed(true)
    if (navigator.onLine) Sentry.captureException(error, { tags: { feature: 'plate-scan', plate_step: step } })
  }, [])

  useEffect(() => {
    if (!canScanPlates()) return
    let mounted = true
    loadPlateEngine().then(
      (loaded) => { if (mounted) setEngine(loaded) },
      (error) => { if (mounted) fail(error, 'loading') },
    )
    return () => { mounted = false }
  }, [fail])

  const running = active && visible && !confirmed && !failed
  useEffect(() => {
    if (!engine || !running) return
    let cancelled = false
    let gravity: GravitySample | null = null
    const onMotion = ({ accelerationIncludingGravity }: DeviceMotionEvent) => {
      if (accelerationIncludingGravity) gravity = { x: accelerationIncludingGravity.x, y: accelerationIncludingGravity.y, at: performance.now() }
    }
    window.addEventListener('devicemotion', onMotion)
    rejected.current = null

    const loop = async () => {
      const zone = document.createElement('canvas')
      const readings: (string | null)[] = []
      let previous: Box | null = null
      let shown: 'aiming' | 'unsure' = 'aiming'
      let shownAt = performance.now()
      let seenAt = performance.now()
      let frameTime = -1
      if (!cancelled) setAim('aiming')
      while (!cancelled) {
        const video = videoRef.current
        // La caméra est branchée avant sa première image ; une même image ne vote pas deux fois
        if (!video || video.readyState < 2 || !video.videoWidth || !video.clientWidth || video.currentTime === frameTime) {
          await nextFrame()
          continue
        }
        frameTime = video.currentTime
        const angle = sensorAngle(gravity, performance.now(), window.screen.orientation?.angle ?? 0)
        drawZone(video, zone, angle)
        const reading: FrameReading = await withTimeout(engine.readFrame(zone, { previous, tryTilts: angle === null }), READ_TIMEOUT_MS)
        if (cancelled) return
        previous = reading.accepted ? reading.box : null
        readings.push(reading.accepted ? reading.plate : null)
        const plate = confirmedPlate(readings)
        if (plate) {
          navigator.vibrate?.(80)
          setConfirmed(true)
          onConfirmedRef.current(formatPlate(plate))
          return
        }
        if (reading.box) seenAt = performance.now()
        else if (performance.now() - seenAt > FORGET_REJECTED_MS) rejected.current = null
        if (!reading.accepted) rejected.current = betterRejected(rejected.current, reading)
        const next: 'aiming' | 'unsure' = reading.box && !reading.accepted ? 'unsure' : reading.box ? shown : 'aiming'
        if (next !== shown && performance.now() - shownAt >= MIN_MESSAGE_MS) {
          shown = next
          shownAt = performance.now()
          setAim(next)
        }
        await nextFrame()
      }
    }
    // Après la fin de la boucle d'avant : jamais deux images à la fois
    previousLoop.current = previousLoop.current.then(loop).catch((error) => {
      if (cancelled) return
      forgetPlateEngine()
      fail(error, 'reading')
    })
    return () => {
      cancelled = true
      window.removeEventListener('devicemotion', onMotion)
    }
  }, [engine, running, run, videoRef, fail])

  /** Oublie la plaque confirmée et ce qui a été lu, puis reprend la lecture (si `active`). */
  const restart = useCallback(() => {
    rejected.current = null
    setConfirmed(false)
    setAim('aiming')
    setRun((count) => count + 1)
  }, [])

  /** Meilleure lecture refusée tant que la plaque reste dans l'image, « AB-123-CD », pour aider à taper. */
  const rejectedPlate = useCallback(() => (rejected.current ? formatPlate(rejected.current.plate) : null), [])

  const status: PlateScanStatus = failed ? 'unavailable' : confirmed ? 'read' : !engine ? 'loading' : aim
  return { status, restart, rejectedPlate }
}
