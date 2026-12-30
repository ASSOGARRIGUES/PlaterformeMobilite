// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/no-empty-function */
import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest'
import { render, renderHook, screen, cleanup, fireEvent, act, waitFor } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

// ── Faux Refine : fiche, droits et envois pilotés par chaque test ──
const mutate = vi.fn()
const update = vi.fn()
const remove = vi.fn()
const refetch = vi.fn()
const invalidate = vi.fn()
const go = vi.fn()
const showOptions = vi.fn()
let sheet: Record<string, unknown> | undefined
let loadError: unknown = null
let permissions: string[] = []
let rights: 'known' | 'loading' | 'failed' = 'known'
let openSheets: unknown[] = []
let query: Record<string, unknown> = {}
let catalog: Record<string, unknown> = {}
vi.mock('@refinedev/core', () => ({
  useApiUrl: () => 'http://api',
  useGo: () => go,
  useInvalidate: () => invalidate,
  useGetIdentity: () => ({ data: { id: 1 } }),
  useShow: (options: unknown) => {
    showOptions(options)
    return { queryResult: { data: sheet && { data: sheet }, isLoading: !sheet && !loadError, isError: !!loadError, error: loadError, refetch, ...query } }
  },
  useCustom: ({ url }: { url: string }) => url.endsWith('/whoami/') && rights !== 'known'
    // Droits pas encore lus, ou introuvables (story 6.2)
    ? { data: undefined, isLoading: true, isInitialLoading: rights === 'loading', isError: rights === 'failed', fetchStatus: rights === 'failed' ? 'idle' : 'fetching', refetch: vi.fn() }
    : {
      data: { data: url.endsWith('/config/') ? { wear_critical_threshold: 2, wear_alert_threshold: 5 } : url.endsWith('/whoami/') ? { permissions } : [] },
      isLoading: false, isInitialLoading: false, isError: false, refetch: vi.fn(),
    },
  useList: ({ resource, filters = [] }: { resource: string; filters?: { field: string; value: unknown }[] }) => ({
    data: { data: filters.some((filter) => filter.value === 'open') ? openSheets : [] }, isLoading: false, isError: false, refetch: vi.fn(),
    ...(resource === 'garage/task-catalog' && catalog),
  }),
  useOne: () => ({ data: undefined, isLoading: false, isError: false }),
  useCreate: () => ({ mutateAsync: vi.fn() }),
  useCustomMutation: () => ({ mutateAsync: mutate, isLoading: false }),
  useUpdate: () => ({ mutateAsync: update, isLoading: false }),
  useDelete: () => ({ mutateAsync: remove }),
}))
const show = vi.fn((_notification: unknown, _store?: unknown) => 'id')
const hide = vi.fn()
vi.mock('@mantine/notifications', () => ({
  showNotification: vi.fn(), createNotificationsStore: () => 'store',
  notifications: { show: (notification: unknown, store: unknown) => show(notification, store), hide: (id: unknown, store: unknown) => hide(id, store) },
}))
vi.mock('../components/layout/PageBar', () => ({
  PAGE_HEIGHT: '100vh',
  PageBar: ({ onClose }: { onClose?: () => void }) => <button onClick={onClose}>Fermer</button>,
}))
// Le texte du bandeau hors ligne seulement (AC 19) ; sa place et son retour en ligne sont testés dans OfflineBanner.test
vi.mock('../components/garage/OfflineBanner', () => ({ OfflineBanner: ({ message }: { message?: string }) => (!navigator.onLine && message ? <p>{message}</p> : null) }))
// Fenêtre « maintenance à confirmer » (4.6) pilotée par les tests ; fermée sans réponse comme la vraie (« plus tard » : null)
const maintenanceAnswer: { resolve: ((confirmed: boolean | null) => void) | null } = { resolve: null }
vi.mock('../hooks/garage/useBlockingPanel', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../hooks/garage/useBlockingPanel')>()),
  askMaintenanceConfirmation: () => new Promise<boolean | null>((resolve) => { maintenanceAnswer.resolve = resolve }),
  closeMaintenanceConfirmation: () => { maintenanceAnswer.resolve?.(null); maintenanceAnswer.resolve = null },
  isMaintenanceConfirmationOpen: () => maintenanceAnswer.resolve !== null,
}))
vi.mock('../components/garage/stepper/InterventionSidePanel', () => ({ InterventionSidePanel: () => null }))
vi.mock('../components/Vehicle/VehicleAvatar', () => ({ default: () => null }))
vi.mock('../pages/garage/intervention/InterventionShow', () => ({ InterventionShow: () => <p>consultation</p> }))

import InspectionStepper from '../pages/garage/inspection/InspectionStepper'
import InterventionStepper from '../pages/garage/intervention/InterventionStepper'
import { DeleteSheetConfirm, sheetLosses } from '../components/garage/start/DeleteSheetConfirm'
import { showKeptNotification, showStartedNotification } from '../components/garage/start/startedNotification'
import { useFreshSheet } from '../hooks/garage/sheetSave'
import { REFRESH_TOKEN_KEY } from '../constants'
import { memoryStore, setOfflineStore } from '../offline/store'
import { resetSyncSession, SESSION_META } from '../offline/sync'
import type { OfflineSheet } from '../offline/types'
import { requestSync } from '../hooks/garage/offlineInspection'
import { hasLocalChanges } from '../offline/plan'
import { STORAGE_ERROR_MESSAGE } from '../hooks/garage/useInspectionStepper'

// ── Copie gardée sur l'appareil (story 6.1) : base en mémoire, jeton du compte 1, faux serveur pour l'envoi ──
type Sent = { method: string; url: string; body?: Record<string, unknown> }
let store = memoryStore()
let sent: Sent[] = []
let reply: (call: Sent) => { status: number; body?: unknown } | 'network' = () => ({ status: 200, body: {} })
const fakeFetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const call = { method: (init.method ?? 'GET').toUpperCase(), url: String(input).replace('http://api/', ''), body: init.body ? JSON.parse(String(init.body)) : undefined }
  if (call.url === 'token/refresh/') return new Response(JSON.stringify({ access: 'A' }), { status: 200 })
  if (!online) throw new TypeError('Failed to fetch')
  sent.push(call)
  const answer = reply(call)
  if (answer === 'network') throw new TypeError('Failed to fetch')
  return new Response(answer.status === 204 ? null : JSON.stringify(answer.body ?? {}), { status: answer.status })
})
/** Session de l'envoi, écrite en vrai par `OfflineSync` (monté dans le cadre). */
const startSync = () => store.setMeta(SESSION_META, { refresh: 'R', userId: 1, apiUrl: 'http://api' })
const sentRequests = () => sent.filter((call) => call.method !== 'GET')

