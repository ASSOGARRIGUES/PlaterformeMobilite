// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/no-empty-function */
import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, renderHook, act, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MantineProvider } from '@mantine/core'
import type { ReactNode } from 'react'

// ── Faux Refine : la fiche, les seuils et les envois sont pilotés par chaque test ──
const mutate = vi.fn()
const update = vi.fn()
const go = vi.fn()
let sheet: Record<string, unknown> = {}
vi.mock('@refinedev/core', () => ({
  useApiUrl: () => 'http://api',
  useGo: () => go,
  useInvalidate: () => vi.fn(),
  useShow: () => ({ queryResult: { data: { data: sheet }, isLoading: false, isError: false, refetch: vi.fn() } }),
  useCustom: ({ url }: { url: string }) => ({
    data: { data: url.endsWith('/config/') ? { wear_critical_threshold: 2, wear_alert_threshold: 5 } : [] },
    isLoading: false, isInitialLoading: false, isError: false, refetch: vi.fn(),
  }),
  useList: () => ({ data: { data: [] }, isError: false, refetch: vi.fn() }),
  useOne: () => ({ data: undefined, isLoading: false, isError: false }),
  useCustomMutation: () => ({ mutateAsync: mutate, isLoading: false }),
  useUpdate: () => ({ mutateAsync: update, isLoading: false }),
}))
vi.mock('@mantine/notifications', () => ({ showNotification: vi.fn() }))

// Modales : on garde les props d'ouverture pour rendre le contenu ; closeModal appelle onClose comme Mantine
let opened: { onClose?: () => void; children?: ReactNode } | null = null
vi.mock('@mantine/modals', () => ({
  openModal: (props: typeof opened) => { opened = props },
  closeModal: () => { const props = opened; opened = null; props?.onClose?.() },
}))

import { MaintenanceWarningModal } from '../components/garage/MaintenanceWarningModal'
import { WearStepBody } from '../components/garage/inspection/WearStepBody'
import { askMaintenanceConfirmation, closeMaintenanceConfirmation, isConfirmationRequest } from '../hooks/garage/useBlockingPanel'
import { useInspectionStepper } from '../hooks/garage/useInspectionStepper'
import { useInterventionStepper } from '../hooks/garage/useInterventionStepper'
import { BlockingCondition, MaintenanceConfirmation, MeasurableTask } from '../types/garage'

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({ matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false }),
  })
})
beforeEach(() => {
  vi.clearAllMocks()
  mutate.mockReset()
  update.mockReset()
  opened = null
})
afterEach(cleanup)

const wrap = (ui: ReactNode) => render(<MantineProvider>{ui}</MantineProvider>)

const wear: BlockingCondition = {
  key: 'wear_critical:1:2', code: 'wear_critical', label: 'Plaquettes de frein : usure 1/10 mesurée le 10/12/2026, en dessous du seuil critique.',
  action: "Remplacer la pièce et valider l'intervention.", overridable: true,
}
const confirmation = (rented = false, conditions = [wear]): MaintenanceConfirmation => ({ requires_confirmation: true, blocking_conditions: conditions, vehicle_rented: rented })
const km: BlockingCondition = {
  key: 'km_since_intervention:sheet-4', code: 'km_since_last_intervention', label: '8 500 km depuis la dernière intervention.',
  action: "Réaliser une intervention d'entretien.", overridable: true,
}

