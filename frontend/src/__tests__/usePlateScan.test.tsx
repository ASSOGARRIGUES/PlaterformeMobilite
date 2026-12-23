// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import type { FrameReading } from '../components/Vehicle/plateScan/plateEngine'

const readFrame = vi.hoisted(() => vi.fn())
const release = vi.hoisted(() => vi.fn())
const createPlateEngine = vi.hoisted(() => vi.fn())
const captureException = vi.hoisted(() => vi.fn())
vi.mock('../components/Vehicle/plateScan/plateEngine', () => ({ createPlateEngine }))
vi.mock('@sentry/react', () => ({ captureException }))

import { forgetPlateEngine, loadPlateEngine, withTimeout } from '../components/Vehicle/plateScan/loadPlateEngine'
import { usePlateScan } from '../hooks/vehicle/usePlateScan'

const BOX = { x1: 0, y1: 0, x2: 100, y2: 30 }
const read = (plate: string, conf = 0.95): FrameReading => ({ plate, conf, box: BOX, accepted: conf >= 0.9 })
const NOTHING: FrameReading = { plate: '', conf: 0, box: null, accepted: false }
const vibrate = vi.fn()
const setOnline = (online: boolean) => Object.defineProperty(navigator, 'onLine', { value: online, configurable: true })

const video = document.createElement('video')
// Une nouvelle image à chaque lecture de l'heure, sauf caméra figée
let frozen = false
let frameTime = 0
Object.defineProperties(video, {
  readyState: { value: 4 }, videoWidth: { value: 1080 }, videoHeight: { value: 1920 }, clientWidth: { value: 360 }, clientHeight: { value: 500 },
  currentTime: { get: () => (frozen ? frameTime : ++frameTime) },
})
const videoRef = { current: video }
const onConfirmed = vi.fn()
const renderScan = (active = true) => renderHook((props: { active: boolean }) => usePlateScan({ videoRef, onConfirmed, ...props }), { initialProps: { active } })
const pause = (ms = 60) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })

beforeEach(() => {
  forgetPlateEngine()
  frozen = false
  setOnline(true)
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: vi.fn() }, configurable: true })
  Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as never)
  createPlateEngine.mockImplementation(async () => ({ readFrame, release }))
  readFrame.mockResolvedValue(NOTHING)
})
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
  vi.restoreAllMocks()
})

describe('loadPlateEngine', () => {
  it('deux appels en parallèle : un seul moteur', async () => {
    const [a, b] = await Promise.all([loadPlateEngine(), loadPlateEngine()])
    expect(a).toBe(b)
    expect(createPlateEngine).toHaveBeenCalledOnce()
  })
  it("un échec n'est pas gardé : l'appel suivant réessaie", async () => {
    createPlateEngine.mockRejectedValueOnce(new Error('réseau'))
    await expect(loadPlateEngine()).rejects.toThrow('réseau')
    await expect(loadPlateEngine()).resolves.toBeTruthy()
    expect(createPlateEngine).toHaveBeenCalledTimes(2)
  })
  it('hors ligne : aucun chargement, sauf moteur déjà prêt', async () => {
    setOnline(false)
    await expect(loadPlateEngine()).rejects.toThrow()
    expect(createPlateEngine).not.toHaveBeenCalled()
    setOnline(true)
    await loadPlateEngine()
    setOnline(false)
    await expect(loadPlateEngine()).resolves.toBeTruthy()
  })
})

describe('withTimeout', () => {
  it('rend le résultat à temps, échoue sinon', async () => {
    await expect(withTimeout(Promise.resolve(1), 20)).resolves.toBe(1)
    await expect(withTimeout(new Promise(() => undefined), 20)).rejects.toThrow('pas de réponse')
  })
})