let online = true
beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({ matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false }),
  })
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online })
})

const vehicle = { id: 3, imat: 'AB-123-CD', brand: 'Dacia', modele: 'Sandero', type: 'voiture', status: 'available', kilometer: 1000 }
const me = { id: 1, first_name: 'claire' }
const paul = { id: 2, first_name: 'paul' }
const photo = (id: number) => ({ id, url: `http://media/${id}.png` })
const task = { id: 11, sheet: 9, type: 'done', catalog_task: null, name: 'Vidange', description: '', parts: [], photos: [photo(1), photo(2)] }
const intervention = (over = {}) => ({
  id: 9, status: 'open', vehicle, created_by: me, current_step: 1, start_mileage: 1200, start_date: '2026-12-20', end_date: null,
  created_at: '2026-12-20T08:00:00Z', tasks: [], ...over,
})
const inspection = (over = {}) => ({
  id: 9, status: 'open', vehicle, created_by: me, current_step: 1, start_mileage: 1200, start_date: '2026-12-20', damages: [], tasks: [],
  wear_measurements: [], created_at: '2026-12-20T08:00:00Z', lights_ok: true, lights_notes: '', road_test_notes: '', ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  ;[mutate, update, remove].forEach((fn) => fn.mockReset().mockResolvedValue({ data: {} }))
  refetch.mockReset()
  online = true
  loadError = null
  openSheets = []
  query = {}
  catalog = {}
  permissions = ['garage.manage_intervention', 'garage.manage_inspection']
  rights = 'known'
  window.history.replaceState(null, '')
  store = memoryStore()
  setOfflineStore(store)
  resetSyncSession()
  sent = []
  reply = () => ({ status: 200, body: {} })
  vi.stubGlobal('fetch', fakeFetch)
  localStorage.setItem(REFRESH_TOKEN_KEY, `x.${btoa(JSON.stringify({ user_id: 1 }))}.y`)
})
afterEach(cleanup)

const KINDS = [
  { kind: 'intervention', Page: InterventionStepper, make: intervention, title: "Supprimer l'intervention" },
  { kind: 'inspection', Page: InspectionStepper, make: inspection, title: 'Supprimer le contrôle' },
] as const

const open = (Page: () => JSX.Element | null) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MantineProvider>
        <MemoryRouter initialEntries={['/fiche/9']}><Routes><Route path="/fiche/:id" element={<Page />} /><Route path="*" element={<p>ailleurs</p>} /></Routes></MemoryRouter>
      </MantineProvider>
    </QueryClientProvider>,
  )
const button = (name: string | RegExp) => screen.findByRole('button', { name })
const click = async (name: string | RegExp) => { fireEvent.click(await button(name)) }
const askDelete = async () => { await click('Supprimer'); return screen.findByRole('dialog') }
const confirm = async () => { const buttons = await screen.findAllByRole('button', { name: 'Supprimer' }); fireEvent.click(buttons[buttons.length - 1]) }
const phoneBack = () => act(async () => { window.dispatchEvent(new PopStateEvent('popstate')) })

