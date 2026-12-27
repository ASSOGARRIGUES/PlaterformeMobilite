// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/no-empty-function */
import { ReactNode } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { MemoryRouter } from 'react-router-dom'
import type { PlateScanStatus } from '../hooks/vehicle/usePlateScan'

type ListArgs = { resource: string; filters?: { field: string; value: unknown }[]; queryOptions?: { enabled?: boolean } }
const go = vi.fn()
const refetch = vi.fn()
const useList = vi.fn()
const notify = vi.fn()
vi.mock('@mantine/notifications', async (original) => ({
  ...(await original<typeof import('@mantine/notifications')>()), notifications: { show: (notification: unknown) => notify(notification), hide: vi.fn() },
}))
const remove = vi.fn()
let openSheets: unknown[] = []
let fleet: { id: number; imat: string }[] = []
let failing = false
let authorized = true
vi.mock('@refinedev/core', () => ({
  useList: (args: ListArgs) => useList(args),
  useGo: () => go,
  useDelete: () => ({ mutateAsync: remove }),
  useGetIdentity: () => ({ data: { id: 1 } }),
  useInfiniteList: () => ({ data: { pages: [{ data: [], total: 0 }] } }),
}))
vi.mock('../hooks/useAccessControl', () => ({ default: () => ({ isAuthorized: () => authorized }) }))
vi.mock('../context/UserActionsProvider', () => ({ useUserActions: () => ({ current_action: { id: 1, name: 'Garrigues' }, actions: [] }) }))
vi.mock('../components/Vehicle/VehicleAvatar', () => ({ default: () => null }))

let camera = 'live'
vi.mock('../hooks/garage/useRearCamera', () => ({ useRearCamera: () => ({ videoRef: { current: null }, state: camera }) }))

const restart = vi.fn()
let status: PlateScanStatus = 'aiming'
let rejected: string | null = null
let options: { active: boolean; onConfirmed: (plate: string) => void }
vi.mock('../hooks/vehicle/usePlateScan', () => ({
  usePlateScan: (args: typeof options) => { options = args; return { status, restart, rejectedPlate: () => rejected } },
}))

import { StartByPlate } from '../components/garage/start/StartByPlate'
import VehicleMobileList from '../components/Vehicle/VehicleMobileList'

