// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/no-empty-function */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ReactNode, useEffect, useState } from 'react'
import { MantineProvider } from '@mantine/core'
import { MemoryRouter } from 'react-router-dom'
import { useCustom, useList, useOne } from '@refinedev/core'
import { onlineManager } from '@tanstack/react-query'
import axios from 'axios'
import { NetworkHarness, server, setOnline } from './fixtures/networkHarness'
import { isFrameQuery, NetworkGate, pageNetworkState, SLOW_AFTER_MS, useWorksOffline } from '../components/network/NetworkGate'
import { isWaitingForNetwork } from '../components/network/NeedsNetwork'
import RequirePermission from '../components/RequirePermission'
import HomeDashboard from '../pages/dashboard/HomeDashboard'
import { queryClient } from '../providers/queryClient'
import { ACCESS_TOKEN_KEY, API_URL, REFRESH_TOKEN_KEY } from '../constants'

vi.mock('@sentry/react', () => ({ setUser: vi.fn() }))
vi.mock('../dashboards', () => ({
  useHomeDashboard: () => mockedHome(),
}))
let mockedHome: () => unknown = () => null

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({ matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false }),
  })
})
beforeEach(() => {
  server.reset()
  setOnline(true)
  localStorage.setItem(ACCESS_TOKEN_KEY, 'a')
  localStorage.setItem(REFRESH_TOKEN_KEY, 'r')
})
afterEach(() => {
  cleanup()
  queryClient.clear()
  localStorage.clear()
  onlineManager.setOnline(undefined)
  vi.restoreAllMocks()
})

const NEEDS = 'Cette page a besoin du réseau'
const mount = (page: ReactNode, path = '/vehicle/1') =>
  render(
    <MantineProvider>
      <NetworkHarness>
        <MemoryRouter initialEntries={[path]}><NetworkGate>{page}</NetworkGate></MemoryRouter>
      </NetworkHarness>
    </MantineProvider>,
  )

function VehiclePage({ withPanel = false, retry }: { withPanel?: boolean; retry?: false }) {
  const vehicle = useOne<{ imat: string }>({ resource: 'vehicle', id: 1, queryOptions: retry === false ? { retry } : undefined })
  return (
    <div>
      <p>Fiche {vehicle.data?.data.imat ?? '…'}</p>
      {withPanel && <Panel />}
      <input aria-label="saisie" />
    </div>
  )
}
function Panel() {
  const panel = useList({ resource: 'panel' })
  return <p>{panel.data ? 'panneau' : 'panneau absent'}</p>
}