describe.each(KINDS)('sortir d’une fiche en cours : $kind (story 5.6)', ({ kind, Page, make, title }) => {
  it('étape 1 : « Supprimer » en bas ; étapes suivantes : « Retour »', async () => {
    sheet = make()
    open(Page)
    expect(await button('Supprimer')).toBeTruthy()
    cleanup()
    sheet = make({ current_step: 2 })
    open(Page)
    expect(await button('Retour')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Supprimer' })).toBeNull()
  })

  it('la croix pose la question ; « Continuer la saisie » et le retour du téléphone la ferment sans bouger', async () => {
    sheet = make({ current_step: 2 })
    open(Page)
    await click('Fermer')
    const names = (await screen.findByRole('dialog')).querySelectorAll('button')
    expect([...names].map((item) => item.textContent)).toEqual(['Garder pour plus tard', title, 'Continuer la saisie'])
    await click('Continuer la saisie')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await click('Fermer')
    await screen.findByRole('dialog')
    await phoneBack()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(update).not.toHaveBeenCalled()
    expect(go).not.toHaveBeenCalled()
  })

  it('sans le droit : ni bouton, ni question', async () => {
    permissions = []
    sheet = make()
    open(Page)
    await click('Fermer')
    expect(screen.queryByRole('button', { name: /Supprimer/ })).toBeNull()
    // Contrôle : la saisie est d'abord écrite sur le téléphone (story 6.1)
    await waitFor(() => expect(go).toHaveBeenCalledWith({ to: '/garage' }))
  })

  it('droits en chargement ou introuvables (hors ligne) : la question s’ouvre sans « Supprimer » ; refusés : ✕ ferme (story 6.2)', async () => {
    for (const state of ['loading', 'failed'] as const) {
      rights = state
      sheet = make({ current_step: 2 })
      open(Page)
      await click('Fermer')
      const names = (await screen.findByRole('dialog')).querySelectorAll('button')
      expect([...names].map((item) => item.textContent)).toEqual(['Garder pour plus tard', 'Continuer la saisie'])
      expect(go).not.toHaveBeenCalled()
      cleanup()
    }
    rights = 'known'
    permissions = []
    sheet = make()
    open(Page)
    await click('Fermer')
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() => expect(go).toHaveBeenCalledWith({ to: '/garage' }))
  })

  // Contrôle : la saisie est gardée sur le téléphone, voir « contrôle : garder » (story 6.1)
  it.runIf(kind === 'intervention')('hors ligne : « Suivant » échoue tout de suite, puis ✕ ouvre « Quitter la fiche ? » (story 6.2)', async () => {
    sheet = make()
    open(Page)
    fireEvent.change(await screen.findByDisplayValue(/1\s?200/), { target: { value: '1300' } })
    update.mockRejectedValueOnce({ message: "Pas de réseau. Rien n'a été enregistré.", statusCode: 'ERR_NETWORK', network: 'not_sent' })
    await click('Suivant')
    expect(await screen.findByText(/La connexion a échoué/)).toBeTruthy()
    await click('Fermer')
    expect(await button('Garder pour plus tard')).toBeTruthy()
  })

  it('garder sans rien à envoyer : aucune requête, même hors ligne', async () => {
    online = false
    sheet = make()
    open(Page)
    await click('Fermer')
    await click('Garder pour plus tard')
    await waitFor(() => expect(go).toHaveBeenCalledWith({ to: '/garage' }))
    expect(update).not.toHaveBeenCalled()
    expect(mutate).not.toHaveBeenCalled()
  })

  // Contrôle : la saisie est gardée sur le téléphone, voir « contrôle : garder » (story 6.1)
  it.runIf(kind === 'intervention')('garder envoie le kilométrage ; hors ligne, réponse perdue ou en échec, on reste avec un message', async () => {
    sheet = make()
    open(Page)
    fireEvent.change(await screen.findByDisplayValue(/1\s?200/), { target: { value: '1300' } })
    await click('Fermer')
    // Story 6.2 : hors ligne, l'envoi est refusé avant de partir (intercepteur d'axios)
    update.mockRejectedValueOnce({ message: "Pas de réseau. Rien n'a été enregistré.", statusCode: 'ERR_NETWORK', network: 'not_sent' })
    await click('Garder pour plus tard')
    expect((await screen.findByRole('alert')).textContent).toContain("Rien n'a été enregistré")
    // Réponse perdue : peut-être enregistré, pas d'invitation à réessayer (doublons)
    update.mockRejectedValueOnce({ message: 'Réponse non reçue.', statusCode: 'ERR_NETWORK', network: 'unknown' })
    await click('Garder pour plus tard')
    await waitFor(() => expect((screen.getByRole('alert')).textContent).toContain('Réponse non reçue'))
    expect(screen.getByRole('alert').textContent).not.toContain("Rien n'a été enregistré")
    update.mockRejectedValueOnce({ statusCode: 502, response: { status: 502 } })
    await click('Garder pour plus tard')
    await waitFor(() => expect((screen.getByRole('alert')).textContent).toContain("Impossible d'enregistrer"))
    expect(go).not.toHaveBeenCalled()
    await click('Garder pour plus tard')
    await waitFor(() => expect(go).toHaveBeenCalledWith({ to: '/garage' }))
    expect(update.mock.calls[3][0].values).toMatchObject({ start_mileage: 1300 })
  })

  // Contrôle : la saisie est gardée sur le téléphone, voir « contrôle : garder » (story 6.1)
  it.runIf(kind === 'intervention')('une saisie refusée ferme la question et montre l’erreur sur la fiche', async () => {
    sheet = make()
    open(Page)
    fireEvent.change(await screen.findByDisplayValue(/1\s?200/), { target: { value: '5' } })
    update.mockRejectedValueOnce({ statusCode: 400, response: { status: 400, data: { start_mileage: ['Kilométrage trop bas.'] } } })
    await click('Fermer')
    await click('Garder pour plus tard')
    expect(await screen.findByText(/Kilométrage trop bas/)).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(go).not.toHaveBeenCalled()
  })

  it('supprimer : un seul envoi, puis retour au garage ; la fiche n’est plus relue', async () => {
    sheet = make()
    open(Page)
    await askDelete()
    let done: (value: unknown) => void = () => {}
    remove.mockReturnValueOnce(new Promise((resolve) => { done = resolve }))
    await confirm()
    await confirm()
    expect(remove).toHaveBeenCalledOnce()
    expect(remove.mock.calls[0][0]).toMatchObject({ resource: `garage/${kind}`, id: 9 })
    expect(go).not.toHaveBeenCalled()
    expect(showOptions.mock.lastCall?.[0]).toMatchObject({ queryOptions: { enabled: false } })
    await act(async () => done({}))
    // Fenêtre ouverte : l'entrée d'historique posée est retirée avant de quitter
    await phoneBack()
    expect(go).toHaveBeenCalledWith({ to: '/garage', type: 'replace' })
    expect(show).toHaveBeenCalledOnce()
    expect(showOptions.mock.lastCall?.[0]).toMatchObject({ queryOptions: { enabled: false } })
  })

  it('échec : la confirmation reste ouverte ; 404 : sortie ; 400 : fiche relue', async () => {
    sheet = make()
    open(Page)
    await askDelete()
    remove.mockRejectedValueOnce({ statusCode: 500 })
    await confirm()
    expect((await screen.findByRole('alert')).textContent).toContain('Impossible de supprimer')
    expect(go).not.toHaveBeenCalled()
    remove.mockRejectedValueOnce({ statusCode: 404 })
    await confirm()
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ resource: `garage/${kind}`, invalidates: ['list'] }))
    await phoneBack()
    expect(go).toHaveBeenCalledWith({ to: '/garage', type: 'replace' })
    cleanup()
    go.mockClear()
    open(Page)
    await askDelete()
    remove.mockRejectedValueOnce({ statusCode: 400 })
    await confirm()
    await waitFor(() => expect(refetch).toHaveBeenCalled())
    expect(go).not.toHaveBeenCalled()
    expect((show.mock.lastCall?.[0] as { message: string }).message).toMatch(/vient d'être validée? : .* ne peut plus être supprimée?/)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('fiche validée : consultation, ni bouton ni question', async () => {
    sheet = make({ status: 'validated' })
    open(Page)
    expect(await screen.findByText(kind === 'intervention' ? 'consultation' : 'ailleurs')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Supprimer|Fermer/ })).toBeNull()
  })

  // Contrôle : la saisie est gardée sur le téléphone, voir « contrôle : garder » (story 6.1)
  it.runIf(kind === 'intervention')('garder une fiche sans droit : la question reste ; supprimée ailleurs : la fiche est relue', async () => {
    sheet = make()
    open(Page)
    fireEvent.change(await screen.findByDisplayValue(/1\s?200/), { target: { value: '1300' } })
    await click('Fermer')
    update.mockRejectedValueOnce({ statusCode: 403 })
    await click('Garder pour plus tard')
    expect((await screen.findByRole('alert')).textContent).toContain("Vous n'avez pas la permission")
    expect(refetch).not.toHaveBeenCalled()
    update.mockRejectedValueOnce({ statusCode: 404 })
    await click('Garder pour plus tard')
    await waitFor(() => expect(refetch).toHaveBeenCalled())
    expect(go).not.toHaveBeenCalled()
  })

  it('hors ligne : suppression désactivée, avec le motif', async () => {
    sheet = make()
    online = false
    open(Page)
    const dialog = await askDelete()
    expect(dialog.textContent).toContain('Hors ligne')
    await confirm()
    expect(remove).not.toHaveBeenCalled()
  })

  it('ouvrir une fenêtre retire « commencé · Annuler »', async () => {
    sheet = make()
    open(Page)
    showStartedNotification({ kind, id: 9, imat: 'AB-123-CD', onUndo: vi.fn() })
    expect(hide).not.toHaveBeenCalled()
    await askDelete()
    expect(hide).toHaveBeenCalledWith(`sheet-started-${kind}-9`, 'store')
  })

  it('ouvrir une fenêtre retire « gardé »', async () => {
    sheet = make()
    open(Page)
    showKeptNotification(kind, 'AB-123-CD')
    hide.mockClear()
    await askDelete()
    expect(hide).toHaveBeenCalledWith('id', 'store')
  })

  it('fiche d’un collègue : nommé ; fiche supprimée ailleurs : « n’existe plus »', async () => {
    sheet = make({ created_by: paul })
    open(Page)
    expect((await askDelete()).textContent).toContain('par Paul,')
    cleanup()
    sheet = undefined
    loadError = { statusCode: 404 }
    open(Page)
    expect(await screen.findByText(/n'existe plus/)).toBeTruthy()
    cleanup()
    // Fiche supprimée ailleurs sans rien en attente : la copie du téléphone est effacée, l'erreur du serveur se voit
    await waitFor(async () => expect(await store.getSheet(1, 9)).toBeUndefined())
    loadError = { statusCode: 500 }
    open(Page)
    await click('Réessayer')
    expect(refetch).toHaveBeenCalled()
  })
})

