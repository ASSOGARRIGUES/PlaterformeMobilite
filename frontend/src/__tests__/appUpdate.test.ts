// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const waitingCount = vi.fn(async () => 0)
vi.mock('../hooks/garage/offlineInspection', () => ({ countWaitingSheets: () => waitingCount() }))

import { registerAppUpdate } from '../offline/appUpdate'

describe('registerAppUpdate : nouvelle version activée seulement sans saisie en cours (story 6.1, AC 18)', () => {
  const postMessage = vi.fn()
  beforeEach(() => {
    vi.useFakeTimers()
    postMessage.mockReset()
    waitingCount.mockResolvedValue(0)
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { getRegistration: async () => ({ waiting: { postMessage } }) },
    })
  })
  afterEach(() => {
    vi.useRealTimers()
    window.history.replaceState(null, '', '/')
  })

  it('sur une fiche ouverte : attend ; ailleurs : active, sans recharger', async () => {
    window.history.replaceState(null, '', '/garage/inspection/9')
    registerAppUpdate()
    await vi.advanceTimersByTimeAsync(61_000)
    expect(postMessage).not.toHaveBeenCalled()
    window.history.replaceState(null, '', '/garage')
    await vi.advanceTimersByTimeAsync(61_000)
    expect(postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' })
  })

  it('un contrôle attend d’être envoyé : attend', async () => {
    waitingCount.mockResolvedValue(1)
    window.history.replaceState(null, '', '/garage')
    registerAppUpdate()
    await vi.advanceTimersByTimeAsync(121_000)
    expect(postMessage).not.toHaveBeenCalled()
  })
})
