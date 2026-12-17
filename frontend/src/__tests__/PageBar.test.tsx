// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { showNotification } from '@mantine/notifications'
import { PageBar, PageBarProvider, PageBarSlot, usePageRefreshable } from '../components/layout/PageBar'
import { PullToRefresh } from '../components/layout/PullToRefresh'
import { REFRESH_TIMEOUT } from '../hooks/useRefreshPage'

const go = vi.fn()
vi.mock('@refinedev/core', () => ({ useGo: () => go, useResource: () => ({ resource: { meta: { label: 'Véhicules' } } }) }))
vi.mock('@mantine/notifications', () => ({ showNotification: vi.fn() }))

let mobile = false
let online = true

beforeAll(() => {
  window.matchMedia = ((query: string) => ({
    matches: mobile && query.includes('max-width'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined,
    addListener: () => undefined, removeListener: () => undefined,
  })) as unknown as typeof window.matchMedia
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online })
})
beforeEach(() => { mobile = false; online = true; go.mockClear(); vi.mocked(showNotification).mockClear() })
afterEach(cleanup)

const load = vi.fn()
function Data() {
  const { data } = useQuery({ queryKey: ['vehicle'], queryFn: load, retry: false })
  return <p>Valeur : {String(data ?? '…')}</p>
}
function Zone({ children }: { children: React.ReactNode }) {
  return <PullToRefresh enabled={usePageRefreshable()}>{children}</PullToRefresh>
}
let client: QueryClient
const app = (page: React.ReactNode, path = '/vehicle/1') => render(
  <MantineProvider>
    <QueryClientProvider client={client = new QueryClient({ logger: { log: () => undefined, warn: () => undefined, error: () => undefined } })}>
      <MemoryRouter initialEntries={[path]}>
        <PageBarProvider>
          <header><PageBarSlot /></header>
          <main><Zone>{page}<Data /></Zone></main>
        </PageBarProvider>
      </MemoryRouter>
    </QueryClientProvider>
  </MantineProvider>,
)
const pull = (distance: number, dx = 0) => {
  const target = screen.getByText(/Valeur/)
  fireEvent.touchStart(target, { touches: [{ clientX: 100, clientY: 100 }] })
  fireEvent.touchMove(target, { touches: [{ clientX: 100 + dx, clientY: 100 + distance / 2 }] })
  fireEvent.touchMove(target, { touches: [{ clientX: 100 + dx, clientY: 100 + distance }] })
  fireEvent.touchEnd(target, { touches: [] })
}