describe('intervention : garder', () => {
  it('ouverte hors ligne : la saisie survit au retour du réseau', async () => {
    sheet = intervention()
    query = { fetchStatus: 'paused', isFetchedAfterMount: false }
    const client = new QueryClient()
    const page = () => (
      <QueryClientProvider client={client}>
        <MantineProvider>
          <MemoryRouter initialEntries={['/fiche/9']}><Routes><Route path="/fiche/:id" element={<InterventionStepper />} /></Routes></MemoryRouter>
        </MantineProvider>
      </QueryClientProvider>
    )
    const { rerender } = render(page())
    fireEvent.change(await screen.findByDisplayValue(/1\s?200/), { target: { value: '1300' } })
    query = { fetchStatus: 'fetching', isFetchedAfterMount: false }
    rerender(page())
    expect(screen.getByDisplayValue(/1\s?300/)).toBeTruthy()
    query = { fetchStatus: 'idle', isFetchedAfterMount: true }
    rerender(page())
    expect(screen.getByDisplayValue(/1\s?300/)).toBeTruthy()
  })

  it('une tâche modifiée : la fiche est relue pour la prochaine ouverture', async () => {
    sheet = intervention({ current_step: 2, tasks: [task] })
    mutate.mockResolvedValue({ data: { ...task, description: 'Huile propre' } })
    open(InterventionStepper)
    fireEvent.click(await screen.findByText('Vidange'))
    fireEvent.change(await screen.findByPlaceholderText(/Détails complémentaires/), { target: { value: 'Huile propre' } })
    await click('Fermer')
    await click('Garder pour plus tard')
    await waitFor(() => expect(mutate).toHaveBeenCalledOnce())
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ resource: 'garage/intervention', id: 9, invalidates: ['detail'] }))
  })

  it('date de fin refusée au récapitulatif : retour à l’étape Dates', async () => {
    sheet = intervention({ current_step: 4, end_date: '2026-12-21' })
    open(InterventionStepper)
    await click('Vérifier')
    expect(await button("Valider l'intervention")).toBeTruthy()
    update.mockRejectedValueOnce({ statusCode: 400, response: { status: 400, data: { end_date: ['Date refusée.'] } } })
    // La fiche relue n'a pas de date de fin : celle de l'écran est à envoyer
    sheet = intervention({ current_step: 4, end_date: null })
    await click('Fermer')
    await click('Garder pour plus tard')
    expect(await screen.findByText(/Date refusée/)).toBeTruthy()
    expect(await button('Vérifier')).toBeTruthy()
  })

  it('catalogue pas encore chargé : on attend ; en échec : réessayer. Jamais « vide » à tort', async () => {
    sheet = intervention({ tasks: [task] })
    catalog = { data: undefined, isLoading: true }
    open(InterventionStepper)
    expect(screen.queryByRole('button', { name: 'Supprimer' })).toBeNull()
    cleanup()
    catalog = { data: undefined, isError: true }
    open(InterventionStepper)
    expect(await button('Réessayer')).toBeTruthy()
  })
})