describe('MaintenanceWarningModal (maquettes D3 à D5)', () => {
  it('véhicule non loué : passage en maintenance, conditions et action', () => {
    wrap(<MaintenanceWarningModal conditions={[wear]} rented={false} vehicleImat="AB-123-CD" onConfirm={vi.fn()} onCancel={vi.fn()} />)
    expect(screen.getByRole('heading', { name: 'Passage en maintenance' })).toBeTruthy()
    expect(screen.getByText(wear.label)).toBeTruthy()
    expect(screen.getByText(wear.action)).toBeTruthy()
    expect(screen.getByText(/En validant, le véhicule/).textContent).toContain('AB-123-CD passera en maintenance. Aucun contrat')
    expect(screen.queryByText(/référent/)).toBeNull() // véhicule non loué : personne n'est prévenu
  })

  it('véhicule loué : maintenance au retour', () => {
    wrap(<MaintenanceWarningModal conditions={[wear]} rented vehicleImat="AB-123-CD" onConfirm={vi.fn()} onCancel={vi.fn()} />)
    expect(screen.getByRole('heading', { name: 'Maintenance au retour du véhicule' })).toBeTruthy()
    expect(screen.getByText(/est loué : il passera en maintenance à son retour/)).toBeTruthy()
    expect(screen.getByText(/Le référent et les garagistes seront prévenus/)).toBeTruthy()
  })

  it('les deux boutons', () => {
    const onConfirm = vi.fn()
    const onCancel = vi.fn()
    wrap(<MaintenanceWarningModal conditions={[wear]} rented={false} vehicleImat="AB-123-CD" onConfirm={onConfirm} onCancel={onCancel} />)
    fireEvent.click(screen.getByRole('button', { name: 'Modifier la saisie' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer et valider' }))
    expect(onCancel).toHaveBeenCalledOnce()
    expect(onConfirm).toHaveBeenCalledOnce()
  })
})

describe('askMaintenanceConfirmation', () => {
  it('reconnaît la demande de confirmation, pas une fiche validée', () => {
    expect(isConfirmationRequest(confirmation())).toBe(true)
    expect(isConfirmationRequest({ id: 3, status: 'validated', warnings: [] })).toBe(false)
    expect(isConfirmationRequest(undefined)).toBe(false)
  })

  it.each([
    ['Confirmer et valider', true],
    ['Modifier la saisie', false],
  ])('« %s » -> %s', async (button, expected) => {
    const answer = askMaintenanceConfirmation(confirmation(), 'AB-123-CD')
    wrap(opened?.children)
    fireEvent.click(screen.getByRole('button', { name: button }))
    await expect(answer).resolves.toBe(expected)
    expect(opened).toBeNull()
  })

  it('fermée sans réponse (Échap, retour du téléphone) : « plus tard », null (décision de Simon du 2026-12-30)', async () => {
    const answer = askMaintenanceConfirmation(confirmation(), 'AB-123-CD')
    closeMaintenanceConfirmation()
    await expect(answer).resolves.toBeNull()
  })
})

/** Attend l'ouverture de la modale (la demande est asynchrone), puis clique. */
async function clickWhenOpen(button: string) {
  await vi.waitFor(() => expect(opened).not.toBeNull())
  wrap(opened?.children)
  fireEvent.click(screen.getByRole('button', { name: button }))
}

const vehicle = { id: 3, imat: 'AB-123-CD', type: 'voiture', status: 'available' }
const validated = { id: 9, status: 'validated', warnings: [] }

describe('useInspectionStepper.validateSheet (story 4.6)', () => {
  beforeEach(() => {
    sheet = { id: 9, status: 'open', vehicle, current_step: 8, damages: [], tasks: [], wear_measurements: [], created_at: '2026-12-12T08:00:00Z' }
  })
  const setup = () => renderHook(() => useInspectionStepper(9, []))

  it('une demande de confirmation n’est pas une réussite ; « Modifier la saisie » laisse la fiche ouverte', async () => {
    mutate.mockResolvedValueOnce({ data: confirmation() })
    const { result } = setup()
    let done: Promise<void> | undefined
    act(() => { done = result.current.validateSheet() })
    await clickWhenOpen('Modifier la saisie')
    await act(async () => { await done })
    expect(result.current.isDone).toBe(false)
    expect(result.current.stepError).toBeNull()
    expect(mutate).toHaveBeenCalledOnce()
    expect(mutate.mock.calls[0][0]).toMatchObject({ url: 'http://api/garage/inspection/9/validate/', method: 'post', values: {} })
  })

  it('« Confirmer et valider » renvoie la requête avec les clés des conditions montrées', async () => {
    mutate.mockResolvedValueOnce({ data: confirmation() }).mockResolvedValueOnce({ data: validated })
    const { result } = setup()
    let done: Promise<void> | undefined
    act(() => { done = result.current.validateSheet() })
    await clickWhenOpen('Confirmer et valider')
    await act(async () => { await done })
    expect(mutate.mock.calls[1][0]).toMatchObject({ url: 'http://api/garage/inspection/9/validate/', values: { confirmed_conditions: [wear.key] } })
    expect(result.current.isDone).toBe(true)
  })

  it('conditions changées entre-temps : la modale se rouvre avec la nouvelle liste', async () => {
    mutate.mockResolvedValueOnce({ data: confirmation() })
      .mockResolvedValueOnce({ data: confirmation(false, [wear, km]) })
      .mockResolvedValueOnce({ data: validated })
    const { result } = setup()
    let done: Promise<void> | undefined
    act(() => { done = result.current.validateSheet() })
    await clickWhenOpen('Confirmer et valider')
    await vi.waitFor(() => expect(mutate).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(opened).not.toBeNull())
    const reopened = within(wrap(opened?.children).container) // la première modale reste rendue : requêtes limitées à la nouvelle
    expect(reopened.getByText(km.label)).toBeTruthy()
    fireEvent.click(reopened.getByRole('button', { name: 'Confirmer et valider' }))
    await act(async () => { await done })
    expect(mutate.mock.calls[2][0]).toMatchObject({ values: { confirmed_conditions: [wear.key, km.key] } })
    expect(result.current.isDone).toBe(true)
  })

  it('échec de l’envoi confirmé : erreur du stepper, on peut réessayer', async () => {
    mutate.mockResolvedValueOnce({ data: confirmation() }).mockRejectedValueOnce({ message: 'Network Error' })
    const { result } = setup()
    let done: Promise<void> | undefined
    act(() => { done = result.current.validateSheet() })
    await clickWhenOpen('Confirmer et valider')
    await act(async () => { await done })
    expect(result.current.isDone).toBe(false)
    expect(result.current.stepError?.retryable).toBe(true)
    expect(result.current.isBusy).toBe(false)
  })

  it('stepper quitté pendant l’avertissement : modale fermée, pas d’envoi confirmé', async () => {
    mutate.mockResolvedValueOnce({ data: confirmation() })
    const { result, unmount } = setup()
    let done: Promise<void> | undefined
    act(() => { done = result.current.validateSheet() })
    await vi.waitFor(() => expect(opened).not.toBeNull())
    unmount()
    await act(async () => { await done })
    expect(opened).toBeNull()
    expect(mutate).toHaveBeenCalledOnce()
  })

  it('sans condition : validée directement, sans modale', async () => {
    mutate.mockResolvedValueOnce({ data: validated })
    const { result } = setup()
    await act(async () => { await result.current.validateSheet() })
    expect(opened).toBeNull()
    expect(result.current.isDone).toBe(true)
  })
})

describe('useInterventionStepper.validateSheet (story 4.6)', () => {
  beforeEach(() => {
    sheet = { id: 5, status: 'open', vehicle, current_step: 4, tasks: [], created_at: '2026-12-12T08:00:00Z' }
  })
  const setup = () => renderHook(() => useInterventionStepper(5), { wrapper: ({ children }) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider> })
  const content = { current_step: 4, start_date: '2026-12-12', end_date: '2026-12-13' }

  it('un seul envoi (contenu et validation) ; « Modifier la saisie » : pas de redirection, pas d’erreur', async () => {
    mutate.mockResolvedValueOnce({ data: confirmation(true) })
    const { result } = setup()
    let done: Promise<void> | undefined
    act(() => { done = result.current.validateSheet({ start_date: '2026-12-12', end_date: '2026-12-13' }) })
    await clickWhenOpen('Modifier la saisie')
    await act(async () => { await done })
    expect(update).not.toHaveBeenCalled()
    expect(mutate).toHaveBeenCalledOnce()
    expect(mutate.mock.calls[0][0]).toMatchObject({ url: 'http://api/garage/intervention/5/validate/', method: 'post', values: content })
    expect(mutate.mock.calls[0][0].values).not.toHaveProperty('confirmed_conditions')
    expect(go).not.toHaveBeenCalled()
    expect(result.current.stepError).toBeNull()
  })

  it('« Confirmer et valider » : contenu renvoyé avec les clés des conditions, puis redirection', async () => {
    mutate.mockResolvedValueOnce({ data: confirmation() }).mockResolvedValueOnce({ data: validated })
    const { result } = setup()
    let done: Promise<void> | undefined
    act(() => { done = result.current.validateSheet({ start_date: '2026-12-12', end_date: '2026-12-13' }) })
    await clickWhenOpen('Confirmer et valider')
    await act(async () => { await done })
    expect(update).not.toHaveBeenCalled()
    expect(mutate.mock.calls[1][0]).toMatchObject({
      url: 'http://api/garage/intervention/5/validate/', values: { ...content, confirmed_conditions: [wear.key] },
    })
    expect(go).toHaveBeenCalledWith({ to: '/vehicle/3' })
  })

  it('conditions changées entre-temps : la modale se rouvre avec la nouvelle liste', async () => {
    mutate.mockResolvedValueOnce({ data: confirmation() })
      .mockResolvedValueOnce({ data: confirmation(false, [wear, km]) })
      .mockResolvedValueOnce({ data: validated })
    const { result } = setup()
    let done: Promise<void> | undefined
    act(() => { done = result.current.validateSheet() })
    await clickWhenOpen('Confirmer et valider')
    await vi.waitFor(() => expect(mutate).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(opened).not.toBeNull())
    const reopened = within(wrap(opened?.children).container) // la première modale reste rendue : requêtes limitées à la nouvelle
    expect(reopened.getByText(km.label)).toBeTruthy()
    fireEvent.click(reopened.getByRole('button', { name: 'Confirmer et valider' }))
    await act(async () => { await done })
    expect(mutate.mock.calls[2][0]).toMatchObject({ values: { confirmed_conditions: [wear.key, km.key] } })
    expect(go).toHaveBeenCalledWith({ to: '/vehicle/3' })
  })

  it('contenu refusé par le serveur : erreur du stepper, sans modale', async () => {
    mutate.mockRejectedValueOnce({ response: { data: { end_date: ["La date de fin ne peut pas être postérieure à aujourd'hui."] } } })
    const { result } = setup()
    await act(async () => { await result.current.validateSheet({ start_date: '2026-12-12', end_date: '2026-12-31' }) })
    expect(opened).toBeNull()
    expect(go).not.toHaveBeenCalled()
    expect(result.current.stepError).toContain('postérieure à aujourd')
  })

  it('double appui : un seul validate, une seule modale', async () => {
    mutate.mockResolvedValueOnce({ data: confirmation() })
    const { result } = setup()
    let first: Promise<void> | undefined
    let second: Promise<void> | undefined
    act(() => {
      first = result.current.validateSheet()
      second = result.current.validateSheet()
    })
    await clickWhenOpen('Modifier la saisie')
    await act(async () => { await Promise.all([first, second]) })
    expect(mutate).toHaveBeenCalledOnce()
    expect(result.current.isValidating).toBe(false)
  })

  it('stepper quitté pendant l’avertissement : modale fermée, rien n’est renvoyé', async () => {
    mutate.mockResolvedValueOnce({ data: confirmation() })
    const { result, unmount } = setup()
    let done: Promise<void> | undefined
    act(() => { done = result.current.validateSheet() })
    await vi.waitFor(() => expect(opened).not.toBeNull())
    unmount()
    await act(async () => { await done })
    expect(opened).toBeNull()
    expect(mutate).toHaveBeenCalledOnce()
    expect(go).not.toHaveBeenCalled()
  })

  it('échec de l’envoi confirmé : message d’erreur du stepper', async () => {
    mutate.mockResolvedValueOnce({ data: confirmation() }).mockRejectedValueOnce({ message: 'Network Error' })
    const { result } = setup()
    let done: Promise<void> | undefined
    act(() => { done = result.current.validateSheet() })
    await clickWhenOpen('Confirmer et valider')
    await act(async () => { await done })
    expect(go).not.toHaveBeenCalled()
    expect(result.current.stepError).toBeTruthy()
  })
})

describe('bandeau de l’étape Usure (maquettes D1, D2 ; ligne courte, décision du 2026-12-13)', () => {
  const config = { wear_critical_threshold: 2, wear_alert_threshold: 5 }
  const tasks = [{ id: 1, name: 'Plaquettes de frein', icon: 'brake' }, { id: 2, name: 'Pneus', icon: 'tire' }] as unknown as MeasurableTask[]
  const body = (values: Record<number, number>, vehicleStatus?: string) => wrap(
    <WearStepBody tasks={tasks} values={values} onSet={() => {}} page={0} pageSizes={[1, 1]} onPageSizes={() => {}} input="segments"
      config={config} vehicleStatus={vehicleStatus} />,
  )
  const line = () => screen.queryByRole('button', { name: /Le véhicule passera en maintenance/ })

  it('aucune mesure critique : pas de bandeau', () => {
    body({ 1: 4, 2: 9 }, 'available')
    expect(line()).toBeNull()
  })

  it('véhicule disponible : ligne courte, le détail (pièces et valeurs, toutes pages) s’ouvre en la touchant', () => {
    body({ 1: 9, 2: 1 }, 'available')
    const button = line() as HTMLElement
    expect(button.textContent).toBe('Le véhicule passera en maintenance à la validation')
    expect(button.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(button)
    expect(button.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('Pneus : 1/10')).toBeTruthy()
    expect(screen.queryByText(/Plaquettes de frein :/)).toBeNull()
  })

  it('véhicule loué : au retour', () => {
    body({ 1: 1 }, 'rented')
    expect(line()?.textContent).toBe('Le véhicule passera en maintenance à son retour')
  })

  it('véhicule déjà en maintenance : pas de bandeau', () => {
    body({ 1: 0 }, 'maintenance')
    expect(line()).toBeNull()
  })
})