describe('Barre unique', () => {
  beforeEach(() => { let n = 0; load.mockReset().mockImplementation(async () => ++n) })

  it('place le titre de la page dans la barre, avec le fil d’Ariane sur ordinateur', () => {
    app(<PageBar title="Clio" subtitle="AB-123-CD" crumbs={[{ label: 'Véhicules', to: '/vehicle' }]} onBack={() => undefined} />)
    const bar = screen.getByRole('banner')
    expect(bar.contains(screen.getByRole('heading', { name: 'Clio' }))).toBe(true)
    expect(screen.getByRole('link', { name: 'Véhicules' })).toBeTruthy()
    expect(screen.queryByText('AB-123-CD')).toBeNull()
  })

  it('sur mobile : le véhicule en seconde ligne, ni fil d’Ariane ni bouton Actualiser', () => {
    mobile = true
    app(<PageBar title="Clio" subtitle="AB-123-CD" crumbs={[{ label: 'Véhicules', to: '/vehicle' }]} />)
    expect(screen.getByText('AB-123-CD')).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Véhicules' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Actualiser les données' })).toBeNull()
  })

  it('tant que la page n’a pas de barre : rubrique et retour, sauf sur une page racine', () => {
    app(null)
    expect(screen.getByRole('heading', { name: 'Véhicules' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Retour' })).toBeTruthy()
    cleanup()
    app(null, '/vehicle')
    expect(screen.queryByRole('button', { name: 'Retour' })).toBeNull()
  })

  it('fait passer le retour et le fil d’Ariane par `leave`', () => {
    const leave = vi.fn()
    const onBack = vi.fn()
    app(<PageBar title="Contrôle" onBack={onBack} leave={leave} crumbs={[{ label: 'Véhicules', to: '/vehicle' }]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Retour' }))
    fireEvent.click(screen.getByRole('link', { name: 'Véhicules' }))
    expect(leave).toHaveBeenCalledTimes(2)
    expect(onBack).not.toHaveBeenCalled()
    expect(go).not.toHaveBeenCalled()
    act(() => leave.mock.calls[0][0]())
    expect(onBack).toHaveBeenCalledOnce()
  })

  it('fil d’Ariane : le lien garde l’onglet ; Ctrl-clic ouvre un nouvel onglet sans passer par `leave`', () => {
    const leave = vi.fn()
    app(<PageBar title="Contrôle" leave={leave} crumbs={[{ label: 'Clio', to: '/vehicle/1', query: { tab: 'technical-controls' } }]} />)
    const link = screen.getByRole('link', { name: 'Clio' })
    expect(link.getAttribute('href')).toBe('/vehicle/1?tab=technical-controls')
    fireEvent.click(link, { ctrlKey: true })
    expect(leave).not.toHaveBeenCalled()
  })
})

describe('Actualiser', () => {
  beforeEach(() => { let n = 0; load.mockReset().mockImplementation(async () => ++n) })

  it('le bouton relit les données affichées', async () => {
    app(<PageBar title="Clio" />)
    await screen.findByText('Valeur : 1')
    fireEvent.click(screen.getByRole('button', { name: 'Actualiser les données' }))
    await screen.findByText('Valeur : 2')
    expect(showNotification).not.toHaveBeenCalled()
  })

  it('pas de bouton ni de geste sur un écran de saisie', async () => {
    app(<PageBar title="Créer un contrat" refreshable={false} />)
    await screen.findByText('Valeur : 1')
    expect(screen.queryByRole('button', { name: 'Actualiser les données' })).toBeNull()
    pull(200)
    expect(load).toHaveBeenCalledOnce()
  })

  it('échec : les données restent affichées et un message le dit', async () => {
    app(<PageBar title="Clio" />)
    await screen.findByText('Valeur : 1')
    load.mockRejectedValue(new Error('500'))
    fireEvent.click(screen.getByRole('button', { name: 'Actualiser les données' }))
    await waitFor(() => expect(showNotification).toHaveBeenCalledOnce())
    expect(screen.getByText('Valeur : 1')).toBeTruthy()
  })

  it('hors ligne : un message, aucune requête, rien ne tourne', async () => {
    app(<PageBar title="Clio" />)
    await screen.findByText('Valeur : 1')
    online = false
    const button = screen.getByRole('button', { name: 'Actualiser les données' })
    fireEvent.click(button)
    expect(showNotification).toHaveBeenCalledOnce()
    expect(load).toHaveBeenCalledOnce()
    expect(button.hasAttribute('data-loading')).toBe(false)
  })

  it('relancée par une autre (enregistrement, changement d’Action) : aucun message d’échec', async () => {
    app(<PageBar title="Clio" />)
    await screen.findByText('Valeur : 1')
    load.mockImplementationOnce(() => new Promise(() => undefined)).mockImplementation(async () => 3)
    fireEvent.click(screen.getByRole('button', { name: 'Actualiser les données' }))
    await act(() => client.invalidateQueries())
    await screen.findByText('Valeur : 3')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Actualiser les données' }).hasAttribute('data-loading')).toBe(false))
    expect(showNotification).not.toHaveBeenCalled()
  })

  it('sans réponse : abandon au bout du délai, les données restent et un message le dit', async () => {
    app(<PageBar title="Clio" />)
    await screen.findByText('Valeur : 1')
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      load.mockImplementation(() => new Promise(() => undefined))
      const button = screen.getByRole('button', { name: 'Actualiser les données' })
      fireEvent.click(button)
      await waitFor(() => expect(button.hasAttribute('data-loading')).toBe(true))
      await act(async () => { vi.advanceTimersByTime(REFRESH_TIMEOUT) })
      await waitFor(() => expect(showNotification).toHaveBeenCalledOnce())
      expect(button.hasAttribute('data-loading')).toBe(false)
      expect(screen.getByText('Valeur : 1')).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })

  it('tirer au-delà du seuil recharge ; en deçà, ou de côté, rien', async () => {
    mobile = true
    app(<PageBar title="Clio" />)
    await screen.findByText('Valeur : 1')
    pull(60)
    pull(150, 200)
    pull(-150)
    expect(load).toHaveBeenCalledOnce()
    pull(150)
    await screen.findByText('Valeur : 2')
  })

  it('ne se déclenche pas quand la page est déjà défilée', async () => {
    app(<PageBar title="Clio" />)
    await screen.findByText('Valeur : 1')
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 40 })
    pull(150)
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 })
    expect(load).toHaveBeenCalledOnce()
  })
})