describe('contrôle : garder', () => {
  it('fiche expirée : ni bouton ni question, la croix ferme', async () => {
    sheet = inspection({ is_expired: true })
    open(InspectionStepper)
    expect(await screen.findByText(/expiré/i)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Supprimer/ })).toBeNull()
  })

  it('« Retour » garde la saisie puis l’envoie : le dégât corrigé part, sans passer par Refine (story 6.1)', async () => {
    await startSync()
    sheet = inspection({ current_step: 5, damages: [{ id: 4, description: 'Rayure', photos: [] }], road_test_done: true })
    open(InspectionStepper)
    fireEvent.change(await screen.findByDisplayValue('Rayure'), { target: { value: 'Rayure profonde' } })
    await click('Retour')
    await waitFor(() => expect(sentRequests().some((call) => call.url === 'garage/inspection/9/damages/4/')).toBe(true))
    const damage = sentRequests().find((call) => call.url === 'garage/inspection/9/damages/4/')!
    expect(damage).toMatchObject({ method: 'PATCH', body: { description: 'Rayure profonde' } })
    expect(update).not.toHaveBeenCalled()
    expect(mutate).not.toHaveBeenCalled()
  })

  it('dégât supprimé par « Aucun » puis signalé de nouveau : recréé sans ses anciennes photos, la fiche finit « Enregistré » (revue de code)', async () => {
    await startSync()
    sheet = inspection({ current_step: 5, damages: [{ id: 4, description: 'Rayure', photos: [photo(30)] }], road_test_done: true })
    reply = (call) => call.method === 'DELETE' ? { status: 204 }
      : call.method === 'POST' && call.url === 'garage/inspection/9/damages/' ? { status: 201, body: { id: 5, description: 'Rayure', photos: [] } }
        : { status: 200, body: { ignored_fields: [] } }
    open(InspectionStepper)
    await screen.findByDisplayValue('Rayure')
    fireEvent.click(screen.getByText('Aucun'))
    await click('Suivant')
    await waitFor(() => expect(sentRequests().some((call) => call.method === 'DELETE')).toBe(true))
    await click('Retour')
    fireEvent.click(await screen.findByText('À signaler'))
    await click('Suivant')
    await waitFor(() => expect(sentRequests().some((call) => call.method === 'POST')).toBe(true))
    await act(async () => { await requestSync() })
    await click('Retour')
    await click('Suivant')
    await act(async () => { await requestSync() })
    const kept = (await store.getSheet(1, 9))!
    expect(hasLocalChanges(kept)).toBe(false)
    expect(kept.draft.damages[0]).toMatchObject({ serverId: 5, photos: [] })
  })

  it('« Garder pour plus tard » hors ligne : on sort, la saisie reste sur le téléphone, rien n’est perdu (story 6.1)', async () => {
    await startSync()
    sheet = inspection()
    open(InspectionStepper)
    fireEvent.change(await screen.findByDisplayValue(/1\s?200/), { target: { value: '1300' } })
    online = false
    await click('Fermer')
    await click('Garder pour plus tard')
    await waitFor(() => expect(go).toHaveBeenCalledWith({ to: '/garage' }))
    const kept = await store.getSheet(1, 9)
    expect(kept?.wanted.fields.startMileage).toBe(1300)
    expect(kept?.synced.fields.startMileage).toBe(1200)
    expect(update).not.toHaveBeenCalled()
  })

  it('« Suivant » hors ligne avance tout de suite ; en ligne, un refus d’une valeur garde sur l’étape (E5)', async () => {
    await startSync()
    sheet = inspection()
    online = false
    open(InspectionStepper)
    fireEvent.change(await screen.findByDisplayValue(/1\s?200/), { target: { value: '1300' } })
    await click('Suivant')
    expect(await screen.findByText('État des niveaux moteur.')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toContain('Non synchronisé')
    cleanup()
    online = true
    store = memoryStore()
    setOfflineStore(store)
    await startSync()
    reply = (call) => call.method === 'PATCH' && call.url === 'garage/inspection/9/'
      ? { status: 400, body: { start_mileage: ['Kilométrage trop bas.'] } } : { status: 200, body: {} }
    open(InspectionStepper)
    fireEvent.change(await screen.findByDisplayValue(/1\s?200/), { target: { value: '5' } })
    await click('Suivant')
    expect(await screen.findByText(/Kilométrage trop bas/)).toBeTruthy()
    expect(screen.queryByText('État des niveaux moteur.')).toBeNull()
    expect((await store.getSheet(1, 9))?.failure?.code).toBe('invalid')
  })

  it('réseau faible : « Suivant » attend la réponse 4 s au plus, puis avance ; l’envoi continue (AC 2, revue de code)', async () => {
    await startSync()
    sheet = inspection()
    let answer: (response: Response) => void = () => undefined
    vi.stubGlobal('fetch', (async (input: RequestInfo | URL, init: RequestInit = {}) =>
      (init.method ?? 'GET').toUpperCase() === 'PATCH'
        ? new Promise<Response>((resolve) => { answer = resolve }) : fakeFetch(input, init)) as typeof fetch)
    open(InspectionStepper)
    fireEvent.change(await screen.findByDisplayValue(/1\s?200/), { target: { value: '1300' } })
    const started = Date.now()
    await click('Suivant')
    expect(await screen.findByText('État des niveaux moteur.', undefined, { timeout: 6000 })).toBeTruthy()
    expect(Date.now() - started).toBeGreaterThanOrEqual(3500)
    expect((await store.getSheet(1, 9))?.wanted.fields.startMileage).toBe(1300)
    // La réponse finit par arriver : l'envoi se termine derrière
    await act(async () => { answer(new Response(JSON.stringify({ ignored_fields: [] }), { status: 200 })); await requestSync() })
  }, 10_000)

  it('écriture impossible sur le téléphone : on reste sur l’étape, un message le dit, jamais « Non synchronisé » (AC 3)', async () => {
    await startSync()
    sheet = inspection()
    online = false
    open(InspectionStepper)
    fireEvent.change(await screen.findByDisplayValue(/1\s?200/), { target: { value: '1300' } })
    await waitFor(async () => expect(await store.getSheet(1, 9)).toBeTruthy())
    store.updateSheet = async () => { throw new DOMException('plein', 'QuotaExceededError') }
    await click('Suivant')
    expect(await screen.findByText(STORAGE_ERROR_MESSAGE)).toBeTruthy()
    expect(screen.queryByText('État des niveaux moteur.')).toBeNull()
  })

  it('hors ligne, le bandeau dit que la saisie est gardée sur le téléphone (AC 19)', async () => {
    await startSync()
    sheet = inspection()
    online = false
    open(InspectionStepper)
    await act(async () => { window.dispatchEvent(new Event('offline')) })
    expect((await screen.findAllByText('Hors ligne : gardé sur le téléphone')).length).toBeGreaterThan(0)
  })

  it('supprimer : 204 ou 404 efface la copie du téléphone ; un échec la garde (story 6.1)', async () => {
    sheet = inspection()
    open(InspectionStepper)
    await screen.findByDisplayValue(/1\s?200/)
    await waitFor(async () => expect(await store.getSheet(1, 9)).toBeTruthy())
    await askDelete()
    remove.mockRejectedValueOnce({ statusCode: 500 })
    await confirm()
    expect((await screen.findByRole('alert')).textContent).toContain('Impossible de supprimer')
    expect(await store.getSheet(1, 9)).toBeTruthy()
    remove.mockRejectedValueOnce({ statusCode: 404 })
    await confirm()
    await waitFor(async () => expect(await store.getSheet(1, 9)).toBeUndefined())
  })

  it('rouverte sans réseau : reprise depuis la copie du téléphone, à l’étape gardée', async () => {
    sheet = inspection({ current_step: 2 })
    open(InspectionStepper)
    fireEvent.click(await button('Retour'))
    await screen.findByDisplayValue(/1\s?200/)
    fireEvent.change(screen.getByDisplayValue(/1\s?200/), { target: { value: '1400' } })
    online = false
    await click('Suivant')
    await screen.findByText('État des niveaux moteur.')
    cleanup()
    // Plus de fiche du serveur : la page ne vit que de la copie
    sheet = undefined
    query = { fetchStatus: 'paused' }
    open(InspectionStepper)
    expect(await screen.findByText('État des niveaux moteur.')).toBeTruthy()
    await click('Retour')
    expect(await screen.findByDisplayValue(/1\s?400/)).toBeTruthy()
  })

  it('dégât sans description : la question se ferme, l’erreur est à l’étape Dégâts', async () => {
    sheet = inspection({ current_step: 5, damages: [{ id: 4, description: 'Rayure', photos: [] }] })
    open(InspectionStepper)
    fireEvent.change(await screen.findByDisplayValue('Rayure'), { target: { value: '' } })
    await click('Retour')
    await screen.findByText('Feux, clignotants, stops.')
    await click('Fermer')
    await click('Garder pour plus tard')
    expect(await screen.findByText('Carrosserie, vitrage, intérieur.')).toBeTruthy()
    expect(mutate).not.toHaveBeenCalled()
    expect(go).not.toHaveBeenCalled()
  })
})