describe('écran « a besoin du réseau » (story 6.2)', () => {
  it('page jamais chargée, hors ligne : l’écran remplace la page, sans rond ; elle s’affiche seule au retour du réseau', async () => {
    server.handler = () => ({ status: 200, data: { imat: 'AB-123-CD' } })
    setOnline(false)
    mount(<VehiclePage />)
    expect(await screen.findByText(NEEDS)).toBeTruthy()
    expect(document.querySelector('.mantine-Loader-root')).toBeNull()
    // La page reste montée, masquée : sa requête repart au retour du réseau
    expect(screen.getByText('Fiche …', { exact: false })).toBeTruthy()
    await act(async () => { setOnline(true) })
    await waitFor(() => expect(screen.queryByText(NEEDS)).toBeNull())
    expect(screen.getByText('Fiche AB-123-CD')).toBeTruthy()
  })

  it('page en cache, panneau manquant : la page n’est pas masquée', async () => {
    queryClient.setQueryData(['data', 'default', 'vehicle', 'one', '1', {}], { data: { imat: 'AB-123-CD' } })
    setOnline(false)
    mount(<VehiclePage withPanel />)
    await new Promise((resolve) => setTimeout(resolve, 700))
    expect(screen.queryByText(NEEDS)).toBeNull()
  })

  it('en ligne, un panneau en 5xx ne masque pas une page qui a ses données', async () => {
    server.handler = (config) => config.url?.includes('panel') ? { status: 502 } : { status: 200, data: { imat: 'AB-123-CD' } }
    mount(<VehiclePage withPanel />)
    await screen.findByText('Fiche AB-123-CD')
    await new Promise((resolve) => setTimeout(resolve, 700))
    expect(screen.queryByText(NEEDS)).toBeNull()
    expect(screen.queryByText('Le chargement est long')).toBeNull()
  })

  it('serveur en panne (5xx) sans aucune donnée : « Le chargement est long », avec « Réessayer »', async () => {
    server.handler = () => ({ status: 503 })
    mount(<VehiclePage />)
    expect(await screen.findByText('Le chargement est long', {}, { timeout: 8000 })).toBeTruthy()
    server.handler = () => ({ status: 200, data: { imat: 'AB-123-CD' } })
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }))
    expect(await screen.findByText('Fiche AB-123-CD')).toBeTruthy()
  }, 15000)

  it('requête refusée (403) : page considérée comme affichée, plus rien ne la masque ensuite', async () => {
    server.handler = () => ({ status: 403, data: { detail: 'Interdit.' } })
    vi.spyOn(axios, 'post').mockResolvedValue({ data: { access: 'a' } }) // renouvellement demandé par Refine sur un 403
    // Sans les nouveaux essais (trois sur un 403, déjà le cas avant la 6.2)
    mount(<VehiclePage retry={false} />)
    await new Promise((resolve) => setTimeout(resolve, 900))
    expect(screen.queryByText(NEEDS)).toBeNull()
    setOnline(false)
    act(() => { void queryClient.resetQueries() })
    await new Promise((resolve) => setTimeout(resolve, 600))
    expect(screen.queryByText(NEEDS)).toBeNull()
  })

  it('page affichée : une actualisation ratée ne la remplace jamais', async () => {
    server.handler = () => ({ status: 200, data: { imat: 'AB-123-CD' } })
    mount(<VehiclePage />)
    await screen.findByText('Fiche AB-123-CD')
    server.handler = () => 'network'
    await act(async () => { await queryClient.refetchQueries() })
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(screen.getByText('Fiche AB-123-CD')).toBeTruthy()
    expect(screen.queryByText(NEEDS)).toBeNull()
  })

  it('une saisie commencée n’est jamais masquée', async () => {
    setOnline(false)
    mount(<VehiclePage />)
    fireEvent.input(screen.getByLabelText('saisie'), { target: { value: 'km' } })
    await new Promise((resolve) => setTimeout(resolve, 700))
    expect(screen.queryByText(NEEDS)).toBeNull()
  })

  it('les requêtes du cadre (droits, Actions) sont ignorées', async () => {
    setOnline(false)
    function FrameOnly() {
      useCustom({ url: `${API_URL}/whoami/`, method: 'get' })
      useCustom({ url: `${API_URL}/user-actions/`, method: 'get' })
      return <p>page statique</p>
    }
    mount(<FrameOnly />)
    await new Promise((resolve) => setTimeout(resolve, 700))
    expect(screen.queryByText(NEEDS)).toBeNull()
  })

  it('premier écran, droits lents : la page n’est pas déclarée affichée avant ses requêtes ; serveur muet ensuite : N1-C', async () => {
    let answerRights: (reply: { status: number; data: unknown }) => void = () => {}
    server.handler = (config) => config.url?.includes('/whoami/')
      ? new Promise((resolve) => { answerRights = resolve })
      : new Promise(() => undefined) // la page n'obtient jamais de réponse
    function Guarded() {
      const rights = useCustom({ url: `${API_URL}/whoami/`, method: 'get' })
      return rights.data ? <VehiclePage /> : <p>droits en lecture</p>
    }
    mount(<Guarded />)
    await new Promise((resolve) => setTimeout(resolve, 800))
    act(() => { answerRights({ status: 200, data: { permissions: [] } }) })
    expect(await screen.findByText('Le chargement est long', {}, { timeout: SLOW_AFTER_MS + 2000 })).toBeTruthy()
  }, 15000)

  it('page sans requête affichée, puis un panneau ouvert hors ligne : la page n’est pas masquée (AC 3)', async () => {
    function Static() {
      const [panel, setPanel] = useState(false)
      useEffect(() => { const timer = setTimeout(() => setPanel(true), 1000); return () => clearTimeout(timer) }, [])
      return <div><p>page statique</p>{panel && <Panel />}</div>
    }
    mount(<Static />)
    await new Promise((resolve) => setTimeout(resolve, 900))
    setOnline(false)
    await new Promise((resolve) => setTimeout(resolve, 900))
    expect(screen.queryByText(NEEDS)).toBeNull()
    expect(screen.getByText('panneau absent')).toBeTruthy()
  })

  it('une page qui sait vivre sans réseau le déclare', async () => {
    setOnline(false)
    function Home() {
      useWorksOffline()
      return <VehiclePage />
    }
    mount(<Home />)
    await new Promise((resolve) => setTimeout(resolve, 700))
    expect(screen.queryByText(NEEDS)).toBeNull()
  })
})