const vehicle = (id: number, imat: string) => ({ id, imat, brand: 'Renault', modele: 'Clio', action: { id, name: `Action ${id}` } })
const wrap = (ui: ReactNode) => render(<MantineProvider><MemoryRouter>{ui}</MemoryRouter></MantineProvider>)
const start = vi.fn(async () => undefined)
const renderPlus = () => wrap(<StartByPlate kind="inspection" start={start} isCreating={false} />)
const plate = () => screen.getByLabelText<HTMLInputElement>('Immatriculation')
const confirm = (text: string) => { status = 'read'; act(() => options.onConfirmed(text)) }
const vehicleSearches = () => useList.mock.calls.map(([args]) => args as ListArgs).filter((args) => args.resource === 'vehicle' && args.queryOptions?.enabled)

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({ matches: query.includes('max-width'), media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false }),
  })
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as never
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: vi.fn() }, configurable: true })
})
beforeEach(() => {
  openSheets = []
  remove.mockReset().mockResolvedValue({})
  fleet = [vehicle(1, 'AB-123-CD'), vehicle(2, 'EF-456-GH'), vehicle(3, 'EF456GH')]
  failing = false
  authorized = true
  camera = 'live'
  status = 'aiming'
  rejected = null
  useList.mockImplementation(({ resource, filters, queryOptions }: ListArgs) => {
    if (resource !== 'vehicle') return { data: { data: openSheets, total: openSheets.length }, isLoading: false }
    if (!queryOptions?.enabled) return { isFetched: false, refetch }
    if (failing) return { isFetched: true, isFetching: false, refetch }
    const wanted = String(filters?.find(({ field }) => field === 'plate')?.value)
    const data = fleet.filter(({ imat }) => imat.replace(/-/g, '').includes(wanted))
    return { data: { data, total: data.length }, isFetched: true, refetch }
  })
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('Bouton + : fiche déjà ouverte (story 5.6)', () => {
  const sheet = {
    id: 7, created_at: '2026-12-20T08:00:00Z', current_step: 5, created_by: { id: 2, first_name: 'paul' },
    damages: [{ photos: [{}, {}] }], tasks: [],
  }
  const openConfirm = async () => {
    openSheets = [sheet]
    renderPlus()
    confirm('AB-123-CD')
    fireEvent.click(await screen.findByRole('button', { name: 'Supprimer et créer un nouveau' }))
    return screen.findByRole('dialog')
  }
  const click = (name: string) => act(async () => { fireEvent.click(screen.getByRole('button', { name })) })

  it('contrôle : confirmation avec les pertes, puis nouvelle fiche', async () => {
    const dialog = await openConfirm()
    expect(dialog.textContent).toMatch(/commencé par Paul,.*1 dégât.*2 photos/)
    await click('Supprimer')
    expect(remove.mock.calls[0][0]).toMatchObject({ resource: 'garage/inspection', id: 7 })
    expect(start).toHaveBeenCalledWith({ vehicleId: 1, imat: 'AB-123-CD' })
  })

  it('échec : rien de créé ; déjà supprimé ailleurs : on crée', async () => {
    await openConfirm()
    remove.mockRejectedValueOnce({ statusCode: 500 })
    await click('Supprimer')
    expect(screen.getByRole('alert').textContent).toContain('Impossible de supprimer le contrôle')
    expect(start).not.toHaveBeenCalled()
    remove.mockRejectedValueOnce({ statusCode: 404 })
    await click('Supprimer')
    expect(start).toHaveBeenCalledOnce()
  })

  it('validé entre-temps : la fenêtre se ferme, le motif est dans une notification', async () => {
    await openConfirm()
    remove.mockRejectedValueOnce({ statusCode: 400 })
    await click('Supprimer')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(notify.mock.lastCall?.[0]).toMatchObject({ message: expect.stringContaining('ne peut plus être supprimé') })
    expect(start).not.toHaveBeenCalled()
  })

  it('intervention : « Reprendre » seul', async () => {
    openSheets = [{ ...sheet, damages: undefined }]
    wrap(<StartByPlate kind="intervention" start={start} isCreating={false} />)
    confirm('AB-123-CD')
    await screen.findByRole('button', { name: 'Reprendre' })
    expect(screen.queryByRole('button', { name: /Supprimer/ })).toBeNull()
  })
})

describe('Bouton + : plaque scannée (story 9.3)', () => {
  it('plaque confirmée : champ rempli, carte du véhicule, rien de créé, lecture arrêtée', async () => {
    renderPlus()
    expect(screen.getByText('Visez la plaque')).toBeTruthy()
    expect(options.active).toBe(true)
    confirm('AB-123-CD')
    await screen.findByText('Commencer le contrôle')
    expect(plate().value).toBe('AB-123-CD')
    expect(options.active).toBe(false)
    expect(start).not.toHaveBeenCalled()
  })

  it('« Scanner à nouveau » : champ vidé, lecture relancée, sans clavier', async () => {
    renderPlus()
    confirm('AB-123-CD')
    fireEvent.click(await screen.findByText('Scanner à nouveau'))
    expect(plate().value).toBe('')
    expect(restart).toHaveBeenCalled()
    expect(document.activeElement).not.toBe(plate())
  })

  it('lecture refusée : aucune recherche ; elle pré-remplit le champ touché et le clavier reste ouvert', async () => {
    status = 'unsure'
    rejected = 'AB-123-CD'
    renderPlus()
    expect(screen.getByText('Rapprochez-vous')).toBeTruthy()
    expect(vehicleSearches()).toHaveLength(0)
    act(() => plate().focus())
    expect(plate().value).toBe('AB-123-CD')
    await screen.findByText(/Renault Clio/)
    expect(document.activeElement).toBe(plate())
    expect(screen.queryByText('Commencer le contrôle')).toBeNull()
    expect(options.active).toBe(false)
  })

  it('pré-remplissage refermé sans y toucher : champ vidé, pas de carte, la lecture reprend', async () => {
    status = 'unsure'
    rejected = 'AB-123-CD'
    renderPlus()
    act(() => plate().focus())
    await screen.findByText(/Renault Clio/)
    act(() => plate().blur())
    expect(plate().value).toBe('')
    expect(screen.queryByText('Commencer le contrôle')).toBeNull()
    await waitFor(() => expect(options.active).toBe(true))
  })

  it('pré-remplissage : la ligne touchée ouvre la carte ; corrigé, il reste', async () => {
    status = 'unsure'
    rejected = 'AB-123-CD'
    renderPlus()
    act(() => plate().focus())
    fireEvent.click(await screen.findByText(/Renault Clio/))
    await screen.findByText('Commencer le contrôle')
    expect(plate().value).toBe('AB-123-CD')
    cleanup()
    renderPlus()
    act(() => plate().focus())
    fireEvent.change(plate(), { target: { value: 'AB-12' } })
    act(() => plate().blur())
    expect(plate().value).toBe('AB-12')
  })

  it('fiche en cours de création : ni « Scanner à nouveau », ni changement de plaque', async () => {
    const ui = (isCreating: boolean) => <MantineProvider><MemoryRouter><StartByPlate kind="inspection" start={start} isCreating={isCreating} /></MemoryRouter></MantineProvider>
    const { rerender } = render(ui(false))
    confirm('AB-123-CD')
    await screen.findByText('Scanner à nouveau')
    rerender(ui(true))
    expect(screen.queryByText('Scanner à nouveau')).toBeNull()
    act(() => plate().focus())
    expect(document.activeElement).not.toBe(plate())
    expect(plate().value).toBe('AB-123-CD')
    expect(screen.getByLabelText('Véhicule trouvé')).toBeTruthy()
  })

  it('ligne touchée puis recherche en échec : la carte seule', async () => {
    renderPlus()
    act(() => plate().focus())
    fireEvent.change(plate(), { target: { value: 'AB12' } })
    const row = await screen.findByText(/Renault Clio/)
    failing = true
    fireEvent.click(row)
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)) })
    expect(screen.getByText('Commencer le contrôle')).toBeTruthy()
    expect(screen.queryByText('Recherche impossible')).toBeNull()
  })

  it('champ déjà commencé : la lecture refusée ne le remplace pas', () => {
    renderPlus()
    act(() => plate().focus())
    fireEvent.change(plate(), { target: { value: 'E' } })
    act(() => plate().blur())
    rejected = 'AB-123-CD'
    act(() => plate().focus())
    expect(plate().value).toBe('E')
  })

  it('deux véhicules de même plaque : une ligne chacun, sans clavier ; la ligne ouvre la carte', async () => {
    renderPlus()
    confirm('EF-456-GH')
    await screen.findByText('2 véhicules ont cette plaque')
    fireEvent.click(screen.getByText('Action 3'))
    await screen.findByText('Commencer le contrôle')
    expect(plate().value).toBe('EF456GH')
  })

  it('retour Android : le clavier se ferme sans retirer le focus, la lecture reprend', () => {
    const viewport = Object.assign(new EventTarget(), { height: 790, offsetTop: 0 })
    const resize = (height: number) => act(() => { viewport.height = height; viewport.dispatchEvent(new Event('resize')) })
    vi.stubGlobal('visualViewport', viewport)
    renderPlus()
    act(() => plate().focus())
    resize(450)
    resize(500) // barre de suggestions masquée : toujours en saisie
    expect(document.activeElement).toBe(plate())
    expect(options.active).toBe(false)
    resize(790)
    expect(document.activeElement).not.toBe(plate())
    expect(options.active).toBe(true)
    vi.unstubAllGlobals()
  })

  it('aucun véhicule : « Scanner à nouveau » en haut et dans la carte', async () => {
    renderPlus()
    confirm('ZZ-999-ZZ')
    await screen.findByText('Aucun véhicule')
    // Même place que pour un véhicule trouvé, sur l'image, et un second dans la carte
    const buttons = screen.getAllByText('Scanner à nouveau')
    expect(buttons.map((button) => !!button.closest('[role="region"]'))).toEqual([false, true])
    fireEvent.click(buttons[1])
    expect(plate().value).toBe('')
    expect(restart).toHaveBeenCalled()
  })

  it('recherche en échec : dite, « Réessayer », la plaque reste', async () => {
    failing = true
    renderPlus()
    confirm('AB-123-CD')
    fireEvent.click(await screen.findByText('Réessayer'))
    expect(refetch).toHaveBeenCalled()
    expect(plate().value).toBe('AB-123-CD')
    expect(screen.queryByText('Aucun véhicule')).toBeNull()
  })

  it('lecture indisponible : la saisie reste, pas de « Scanner à nouveau »', async () => {
    status = 'unavailable'
    renderPlus()
    expect(screen.getByText('Lecture indisponible : tapez la plaque').closest('[role="status"]')).toBeTruthy()
    expect(screen.queryByText('Visez la plaque')).toBeNull()
    act(() => plate().focus())
    fireEvent.change(plate(), { target: { value: 'ZZ999ZZ' } })
    await screen.findByText('Aucun véhicule')
    expect(screen.queryByText('Scanner à nouveau')).toBeNull()
  })
})