describe('contrôle : terminer sans réseau (story 6.1, PR 2)', () => {
  const finishable = (over = {}) => inspection({ current_step: 7, road_test_done: true, damages: [{ id: 4, description: 'Rayure', photos: [] }], ...over })
  const toRecap = async () => {
    open(InspectionStepper)
    await click('Vérifier')
    return button('Terminer')
  }

  it('« Terminer » hors ligne : l’heure du clic est gardée, écran « Contrôle terminé » ; « Modifier » annule la fin', async () => {
    await startSync()
    sheet = finishable()
    online = false
    fireEvent.click(await toRecap())
    expect(await screen.findByText('Contrôle terminé')).toBeTruthy()
    expect(screen.getByText(/validé tout seul au retour du réseau/)).toBeTruthy()
    const finished = await store.getSheet(1, 9)
    expect(finished?.finishedAt).toBeTruthy()
    await click('Modifier')
    expect(await button('Terminer')).toBeTruthy()
    expect((await store.getSheet(1, 9))?.finishedAt).toBeNull()
  })

  it('au retour du réseau, la validation part seule avec l’heure du clic, puis « Fiche enregistrée »', async () => {
    await startSync()
    sheet = finishable()
    online = false
    fireEvent.click(await toRecap())
    await screen.findByText('Contrôle terminé')
    reply = (call) => call.url === 'garage/inspection/9/validate/' ? { status: 200, body: { id: 9, status: 'validated', warnings: [] } } : { status: 200, body: { ignored_fields: [] } }
    online = true
    await act(async () => { window.dispatchEvent(new Event('online')) })
    await act(async () => { await requestSync() })
    await waitFor(() => expect(sentRequests().some((call) => call.url === 'garage/inspection/9/validate/')).toBe(true))
    expect(await screen.findByText('Fiche enregistrée')).toBeTruthy()
    expect(await store.getSheet(1, 9)).toBeUndefined()
    expect(mutate).not.toHaveBeenCalled()
  })

  // La validation part au retour d'un réseau bref, sa réponse se perd, puis le réseau recoupe
  const lostValidation = async () => {
    reply = (call) => call.url.endsWith('validate/') ? 'network' : { status: 200, body: { ignored_fields: [] } }
    online = true
    await act(async () => { await requestSync() })
    online = false
    expect((await store.getSheet(1, 9))?.inflight?.op.type).toBe('validate')
  }

  it('envoi tenté sans réseau : rien n’est « peut-être parti », « Modifier » reste possible', async () => {
    await startSync()
    sheet = finishable()
    online = false
    fireEvent.click(await toRecap())
    await screen.findByText('Contrôle terminé')
    await act(async () => { await requestSync() })
    expect((await store.getSheet(1, 9))?.inflight).toBeNull()
    expect((await button('Modifier')).hasAttribute('disabled')).toBe(false)
  })

  it('validation partie sans réponse, hors ligne : « Modifier » grisé ; relue encore ouverte au retour du réseau, il revient (décision de Simon du 2026-12-30)', async () => {
    await startSync()
    sheet = finishable()
    online = false
    fireEvent.click(await toRecap())
    await screen.findByText('Contrôle terminé')
    await lostValidation()
    expect(await screen.findByText('Validation peut-être passée : attendez le retour du réseau.', {}, { timeout: 5000 })).toBeTruthy()
    expect((await button('Modifier')).hasAttribute('disabled')).toBe(true)
    // Au retour du réseau, la fiche du serveur est relue : encore ouverte, la validation n'est pas passée
    refetch.mockResolvedValue({ data: { data: { ...sheet, status: 'open' } } })
    reply = () => 'network'
    online = true
    await act(async () => { window.dispatchEvent(new Event('online')) })
    await waitFor(async () => expect((await button('Modifier')).hasAttribute('disabled')).toBe(false))
    // Le réseau recoupe : la validation repartira avec la même clé, sa réponse peut de nouveau se perdre
    online = false
    await act(async () => { window.dispatchEvent(new Event('offline')) })
    expect(await screen.findByText('Validation peut-être passée : attendez le retour du réseau.')).toBeTruthy()
    expect((await button('Modifier')).hasAttribute('disabled')).toBe(true)
    online = true
    await act(async () => { window.dispatchEvent(new Event('online')) })
    await waitFor(async () => expect((await button('Modifier')).hasAttribute('disabled')).toBe(false))
    await click('Modifier')
    await button('Valider la fiche')
    expect((await store.getSheet(1, 9))?.inflight).toBeNull()
    expect((await store.getSheet(1, 9))?.finishedAt).toBeNull()
  }, 15_000)

  it('« Terminer » avec un dégât sans description : refusé, la validation ne partirait pas sans lui (revue de code)', async () => {
    await startSync()
    sheet = finishable({ damages: [{ id: 4, description: '', photos: [] }] })
    online = false
    fireEvent.click(await toRecap())
    expect(await screen.findByText(/description manquante/)).toBeTruthy()
    expect(screen.queryByText('Contrôle terminé')).toBeNull()
    expect((await store.getSheet(1, 9))?.finishedAt ?? null).toBeNull()
  })

  it('relecture en échec (React Query rend alors la fiche du cache, ouverte) : « Modifier » reste grisé, relu au tour suivant', async () => {
    await startSync()
    sheet = finishable()
    online = false
    fireEvent.click(await toRecap())
    await screen.findByText('Contrôle terminé')
    await lostValidation()
    refetch.mockResolvedValue({ isError: true, data: { data: { ...sheet, status: 'open' } } })
    reply = () => 'network'
    online = true
    await act(async () => { window.dispatchEvent(new Event('online')) })
    await waitFor(() => expect(refetch).toHaveBeenCalled(), { timeout: 5000 })
    expect(await screen.findByText('Validation peut-être passée : vérification en cours.')).toBeTruthy()
    expect((await button('Modifier')).hasAttribute('disabled')).toBe(true)
    // La lecture suivante réussit, encore ouverte : « Modifier » revient
    refetch.mockResolvedValue({ data: { data: { ...sheet, status: 'open' } } })
    await waitFor(async () => expect((await button('Modifier')).hasAttribute('disabled')).toBe(false), { timeout: 5000 })
    expect((await store.getSheet(1, 9))?.finishedAt).toBeTruthy()
  }, 15_000)

  it('validation partie sans réponse : au retour du réseau, la fiche relue validée suffit, « Fiche enregistrée » (revue de code)', async () => {
    await startSync()
    sheet = finishable()
    online = false
    fireEvent.click(await toRecap())
    await screen.findByText('Contrôle terminé')
    await lostValidation()
    // La validation était passée ; sa réponse s'est perdue
    refetch.mockResolvedValue({ data: { data: { ...sheet, status: 'validated' } } })
    reply = () => 'network'
    online = true
    await act(async () => { window.dispatchEvent(new Event('online')) })
    expect(await screen.findByText('Fiche enregistrée', {}, { timeout: 5000 })).toBeTruthy()
    expect(await store.getSheet(1, 9)).toBeUndefined()
  }, 15_000)

  it('kilométrage refusé après « Terminer » : la fin est gardée ; corrigé, la validation repart seule', async () => {
    await startSync()
    sheet = finishable()
    open(InspectionStepper)
    await button('Vérifier')
    await waitFor(async () => expect(await store.getSheet(1, 9)).toBeTruthy())
    cleanup()
    const mileage = (value: number) => (current: OfflineSheet | undefined) => current && {
      ...current,
      draft: { ...current.draft, fields: { ...current.draft.fields, startMileage: value } },
      wanted: { ...current.wanted, fields: { ...current.wanted.fields, startMileage: value } },
    }
    // Saisi sans réseau, pas encore envoyé
    await store.updateSheet(1, 9, mileage(5))
    online = false
    fireEvent.click(await toRecap())
    await screen.findByText('Contrôle terminé')
    reply = (call) => call.method === 'PATCH' && call.url === 'garage/inspection/9/'
      ? { status: 400, body: { start_mileage: ['Kilométrage trop bas.'] } } : { status: 200, body: {} }
    online = true
    await act(async () => { await requestSync() })
    expect(await screen.findByText(/Kilométrage trop bas/)).toBeTruthy()
    const refused = await store.getSheet(1, 9)
    expect(refused?.failure?.code).toBe('invalid')
    expect(refused?.finishedAt).toBeTruthy()
    expect(screen.queryByText('Contrôle terminé')).toBeNull()
    expect(sentRequests().some((call) => call.url.endsWith('validate/'))).toBe(false)
    // Corrigé : le refus est levé, la fin reste, tout repart, validation comprise
    reply = (call) => call.url.endsWith('validate/') ? { status: 200, body: { id: 9, status: 'validated', warnings: [] } } : { status: 200, body: { ignored_fields: [] } }
    await store.updateSheet(1, 9, (current) => current && { ...mileage(1300)(current)!, failure: null })
    await act(async () => { await requestSync() })
    expect(sentRequests().filter((call) => call.url.endsWith('validate/'))).toHaveLength(1)
    expect(await screen.findByText('Fiche enregistrée', {}, { timeout: 5000 })).toBeTruthy()
  }, 20_000)

  const waitingMaintenance = async () => {
    await startSync()
    sheet = finishable()
    online = false
    fireEvent.click(await toRecap())
    await screen.findByText('Contrôle terminé')
    const confirmation = { requires_confirmation: true, vehicle_rented: false, blocking_conditions: [{ key: 'wear:1', code: 'wear_critical', message: 'Pneus' }] }
    await store.updateSheet(1, 9, (current) => current && { ...current, failure: { code: 'maintenance', message: '', confirmation } as never })
    cleanup()
    maintenanceAnswer.resolve = null
    open(InspectionStepper)
    await waitFor(() => expect(maintenanceAnswer.resolve).not.toBeNull())
  }

  it('maintenance à confirmer, page quittée pendant la fenêtre : « Terminer » n’est pas annulé (revue de code)', async () => {
    await waitingMaintenance()
    cleanup()
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)) })
    const kept = (await store.getSheet(1, 9))!
    expect(kept.finishedAt).toBeTruthy()
    expect(kept.failure?.code).toBe('maintenance')
  })

  it('maintenance à confirmer, bouton retour du téléphone : « plus tard », rien n’est annulé (décision de Simon du 2026-12-30)', async () => {
    await waitingMaintenance()
    const before = (await store.getSheet(1, 9))!
    go.mockClear()
    await phoneBack()
    // L'accueil remplace la fiche : un second retour n'y ramène pas (boucle vue sur l'émulateur le 2026-12-30)
    await waitFor(() => expect(go).toHaveBeenCalledWith({ to: '/garage', type: 'replace' }))
    expect(go).not.toHaveBeenCalledWith({ to: '/garage' })
    expect(maintenanceAnswer.resolve).toBeNull()
    const kept = (await store.getSheet(1, 9))!
    expect(kept.finishedAt).toBe(before.finishedAt)
    expect(kept.failure?.code).toBe('maintenance')
    // La fenêtre se rouvre à la prochaine ouverture de la fiche
    cleanup()
    open(InspectionStepper)
    await waitFor(() => expect(maintenanceAnswer.resolve).not.toBeNull())
  })

  it('maintenance à confirmer, fermée sans réponse (Échap) : l’entrée du bouton retour est retirée, puis l’accueil remplace la fiche', async () => {
    await waitingMaintenance()
    await waitFor(() => expect(window.history.state?.stepGuard).toBe(true))
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => { window.dispatchEvent(new PopStateEvent('popstate')) })
    go.mockClear()
    await act(async () => { maintenanceAnswer.resolve!(null) })
    await waitFor(() => expect(go).toHaveBeenCalledWith({ to: '/garage', type: 'replace' }))
    expect(back).toHaveBeenCalledTimes(1)
    expect((await store.getSheet(1, 9))?.failure?.code).toBe('maintenance')
    back.mockRestore()
  })

  it('maintenance à confirmer, « Modifier la saisie » : seul ce bouton annule « Terminer »', async () => {
    await waitingMaintenance()
    await act(async () => { maintenanceAnswer.resolve!(false) })
    await waitFor(async () => expect((await store.getSheet(1, 9))?.finishedAt).toBeNull())
    expect((await store.getSheet(1, 9))?.failure).toBeNull()
  })

  it('maintenance à confirmer, « Confirmer et valider » : la validation repart avec les conditions, à l’heure du premier clic', async () => {
    await waitingMaintenance()
    const finishedAt = (await store.getSheet(1, 9))!.finishedAt
    await act(async () => { maintenanceAnswer.resolve!(true) })
    await waitFor(async () => expect((await store.getSheet(1, 9))?.confirmedConditions).toEqual(['wear:1']))
    const kept = (await store.getSheet(1, 9))!
    expect(kept.failure).toBeNull()
    expect(kept.finishedAt).toBe(finishedAt)
  })

  it('terminé à temps, 24 h passées : « Modifier » n’est plus proposé', async () => {
    await startSync()
    sheet = finishable()
    online = false
    fireEvent.click(await toRecap())
    await screen.findByText('Contrôle terminé')
    cleanup()
    await store.updateSheet(1, 9, (current) => current && { ...current, expiresAt: new Date(Date.now() - 60_000).toISOString() })
    sheet = finishable({ is_expired: true })
    open(InspectionStepper)
    expect(await screen.findByText('Contrôle terminé')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Modifier' })).toBeNull()
  })

  it('terminé à temps puis vu expiré par le serveur : jamais « Contrôle expiré »', async () => {
    await startSync()
    sheet = finishable()
    online = false
    fireEvent.click(await toRecap())
    await screen.findByText('Contrôle terminé')
    cleanup()
    sheet = finishable({ is_expired: true })
    open(InspectionStepper)
    expect(await screen.findByText('Contrôle terminé')).toBeTruthy()
    expect(screen.queryByText(/expiré/i)).toBeNull()
  })

  it('plus de 24 h après l’ouverture : « Terminer » n’est plus proposé', async () => {
    await startSync()
    sheet = finishable()
    open(InspectionStepper)
    await click('Vérifier')
    await waitFor(async () => expect(await store.getSheet(1, 9)).toBeTruthy())
    cleanup()
    await store.updateSheet(1, 9, (current) => current && { ...current, expiresAt: new Date(Date.now() - 60_000).toISOString(), draft: { ...current.draft, fields: { ...current.draft.fields, roadTestNotes: 'bruit' } } })
    sheet = undefined
    query = { fetchStatus: 'paused' }
    online = false
    open(InspectionStepper)
    await screen.findByText(/expiré/i)
    expect(screen.queryByRole('button', { name: 'Terminer' })).toBeNull()
  })
})