describe('règles de l’écran', () => {
  const paused = { data: undefined, status: 'loading', fetchStatus: 'paused', error: null } as const
  const fetching = { data: undefined, status: 'loading', fetchStatus: 'fetching', error: null } as const
  const cached = { data: { id: 1 }, status: 'success', fetchStatus: 'paused', error: null } as const

  it('masque seulement si aucune requête n’a de données', () => {
    expect(pageNetworkState([paused], 0, false)).toBe('offline')
    expect(pageNetworkState([paused, cached], 0, false)).toBe('page')
  })

  it('« Le chargement est long » au bout de 8 s sans première donnée', () => {
    expect(pageNetworkState([fetching], SLOW_AFTER_MS - 1, true)).toBe('page')
    expect(pageNetworkState([fetching], SLOW_AFTER_MS, true)).toBe('slow')
  })

  it('erreur réseau : « besoin du réseau » hors ligne, « chargement long » en ligne (serveur muet)', () => {
    const failed = { data: undefined, status: 'error', fetchStatus: 'idle', error: { statusCode: 'ECONNABORTED' } } as const
    expect(pageNetworkState([failed], 0, false)).toBe('offline')
    expect(pageNetworkState([failed], 0, true)).toBe('slow')
  })

  it('liste fermée des requêtes du cadre', () => {
    expect(isFrameQuery(['auth', 'check'])).toBe(true)
    expect(isFrameQuery(['auth', 'identity'])).toBe(true)
    expect(isFrameQuery(['data', 'default', 'custom', { method: 'get', url: `${API_URL}/whoami/` }])).toBe(true)
    expect(isFrameQuery(['data', 'default', 'custom', { method: 'get', url: `${API_URL}/user-actions/` }])).toBe(true)
    expect(isFrameQuery(['data', 'default', 'custom', { method: 'get', url: `${API_URL}/garage/config/` }])).toBe(true)
    expect(isFrameQuery(['data', 'default', 'notification', 'list', {}])).toBe(true)
    expect(isFrameQuery(['data', 'default', 'appcom/broadcast', 'list', {}])).toBe(true)
    expect(isFrameQuery(['data', 'default', 'vehicle', 'list', {}])).toBe(false)
    expect(isFrameQuery(['data', 'default', 'custom', { method: 'get', url: `${API_URL}/garage/dashboard/` }])).toBe(false)
  })

  it('page de détail : principale manquante sans réseau, même si une secondaire est en cache', () => {
    const failed = { data: undefined, fetchStatus: 'idle', isError: true, error: { statusCode: 'ERR_NETWORK' } }
    expect(isWaitingForNetwork({ data: undefined, fetchStatus: 'paused' })).toBe('offline')
    setOnline(false)
    expect(isWaitingForNetwork(failed)).toBe('offline')
    // Réseau présent : c'est le serveur qui ne répond pas, jamais « a besoin du réseau »
    setOnline(true)
    expect(isWaitingForNetwork(failed)).toBe('slow')
    expect(isWaitingForNetwork({ data: undefined, fetchStatus: 'idle', isError: true, error: { statusCode: 404 } })).toBe(false)
    expect(isWaitingForNetwork({ data: { id: 1 }, fetchStatus: 'paused' })).toBe(false)
  })
})

