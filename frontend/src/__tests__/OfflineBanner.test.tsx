// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest'
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { BACK_ONLINE_MS, InlineBannerContext, OFFLINE_BANNER_HEIGHT, OfflineBanner } from '../components/garage/OfflineBanner'
import { InterventionStepperShell } from '../components/garage/stepper/InterventionStepperShell'

vi.mock('../components/layout/PageBar', () => ({ PAGE_HEIGHT: '100vh', PageBar: () => null }))

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  })
})

function renderWithMantine(ui: React.ReactElement) {
  return render(<MantineProvider>{ui}</MantineProvider>)
}

describe('OfflineBanner', () => {
  it('une ligne : « consultation seulement », ou le texte de la fiche en cours (story 6.2)', () => {
    Object.defineProperty(window.navigator, 'onLine', { value: false, writable: true, configurable: true })
    renderWithMantine(<OfflineBanner />)
    expect(screen.getByText('Hors ligne : consultation seulement')).toBeTruthy()
    expect(screen.getByRole('status').style.height).toBe(`${OFFLINE_BANNER_HEIGHT}px`)
    cleanup()
    renderWithMantine(<OfflineBanner inline message="Hors ligne : enregistrez au retour du réseau" />)
    expect(screen.getByText('Hors ligne : enregistrez au retour du réseau')).toBeTruthy()
  })

  it('fiche d’intervention hors ligne : « enregistrez au retour du réseau » (décision de Simon du 2026-12-30)', () => {
    Object.defineProperty(window.navigator, 'onLine', { value: false, writable: true, configurable: true })
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    renderWithMantine(<InterventionStepperShell title="Intervention" stepError={null} footer={null}><p>saisie</p></InterventionStepperShell>)
    expect(screen.getByText('Hors ligne : enregistrez au retour du réseau')).toBeTruthy()
    vi.unstubAllGlobals()
  })

  it('« De retour en ligne » pendant 3 s, puis plus rien', () => {
    vi.useFakeTimers()
    Object.defineProperty(window.navigator, 'onLine', { value: false, writable: true, configurable: true })
    renderWithMantine(<OfflineBanner />)
    act(() => { fireEvent(window, new Event('online')) })
    expect(screen.getByText('De retour en ligne')).toBeTruthy()
    act(() => { vi.advanceTimersByTime(BACK_ONLINE_MS) })
    expect(screen.queryByRole('status')).toBeNull()
    vi.useRealTimers()
  })

  it('le bandeau dans le flux d’une fiche le déclare au layout, qui n’affiche pas le sien', () => {
    Object.defineProperty(window.navigator, 'onLine', { value: false, writable: true, configurable: true })
    const declare = vi.fn()
    const { unmount } = render(<MantineProvider><InlineBannerContext.Provider value={declare}><OfflineBanner inline /></InlineBannerContext.Provider></MantineProvider>)
    expect(declare).toHaveBeenLastCalledWith(true)
    unmount()
    expect(declare).toHaveBeenLastCalledWith(false)
  })

  const originalOnLine = window.navigator.onLine

  afterEach(() => {
    cleanup()
    Object.defineProperty(window.navigator, 'onLine', {
      value: originalOnLine,
      writable: true,
      configurable: true,
    })
  })

  it('ne s\'affiche pas quand le navigateur est en ligne', () => {
    Object.defineProperty(window.navigator, 'onLine', {
      value: true,
      writable: true,
      configurable: true,
    })
    renderWithMantine(<OfflineBanner />)
    expect(screen.queryByText(/Hors ligne/)).toBeNull()
  })

  it('s\'affiche quand navigator.onLine est false', () => {
    Object.defineProperty(window.navigator, 'onLine', {
      value: false,
      writable: true,
      configurable: true,
    })
    renderWithMantine(<OfflineBanner />)
    expect(screen.getAllByText(/Hors ligne/).length).toBeGreaterThan(0)
  })

  it('apparaît quand l\'événement offline est déclenché', () => {
    Object.defineProperty(window.navigator, 'onLine', {
      value: true,
      writable: true,
      configurable: true,
    })
    renderWithMantine(<OfflineBanner />)
    expect(screen.queryByText(/Hors ligne/)).toBeNull()

    fireEvent(window, new Event('offline'))
    expect(screen.getAllByText(/Hors ligne/).length).toBeGreaterThan(0)
  })

  it('disparaît quand l\'événement online est déclenché', () => {
    Object.defineProperty(window.navigator, 'onLine', {
      value: false,
      writable: true,
      configurable: true,
    })
    renderWithMantine(<OfflineBanner />)
    expect(screen.getAllByText(/Hors ligne/).length).toBeGreaterThan(0)

    fireEvent(window, new Event('online'))
    expect(screen.queryByText(/Hors ligne/)).toBeNull()
    expect(screen.getByText('De retour en ligne')).toBeTruthy()
  })

  it('reste dans le flux en variante inline (steppers) au lieu de rester collé sous la barre', () => {
    Object.defineProperty(window.navigator, 'onLine', { value: false, writable: true, configurable: true })
    renderWithMantine(<OfflineBanner inline />)
    const banner = screen.getByRole('status')
    expect(banner.style.position).not.toBe('sticky')
    cleanup()
    renderWithMantine(<OfflineBanner />)
    expect(screen.getByRole('status').style.position).toBe('sticky')
  })
})