describe('confirmation : ce qui sera perdu', () => {
  const labels = (content: Parameters<typeof sheetLosses>[0]) => sheetLosses(content).map((loss) => `${loss.count} ${loss.label}`)
  it('compte ce qui est à l’écran, au singulier ou au pluriel, sans les zéros', () => {
    expect(labels({ tasks: [{ photos: ['http://a', 'data:b'] }, { photos: ['data:c'] }] })).toEqual(['2 tâches', '3 photos'])
    expect(labels({ damages: [{ photos: ['data:a'] }], operations: [{ photos: [] }] })).toEqual(['1 dégât', '1 opération à prévoir', '1 photo'])
    expect(labels({ tasks: [] })).toEqual([])
  })

  const text = (kind: 'inspection' | 'intervention', content = {}) => {
    render(<MantineProvider><DeleteSheetConfirm opened kind={kind} imat="AB-123-CD" content={content} isDeleting={false} onCancel={vi.fn()} onConfirm={vi.fn()} /></MantineProvider>)
    return screen.getByRole('dialog').textContent
  }
  it('intervention vide : le dit ; contrôle : jamais « vide »', () => {
    expect(text('intervention')).toContain('est vide : aucune tâche, aucune photo.')
    cleanup()
    expect(text('inspection')).toContain('sera supprimé avec toutes ses saisies.')
  })

  it('depuis la fiche : tâches et photos de l’intervention', async () => {
    sheet = intervention({ tasks: [task, { ...task, id: 12, type: 'planned', photos: [] }] })
    open(InterventionStepper)
    const dialog = await askDelete()
    expect(dialog.textContent).toContain('2 tâches')
    expect(dialog.textContent).toContain('2 photos')
  })
})