describe('usePlateScan', () => {
  it('même plaque sur 2 images : confirmée une fois, vibration, puis plus aucune lecture', async () => {
    readFrame.mockResolvedValue(read('AB123CD'))
    const { result } = renderScan()
    expect(result.current.status).toBe('loading')
    await waitFor(() => expect(result.current.status).toBe('read'))
    expect(onConfirmed).toHaveBeenCalledOnce()
    expect(onConfirmed).toHaveBeenCalledWith('AB-123-CD')
    expect(vibrate).toHaveBeenCalledWith(80)
    await pause()
    expect(readFrame).toHaveBeenCalledTimes(2)
    // La zone acceptée est relue sans redétection
    expect(readFrame.mock.calls[1][1].previous).toEqual(BOX)
  })

  it('restart : la lecture reprend, les votes repartent de zéro', async () => {
    readFrame.mockResolvedValueOnce(read('AB123CD')).mockResolvedValueOnce(read('AB123CD')).mockResolvedValueOnce(read('AB123CD')).mockResolvedValue(NOTHING)
    const { result } = renderScan()
    await waitFor(() => expect(result.current.status).toBe('read'))
    act(() => result.current.restart())
    await pause()
    expect(result.current.status).toBe('aiming')
    expect(onConfirmed).toHaveBeenCalledOnce()
  })

  it('lecture refusée : jamais confirmée, la plus sûre est gardée pour aider à taper, « Rapprochez-vous »', async () => {
    readFrame.mockResolvedValueOnce(read('AB123CD', 0.7)).mockResolvedValue(read('AB128CD', 0.5))
    const { result } = renderScan()
    await waitFor(() => expect(result.current.status).toBe('unsure'), { timeout: 3000 })
    expect(result.current.rejectedPlate()).toBe('AB-123-CD')
    expect(onConfirmed).not.toHaveBeenCalled()
    act(() => result.current.restart())
    expect(result.current.rejectedPlate()).toBeNull()
  })

  it('résultat arrivé après coup (saisie ouverte) : jeté', async () => {
    let finish: (reading: FrameReading) => void = () => undefined
    readFrame.mockResolvedValueOnce(read('AB123CD')).mockImplementation(() => new Promise((resolve) => { finish = resolve }))
    const { rerender } = renderScan()
    await waitFor(() => expect(readFrame).toHaveBeenCalledTimes(2))
    rerender({ active: false })
    await act(async () => finish(read('AB123CD')))
    await pause()
    expect(onConfirmed).not.toHaveBeenCalled()
    expect(readFrame).toHaveBeenCalledTimes(2)
  })

  it('page cachée : résultat jeté, lecture reprise au retour', async () => {
    let finish: (reading: FrameReading) => void = () => undefined
    readFrame.mockResolvedValueOnce(read('AB123CD')).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    renderScan()
    await waitFor(() => expect(readFrame).toHaveBeenCalledTimes(2))
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    await act(async () => finish(read('AB123CD')))
    expect(onConfirmed).not.toHaveBeenCalled()
    visibility.mockReturnValue('visible')
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    await waitFor(() => expect(readFrame.mock.calls.length).toBeGreaterThan(2))
  })

  it('chargement impossible : indisponible, signalé sans plaque', async () => {
    const error = new Error('404')
    createPlateEngine.mockRejectedValue(error)
    const { result } = renderScan()
    await waitFor(() => expect(result.current.status).toBe('unavailable'))
    expect(captureException).toHaveBeenCalledWith(error, { tags: { feature: 'plate-scan', plate_step: 'loading' } })
  })

  it('erreur pendant une lecture : indisponible, le prochain écran recharge le moteur', async () => {
    readFrame.mockRejectedValue(new Error('wasm'))
    const { result, unmount } = renderScan()
    await waitFor(() => expect(result.current.status).toBe('unavailable'))
    unmount()
    readFrame.mockResolvedValue(NOTHING)
    const again = renderScan()
    await waitFor(() => expect(again.result.current.status).toBe('aiming'))
    expect(createPlateEngine).toHaveBeenCalledTimes(2)
    expect(release).toHaveBeenCalledOnce()
  })

  it('moteur qui ne répond plus : indisponible après 10 s, le prochain écran recharge le moteur', async () => {
    readFrame.mockImplementation(() => new Promise(() => undefined))
    const timeouts = vi.spyOn(globalThis, 'setTimeout')
    const { result } = renderScan()
    await waitFor(() => expect(readFrame).toHaveBeenCalledOnce())
    const watchdog = timeouts.mock.calls.find(([, ms]) => ms === 10_000)?.[0] as () => void
    await act(async () => watchdog())
    await waitFor(() => expect(result.current.status).toBe('unavailable'))
    await loadPlateEngine()
    expect(createPlateEngine).toHaveBeenCalledTimes(2)
  })

  it('même image de la caméra : lue une seule fois', async () => {
    frozen = true
    readFrame.mockResolvedValue(read('AB123CD'))
    renderScan()
    await waitFor(() => expect(readFrame).toHaveBeenCalledOnce())
    await pause()
    expect(readFrame).toHaveBeenCalledOnce()
    expect(onConfirmed).not.toHaveBeenCalled()
    frozen = false
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledOnce())
  })

  it("lecture refusée : oubliée quand la plaque a quitté l'image depuis 1 s", async () => {
    readFrame.mockResolvedValueOnce(read('AB123CD', 0.7)).mockResolvedValue(NOTHING)
    const { result } = renderScan()
    await waitFor(() => expect(result.current.rejectedPlate()).toBe('AB-123-CD'))
    await pause(500)
    expect(result.current.rejectedPlate()).toBe('AB-123-CD')
    await waitFor(() => expect(result.current.rejectedPlate()).toBeNull(), { timeout: 2000 })
  })

  it('sans appareil photo : rien à charger', () => {
    Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true })
    expect(renderScan().result.current.status).toBe('unavailable')
    expect(createPlateEngine).not.toHaveBeenCalled()
  })

  it('sans capteur : essais penchés ; capteur à jour : non', async () => {
    renderScan()
    await waitFor(() => expect(readFrame).toHaveBeenCalled())
    expect(readFrame.mock.calls[0][1].tryTilts).toBe(true)
    const motion = Object.assign(new Event('devicemotion'), { accelerationIncludingGravity: { x: 0, y: 9.8, z: 0 } })
    act(() => { window.dispatchEvent(motion) })
    await waitFor(() => expect(readFrame.mock.calls.at(-1)?.[1].tryTilts).toBe(false))
  })
})
