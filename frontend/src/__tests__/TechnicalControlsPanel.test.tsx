// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/no-empty-function */
import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { TechnicalControl, VehicleTechnicalControl } from '../types/garage'

const go = vi.fn()
const refetch = vi.fn()
let listState: { data?: { data: TechnicalControl[] }; isLoading: boolean; isError: boolean } = { isLoading: false, isError: false }
let isMobile = true
let permissions: string[] = []

vi.mock('@refinedev/core', () => ({ useGo: () => go, useList: () => ({ ...listState, refetch }) }))
vi.mock('@mantine/hooks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@mantine/hooks')>()),
  useMediaQuery: () => isMobile,
}))
vi.mock('../hooks/useAccessControl', () => ({
  default: () => ({ isAuthorized: (perm: string) => permissions.includes(perm) }),
}))

import { TechnicalControlsPanel } from '../components/garage/technicalControl/TechnicalControlsPanel'

const control = (id: number, extra: Partial<TechnicalControl> = {}) => ({
  id, vehicle: 4, kind: 'periodic', original: null, counter_visit: null, date: '2026-06-05', result: 'favorable',
  expiry_date: '2028-06-04', expiry_date_source: 'computed', mileage: 120000, defect_counts: { critical: 0, major: 0, minor: 0 },
  defects: [], can_edit: false, ...extra,
}) as unknown as TechnicalControl

const summary = (extra: Partial<VehicleTechnicalControl> = {}) => ({
  id: 1, date: '2026-06-05', kind: 'periodic', result: 'major_defects', expiry_date: '2026-08-04', status: 'counter_visit_pending',
  immobilized_reason: null, counter_visit_deadline: '2026-08-04', ...extra,
}) as VehicleTechnicalControl

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({ matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false }),
  })
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  Element.prototype.scrollTo = () => {}
})
beforeEach(() => {
  vi.clearAllMocks()
  isMobile = true
  permissions = ['garage.view_technicalcontrol']
  listState = { isLoading: false, isError: false, data: { data: [] } }
})
afterEach(cleanup)

const renderPanel = (s: VehicleTechnicalControl | null = null) =>
  render(<MantineProvider><TechnicalControlsPanel vehicleId={4} summary={s} /></MantineProvider>)

describe('TechnicalControlsPanel', () => {
  it('chargement puis erreur avec « Réessayer »', () => {
    listState = { isLoading: true, isError: false }
    renderPanel()
    expect(screen.getByLabelText('Chargement des contrôles techniques').getAttribute('aria-busy')).toBe('true')
    cleanup()
    listState = { isLoading: false, isError: true }
    renderPanel()
    expect(screen.getByRole('alert').textContent).toContain('La connexion au serveur a échoué.')
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }))
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('vide : « Ajouter un CT » seulement avec add_technicalcontrol', () => {
    renderPanel()
    expect(screen.getByText('Aucun contrôle technique enregistré')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Ajouter un CT' })).toBeNull()
    cleanup()
    permissions.push('garage.add_technicalcontrol')
    renderPanel()
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter un CT' }))
    expect(go).toHaveBeenCalledWith({ to: '/vehicle/4/technical-control/create' })
  })

  it('vide et CT non requis : le dit', () => {
    renderPanel(summary({ id: null, status: 'not_required' as VehicleTechnicalControl['status'] }))
    expect(screen.getByText('CT non requis pour ce type de véhicule.')).toBeTruthy()
  })

  it('liste : résultat, défaillances, contre-visite rattachée, « Voir le CT » et « Modifier » selon can_edit', () => {
    listState.data = { data: [
      control(2, { kind: 'counter_visit', original: { id: 1, date: '2026-06-05', result: 'major_defects' }, date: '2026-07-04', can_edit: true } as Partial<TechnicalControl>),
      control(1, { result: 'major_defects', defect_counts: { critical: 0, major: 2, minor: 1 } } as Partial<TechnicalControl>),
    ] }
    renderPanel(summary({ id: 2, status: 'valid' as VehicleTechnicalControl['status'], result: 'favorable' as VehicleTechnicalControl['result'], expiry_date: '2028-06-04' }))
    // La contre-visite vient sous son CT d'origine
    const rows = screen.getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    expect(within(rows[1]).getByText('Contre-visite du CT du 05/06/2026')).toBeTruthy()
    expect(within(rows[1]).getByRole('button', { name: 'Modifier' })).toBeTruthy()
    expect(within(rows[0]).queryByRole('button', { name: 'Modifier' })).toBeNull()
    expect(within(rows[0]).getByText('2 majeures')).toBeTruthy()
    expect(within(rows[0]).getByText('1 mineure')).toBeTruthy()
    fireEvent.click(within(rows[0]).getByRole('button', { name: 'Voir le CT' }))
    expect(go).toHaveBeenCalledWith({ to: '/vehicle/4/technical-control/1' })
    expect(screen.getByText("CT valide jusqu'au 04/06/2028")).toBeTruthy()
  })

  it('contre-visite en attente : la carte propose la contre-visite avec le CT d’origine présélectionné', () => {
    permissions.push('garage.add_technicalcontrol')
    listState.data = { data: [control(1, { result: 'major_defects' } as Partial<TechnicalControl>)] }
    renderPanel(summary())
    expect(screen.getByRole('status').textContent).toContain('Contre-visite avant le 04/08/2026')
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer la contre-visite' }))
    expect(go).toHaveBeenCalledWith({ to: '/vehicle/4/technical-control/create?counter_visit_of=1' })
  })

  it('contre-visite non faite : la carte propose un nouveau CT', () => {
    permissions.push('garage.add_technicalcontrol')
    listState.data = { data: [control(1, { result: 'major_defects' } as Partial<TechnicalControl>)] }
    renderPanel(summary({ status: 'immobilized' as VehicleTechnicalControl['status'], immobilized_reason: 'counter_visit_overdue' as VehicleTechnicalControl['immobilized_reason'] }))
    expect(screen.queryByRole('button', { name: 'Enregistrer la contre-visite' })).toBeNull()
    expect(within(screen.getByRole('status')).getByRole('button', { name: 'Ajouter un CT' })).toBeTruthy()
  })

  it('desktop : la ligne du tableau ouvre le détail', () => {
    isMobile = false
    listState.data = { data: [control(1)] }
    renderPanel(summary({ status: 'valid' as VehicleTechnicalControl['status'] }))
    fireEvent.click(screen.getByLabelText('CT du 05/06/2026'))
    expect(go).toHaveBeenCalledWith({ to: '/vehicle/4/technical-control/1' })
  })
})