describe('useFreshSheet', () => {
  const data = { data: { id: 9 } }
  const fetching = { data, fetchStatus: 'fetching', isFetchedAfterMount: false }
  it('attend la relecture en cours ; une fois lue, rend la fiche', () => {
    const { result, rerender } = renderHook((props) => useFreshSheet(props), { initialProps: fetching })
    expect(result.current).toBeUndefined()
    rerender({ ...fetching, isFetchedAfterMount: true })
    expect(result.current).toBe(data.data)
  })
  it('hors ligne, sert le cache, et ne le retire plus au retour du réseau', () => {
    const { result, rerender } = renderHook((props) => useFreshSheet(props), { initialProps: { ...fetching, fetchStatus: 'paused' } })
    expect(result.current).toBe(data.data)
    rerender(fetching)
    expect(result.current).toBe(data.data)
  })
  it('intervention (`fromServer`) : jamais le cache après une relecture ratée ou coupée ; hors ligne, le cache sert', () => {
    const fromServer = (props: Record<string, unknown>) => useFreshSheet(props, { fromServer: true })
    const { result, rerender } = renderHook(fromServer, { initialProps: fetching as Record<string, unknown> })
    expect(result.current).toBeUndefined()
    // « Réessayer » : la relecture est coupée puis relancée, la requête repasse un instant au repos avec le cache
    rerender({ data, fetchStatus: 'idle', isFetchedAfterMount: false })
    expect(result.current).toBeUndefined()
    // Délai dépassé : échec, le cache reste là mais ne sert pas
    rerender({ data, fetchStatus: 'idle', isFetchedAfterMount: true, isError: true })
    expect(result.current).toBeUndefined()
    rerender({ data, fetchStatus: 'idle', isFetchedAfterMount: true, isError: false })
    expect(result.current).toBe(data.data)
    const offline = renderHook(fromServer, { initialProps: { ...fetching, fetchStatus: 'paused' } as Record<string, unknown> })
    expect(offline.result.current).toBe(data.data)
  })
})

describe('intervention, serveur lent (décision de Simon du 2026-12-30)', () => {
  beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }) })
  afterEach(() => { vi.useRealTimers() })

  it('fiche en cache : attend le serveur, puis « Le chargement est long » au bout de 8 s, « Réessayer » relit', async () => {
    sheet = intervention()
    query = { fetchStatus: 'fetching', isFetchedAfterMount: false }
    open(InterventionStepper)
    await act(() => vi.advanceTimersByTimeAsync(7500))
    expect(screen.queryByText('Le chargement est long')).toBeNull()
    expect(screen.queryByRole('button', { name: /Suivant/ })).toBeNull()
    await act(() => vi.advanceTimersByTimeAsync(600))
    expect(screen.getByText('Le chargement est long')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }))
    await waitFor(() => expect(refetch).toHaveBeenCalled())
    // Le compteur repart : 8 s de plus avant de le redire
    expect(screen.queryByText('Le chargement est long')).toBeNull()
  })

  it('relecture en échec sans réponse : le message tout de suite, jamais la fiche du cache', async () => {
    sheet = intervention()
    loadError = { statusCode: 'ECONNABORTED' }
    query = { fetchStatus: 'idle', isFetchedAfterMount: true }
    open(InterventionStepper)
    expect(await screen.findByText('Le chargement est long')).toBeTruthy()
    expect(screen.queryByText(/Impossible de charger/)).toBeNull()
  })
})