describe('droits introuvables sans réseau', () => {
  it('RequirePermission : l’écran réseau, ni rond ni « Vous n’avez pas accès »', async () => {
    setOnline(false)
    render(<MantineProvider><NetworkHarness><MemoryRouter initialEntries={['/contract']}><RequirePermission permKey="api.view_contract"><p>contrats</p></RequirePermission></MemoryRouter></NetworkHarness></MantineProvider>)
    expect(await screen.findByText(NEEDS)).toBeTruthy()
    expect(screen.queryByText("Vous n'avez pas accès à cette page")).toBeNull()
  })

  it('RequirePermission : droits gardés sur l’appareil, la page s’ouvre hors ligne', async () => {
    queryClient.setQueryData(['data', 'default', 'custom', { method: 'get', url: `${API_URL}/whoami/` }], { data: { permissions: ['api.view_contract'] } })
    setOnline(false)
    render(<MantineProvider><NetworkHarness><MemoryRouter initialEntries={['/contract']}><RequirePermission permKey="api.view_contract"><p>contrats</p></RequirePermission></MemoryRouter></NetworkHarness></MantineProvider>)
    expect(await screen.findByText('contrats')).toBeTruthy()
  })

  it('accueil du référent sans droits gardés : « Le tableau de bord a besoin du réseau », sans bouton', async () => {
    mockedHome = () => ({ failure: 'offline' })
    render(<MantineProvider><NetworkHarness><MemoryRouter initialEntries={['/']}><HomeDashboard /></MemoryRouter></NetworkHarness></MantineProvider>)
    expect(await screen.findByText('Le tableau de bord a besoin du réseau')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })
})

describe('droits pas lus, réseau présent (décision de Simon du 2026-12-30)', () => {
  const SLOW = 'Le chargement est long'
  const DENIED = "Vous n'avez pas accès à cette page"
  const guard = () => render(
    <MantineProvider><NetworkHarness><MemoryRouter initialEntries={['/contract']}>
      <RequirePermission permKey="api.view_contract"><p>contrats</p></RequirePermission>
    </MemoryRouter></NetworkHarness></MantineProvider>,
  )
  const rights = () => ({ status: 200, data: { permissions: ['api.view_contract'] } })
  beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }) })
  afterEach(() => { vi.useRealTimers() })

  it('serveur arrêté : « Le chargement est long », jamais « a besoin du réseau » ; « Réessayer » relit les droits', async () => {
    server.handler = () => 'network'
    guard()
    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(screen.getByText(SLOW)).toBeTruthy()
    expect(screen.queryByText(NEEDS)).toBeNull()
    server.handler = rights
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }))
    expect(await screen.findByText('contrats')).toBeTruthy()
  })

  it('erreur du serveur (5xx) : « Le chargement est long » avec « Réessayer »', async () => {
    server.handler = () => ({ status: 502, data: {} })
    guard()
    await act(() => vi.advanceTimersByTimeAsync(SLOW_AFTER_MS + 500))
    expect(screen.getByText(SLOW)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeTruthy()
    expect(screen.queryByText(NEEDS)).toBeNull()
    expect(screen.queryByText(DENIED)).toBeNull()
  })

  it('serveur muet : rond, puis « Le chargement est long » au bout de 8 s ; « Réessayer » relance la lecture en cours', async () => {
    server.handler = () => new Promise(() => {})
    guard()
    await act(() => vi.advanceTimersByTimeAsync(SLOW_AFTER_MS - 500))
    expect(document.querySelector('.mantine-Loader-root')).not.toBeNull()
    expect(screen.queryByText(SLOW)).toBeNull()
    await act(() => vi.advanceTimersByTimeAsync(600))
    expect(screen.getByText(SLOW)).toBeTruthy()
    server.handler = rights
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }))
    expect(await screen.findByText('contrats')).toBeTruthy()
  })

  it('403 : « Vous n’avez pas accès à cette page »', async () => {
    server.handler = () => ({ status: 403, data: { detail: 'Interdit.' } })
    vi.spyOn(axios, 'post').mockRejectedValue({ response: { status: 500 } })
    guard()
    // Trois nouveaux essais (1 s, 2 s, 4 s), comme toute lecture refusée
    await act(() => vi.advanceTimersByTimeAsync(7500))
    expect(screen.getByText(DENIED)).toBeTruthy()
    expect(screen.queryByText(NEEDS)).toBeNull()
    expect(screen.queryByText(SLOW)).toBeNull()
  })

  it('401 : le flux de session (renouvellement en cours), pas d’écran réseau', async () => {
    server.handler = () => ({ status: 401, data: { detail: 'expiré' } })
    vi.spyOn(axios, 'post').mockReturnValue(new Promise(() => {}))
    guard()
    await act(() => vi.advanceTimersByTimeAsync(3000))
    expect(document.querySelector('.mantine-Loader-root')).not.toBeNull()
    expect(screen.queryByText(NEEDS)).toBeNull()
    expect(screen.queryByText(SLOW)).toBeNull()
    expect(screen.queryByText(DENIED)).toBeNull()
  })

  it('accueil : chaque cas son message', async () => {
    mockedHome = () => ({ failure: 'slow' })
    render(<MantineProvider><NetworkHarness><MemoryRouter initialEntries={['/']}><HomeDashboard /></MemoryRouter></NetworkHarness></MantineProvider>)
    expect(await screen.findByText(SLOW)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeTruthy()
    cleanup()
    mockedHome = () => ({ failure: 'forbidden' })
    render(<MantineProvider><NetworkHarness><MemoryRouter initialEntries={['/']}><HomeDashboard /></MemoryRouter></NetworkHarness></MantineProvider>)
    expect(await screen.findByText(DENIED)).toBeTruthy()
  })
})
