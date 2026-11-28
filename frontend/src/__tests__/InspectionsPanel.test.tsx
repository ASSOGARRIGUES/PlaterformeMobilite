// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/no-empty-function */
import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { MemoryRouter } from 'react-router-dom'
import { InspectionSheet } from '../types/garage'

const go = vi.fn()
const refetch = vi.fn()
const refetchConfig = vi.fn()
const useInspectionList = vi.fn()
let isMobile = true
let permissions: string[] = []
let configState: { config?: { wear_critical_threshold: number; wear_alert_threshold: number }; isError: boolean } = {
  config: { wear_critical_threshold: 2, wear_alert_threshold: 5 },
  isError: false,
}

vi.mock('@refinedev/core', () => ({ useGo: () => go }))
vi.mock('@mantine/hooks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@mantine/hooks')>()),
  useMediaQuery: () => isMobile,
}))
vi.mock('../hooks/garage/useInspectionList', () => ({
  INSPECTION_PAGE_SIZE: 10,
  useInspectionList: (...args: unknown[]) => useInspectionList(...args),
}))
vi.mock('../hooks/garage/useGarageConfig', () => ({
  useGarageConfig: () => ({ ...configState, refetch: refetchConfig }),
}))
vi.mock('../hooks/useAccessControl', () => ({
  default: () => ({ isAuthorized: (perm: string) => permissions.includes(perm) }),
}))

import { InspectionsPanel } from '../components/garage/inspection/InspectionsPanel'

const sheet = (id: number) =>
  ({
    id,
    start_date: '2026-10-03',
    start_mileage: 12000 + id,
    created_by: { first_name: 'Léa', last_name: 'Martin', email: 'lea@example.com' },
    wear_measurements: [],
    oil_ok: true,
    coolant_ok: true,
    washer_ok: true,
    lights_ok: true,
    lights_notes: '',
    damages: [],
    tasks: [],
  }) as unknown as InspectionSheet

/** Simule `useInspectionList` : `total` fiches, la page demandée (ou les `pageSize` premières en mobile). */
function listState({ total = 0, isLoading = false, isError = false } = {}) {
  useInspectionList.mockImplementation((_scope: unknown, { page = 1, pageSize = 10 }: { page?: number; pageSize?: number }) => {
    const all = Array.from({ length: total }, (_, i) => sheet(i + 1))
    return { sheets: all.slice((page - 1) * pageSize, page * pageSize), total, isLoading, isError, refetch }
  })
}

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({ matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false }),
  })
  // mantine-datatable observe la taille du tableau et remonte en haut au changement de page (absents de jsdom)
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  Element.prototype.scrollTo = () => {}
})
beforeEach(() => {
  vi.clearAllMocks()
  isMobile = true
  permissions = []
  configState = { config: { wear_critical_threshold: 2, wear_alert_threshold: 5 }, isError: false }
})
afterEach(cleanup)

const panel = (origin: 'vehicle' | 'contract' = 'vehicle') => (
  <MantineProvider>
    <MemoryRouter>
      <InspectionsPanel origin={origin} originId={4} />
    </MemoryRouter>
  </MantineProvider>
)
const renderPanel = (origin: 'vehicle' | 'contract' = 'vehicle') => render(panel(origin))

const lastCallOptions = () => useInspectionList.mock.calls[useInspectionList.mock.calls.length - 1][1] as { page: number; pageSize: number }

describe('InspectionsPanel', () => {
  it('shows skeleton rows while loading', () => {
    listState({ isLoading: true })
    renderPanel()
    expect(screen.getByLabelText('Chargement des contrôles').getAttribute('aria-busy')).toBe('true')
  })

  it('keeps loading until the garage config is known', () => {
    listState({ total: 2 })
    configState = { config: undefined, isError: false }
    renderPanel()
    expect(screen.getByLabelText('Chargement des contrôles')).toBeTruthy()
  })

  it('shows an error with « Réessayer » that reloads the list and the config', () => {
    listState({ isError: true })
    renderPanel()
    expect(screen.getByRole('alert').textContent).toContain('La connexion au serveur a échoué.')
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }))
    expect(refetch).toHaveBeenCalledTimes(1)
    expect(refetchConfig).toHaveBeenCalledTimes(1)
  })

  it('shows the error state when only the config fails', () => {
    listState({ total: 2 })
    configState = { config: undefined, isError: true }
    renderPanel()
    expect(screen.getByText('Impossible de charger les contrôles')).toBeTruthy()
  })

  it('empty vehicle list: « Nouveau contrôle » only with manage_inspection', () => {
    listState({ total: 0 })
    renderPanel()
    expect(screen.getByText('Aucun contrôle enregistré')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Nouveau contrôle' })).toBeNull()
    cleanup()

    permissions = ['garage.manage_inspection']
    renderPanel()
    fireEvent.click(screen.getByRole('button', { name: 'Nouveau contrôle' }))
    expect(go).toHaveBeenCalledWith({ to: '/garage/inspection/create?vehicle=4' })
  })

  it('empty contract list: dedicated title and never a create button', () => {
    listState({ total: 0 })
    permissions = ['garage.manage_inspection']
    renderPanel('contract')
    expect(screen.getByText('Aucun contrôle pendant ce contrat')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Nouveau contrôle' })).toBeNull()
  })

  it('mobile: « Voir plus · n autres » grows the page size by 10 until everything is shown', () => {
    listState({ total: 23 })
    const { rerender } = renderPanel()
    expect(screen.getAllByRole('listitem')).toHaveLength(10)
    expect(lastCallOptions()).toEqual({ page: 1, pageSize: 10 })

    fireEvent.click(screen.getByRole('button', { name: /Voir plus/ }))
    expect(lastCallOptions()).toEqual({ page: 1, pageSize: 20 })
    expect(screen.getAllByRole('listitem')).toHaveLength(20)
    expect(screen.getByRole('button', { name: /Voir plus/ }).textContent).toContain('3 autres')

    fireEvent.click(screen.getByRole('button', { name: /Voir plus/ }))
    rerender(panel())
    expect(screen.getAllByRole('listitem')).toHaveLength(23)
    expect(screen.queryByRole('button', { name: /Voir plus/ })).toBeNull()
  })

  it('mobile: singular « 1 autre »', () => {
    listState({ total: 11 })
    renderPanel()
    expect(screen.getByRole('button', { name: /Voir plus/ }).textContent).toContain('1 autre')
    expect(screen.getByRole('button', { name: /Voir plus/ }).textContent).not.toContain('autres')
  })

  it('desktop: goes back to the last valid page when the total drops', () => {
    isMobile = false
    listState({ total: 25 })
    const { rerender } = renderPanel()
    fireEvent.click(screen.getByRole('button', { name: '3' }))
    expect(lastCallOptions()).toEqual({ page: 3, pageSize: 10 })

    listState({ total: 15 })
    rerender(panel())
    expect(lastCallOptions()).toEqual({ page: 2, pageSize: 10 })
    expect(screen.getByText('11 - 15 sur 15')).toBeTruthy()
  })
})