describe('Page Véhicules : scanner (story 9.3)', () => {
  const open = () => {
    wrap(<VehicleMobileList sortField="imat" withTodo={false} />)
    fireEvent.click(screen.getByLabelText('Scanner une plaque'))
  }

  it('plaque confirmée : la fiche du véhicule s\'ouvre', async () => {
    open()
    await screen.findByText('Visez la plaque')
    confirm('AB-123-CD')
    await waitFor(() => expect(go).toHaveBeenCalledWith({ to: '/vehicle/1' }))
    expect(go).toHaveBeenCalledOnce()
    expect(screen.queryByText('Scanner une plaque')).toBeNull()
  })

  it('deux véhicules : la ligne touchée ouvre la fiche', async () => {
    open()
    confirm('EF-456-GH')
    fireEvent.click(await screen.findByText('Action 3'))
    await waitFor(() => expect(go).toHaveBeenCalledWith({ to: '/vehicle/3' }))
  })

  it('« Taper la plaque » : scanner fermé, curseur dans la recherche, toujours vide', async () => {
    open()
    fireEvent.click(await screen.findByText('Taper la plaque'))
    const search = screen.getByLabelText<HTMLInputElement>('Rechercher un véhicule')
    await waitFor(() => expect(document.activeElement).toBe(search))
    expect(search.value).toBe('')
    expect(screen.queryByText('Visez la plaque')).toBeNull()
  })

  it('aucun véhicule : l\'Action est nommée pour un référent seulement', async () => {
    authorized = false
    open()
    confirm('ZZ-999-ZZ')
    await screen.findByText('Aucun véhicule dans Garrigues')
    cleanup()
    authorized = true
    status = 'aiming'
    open()
    confirm('ZZ-999-ZZ')
    await screen.findByText('Aucun véhicule')
  })

  it('recherche en échec : « Réessayer » ou « Taper la plaque »', async () => {
    failing = true
    open()
    confirm('AB-123-CD')
    await screen.findByText('Réessayer')
    fireEvent.click(screen.getByText('Taper la plaque'))
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Rechercher un véhicule')))
  })

  it('caméra refusée : dit, et on revient au champ', async () => {
    camera = 'unavailable'
    status = 'unavailable'
    open()
    await screen.findByText('Appareil photo indisponible')
    expect(screen.getByText('Taper la plaque')).toBeTruthy()
  })

  it('retour du téléphone : ferme le scanner', async () => {
    open()
    await screen.findByText('Visez la plaque')
    act(() => window.history.back())
    await waitFor(() => expect(screen.queryByText('Visez la plaque')).toBeNull())
    expect(go).not.toHaveBeenCalled()
  })

  it("sans appareil photo : pas de bouton", () => {
    const devices = navigator.mediaDevices
    Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true })
    wrap(<VehicleMobileList sortField="imat" withTodo={false} />)
    expect(screen.queryByLabelText('Scanner une plaque')).toBeNull()
    Object.defineProperty(navigator, 'mediaDevices', { value: devices, configurable: true })
  })
})
