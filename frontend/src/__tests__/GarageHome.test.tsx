// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/no-empty-function */
import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { AlertTrigger, DashboardVehicle } from '../types/garage'

type QueryState = { data?: { data: unknown }; isLoading?: boolean; isError?: boolean; isFetching?: boolean }
const refetch = vi.fn()
const useCustom = vi.fn()
let dashboard: QueryState = {}
let vehiclesState: QueryState = {}
let isMobile = false
let isStandalone = true
let permissions: string[] = ['garage.view_vehicle']

vi.mock('@refinedev/core', () => ({
  useApiUrl: () => '/api',
  useGetIdentity: () => ({ data: { id: 7 } }),
  useCustom: (args: { url: string }) => useCustom(args),
}))
vi.mock('../hooks/useMobileLayout', () => ({ useIsMobileLayout: () => isMobile, useIsStandalone: () => isStandalone }))
vi.mock('../hooks/useAccessControl', () => ({
  default: () => ({ isAuthorized: (perm: string) => permissions.includes(perm), isLoading: false }),
}))
vi.mock('../components/garage/OpenSheetBanner', () => ({ OpenSheetBanner: ({ kind = 'intervention' }) => <div>bandeau {kind}</div> }))
vi.mock('../components/layout/PageBar', () => ({
  PageBar: ({ title, subtitle }: { title: string; subtitle: string }) => <header>{title} — {subtitle}</header>,
}))

import GarageHome from '../pages/garage/GarageHome'
import { recentVehiclesKey } from '../hooks/garage/useRecentVehicles'

const trigger = (code: string, label: string, due: number | null = null): AlertTrigger =>
  ({ code, key: `${code}:${label}`, label, title: label, detail: `Détail ${label}`, action: `Action ${label}`, due_in_days: due })

const vehicle = (id: number, imat: string, level: string, triggers: AlertTrigger[], extra: Partial<DashboardVehicle> = {}) =>
  ({ id, imat, label: 'Renault Clio', type: 'voiture', status: 'available', action_name: 'A', mad_end_date: null, level,
    triggers, to_plan: [], open_intervention_id: null, ...extra }) as unknown as DashboardVehicle

const FLEET = [
  vehicle(1, 'AA-401-AA', 'blocking', [trigger('ct_immobilized', 'CT expiré')]),
  vehicle(2, 'BB-402-BB', 'imminent', [trigger('wear_alert', 'Pneus : usure 4/10')], {
    status: 'rented', mad_end_date: '2026-12-20',
  } as Partial<DashboardVehicle>),
  vehicle(3, 'CC-403-CC', 'to_plan', [], {
    status: 'maintenance', to_plan: [{ code: 'to_plan', key: 'to_plan:9', label: 'Rétroviseur', title: 'Rétroviseur', detail: 'noté le 01/12/2026', action: null, due_in_days: null }],
  } as Partial<DashboardVehicle>),
]

const Address = () => {
  const { pathname, search } = useLocation()
  return <output>{pathname + search}</output>
}
const renderPage = () => render(
  <MantineProvider><MemoryRouter><GarageHome /><Address /></MemoryRouter></MantineProvider>,
)
const urls = () => useCustom.mock.calls.map(([args]) => args.url)

beforeAll(() => {
  // Utilisé par DataTable, absent de jsdom
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    // Requête vide : vraie comme dans un navigateur (DataTable s'en sert pour afficher ses cellules)
    value: (query: string) => ({ matches: query === '', media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false }),
  })
})

beforeEach(() => {
  localStorage.clear()
  isMobile = false
  isStandalone = true
  permissions = ['garage.view_vehicle']
  dashboard = { data: { data: FLEET } }
  vehiclesState = {}
  useCustom.mockImplementation((args: { url: string; queryOptions?: { enabled?: boolean } }) => {
    if (args.url.endsWith('/garage/dashboard/')) return { ...dashboard, refetch }
    return args.queryOptions?.enabled === false ? {} : vehiclesState
  })
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('GarageHome — PC de l\'atelier', () => {
  it('bandeaux, puis une ligne par véhicule, le plus grave d\'abord ; lien vers la fiche', () => {
    permissions = ['garage.view_vehicle', 'garage.view_inspectionsheet']
    renderPage()
    expect(screen.getByText(/^Tableau de bord — Garage · /)).toBeTruthy()
    expect(screen.getByText('bandeau intervention')).toBeTruthy()
    expect(screen.getByText('bandeau controle')).toBeTruthy()
    const rows = screen.getAllByRole('row').slice(1)
    expect(rows.map((row) => within(row).getAllByRole('cell').slice(1, 3).map((cell) => cell.textContent))).toEqual([
      ['CT expiréDétail CT expiré', ''], ['Pneus : usure 4/10Détail Pneus : usure 4/10', ''], ['', 'Rétroviseurnoté le 01/12/2026'],
    ])
    expect(within(rows[0]).getByText('Empêche la MàD')).toBeTruthy()
    expect(within(rows[1]).queryByText('Empêche la MàD')).toBeNull()
    expect(within(rows[1]).getByText('retour le 20/12')).toBeTruthy()
    expect(within(rows[0]).getByRole('link', { name: 'AA-401-AA' }).getAttribute('href')).toBe('/vehicle/1?tab=technical-controls')
    expect(screen.queryByRole('button', { name: /Nouvelle intervention|Nouveau contrôle/ })).toBeNull()
  })

  it('un clic sur la ligne ouvre la fiche', () => {
    renderPage()
    fireEvent.click(screen.getByText('Détail Pneus : usure 4/10'))
    expect(screen.getByText('/vehicle/2?tab=maintenance')).toBeTruthy()
  })

  it('en MàD malgré un blocage : dit autrement, et en premier', () => {
    dashboard = { data: { data: [FLEET[0], vehicle(4, 'ZZ-404-ZZ', 'blocking', [trigger('wear_critical', 'Freins')], {
      status: 'rented' } as Partial<DashboardVehicle>)] } }
    renderPage()
    const [first, second] = screen.getAllByRole('row').slice(1)
    expect(within(first).getByText('En MàD malgré un blocage')).toBeTruthy()
    expect(within(second).getByText('Empêche la MàD')).toBeTruthy()
  })

  it('« Empêche la MàD » seulement à côté d\'un travail qui bloque', () => {
    dashboard = { data: { data: [vehicle(5, 'EE-405-EE', 'blocking', [trigger('wear_critical', 'Freins')], {
      status: 'maintenance', to_plan: [trigger('to_plan', 'Biellettes')] } as Partial<DashboardVehicle>)] } }
    renderPage()
    expect(screen.getByText('Empêche la MàD')).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: /À prévoir/ }))
    expect(screen.getByText('Biellettes')).toBeTruthy()
    expect(screen.queryByText('Empêche la MàD')).toBeNull()
  })

  it('la plaque est un lien au clavier, qui ouvre la fiche une seule fois', () => {
    renderPage()
    const link = screen.getByRole('link', { name: 'AA-401-AA' })
    link.focus()
    expect(document.activeElement).toBe(link)
    fireEvent.click(link)
    expect(screen.getByText('/vehicle/1?tab=technical-controls')).toBeTruthy()
  })

  it('filtres avec leurs comptes, puce à 0 désactivée, « Rien dans ce filtre. »', () => {
    renderPage()
    expect(screen.getByRole('radio', { name: /Tout 3/ })).toBeTruthy()
    expect((screen.getByRole('radio', { name: /Fiches ouvertes 0/ }) as HTMLInputElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('radio', { name: /Contrôle technique 1/ }))
    expect(screen.getAllByRole('row')).toHaveLength(2)
    fireEvent.click(screen.getByRole('radio', { name: /Usure 1/ }))
    expect(screen.getByText('BB-402-BB')).toBeTruthy()
    // Le seul véhicule du filtre est à disposition : masqué, le filtre reste choisi et ne montre plus rien
    fireEvent.click(screen.getByRole('checkbox', { name: 'Masquer les véhicules en MàD' }))
    expect(localStorage.getItem('garage.dashboard.hideMad.7')).toBe('1')
    expect(screen.getByText('Rien dans ce filtre.')).toBeTruthy()
    expect((screen.getByRole('radio', { name: /Usure 0/ }) as HTMLInputElement).disabled).toBe(false)
    expect((screen.getByRole('radio', { name: /Contrôle technique 1/ }) as HTMLInputElement).disabled).toBe(false)
    fireEvent.click(screen.getByRole('radio', { name: /Tout 2/ }))
    expect(screen.queryByText('BB-402-BB')).toBeNull()
    expect(screen.getAllByRole('row')).toHaveLength(3)
  })

  it('case « Masquer » relue pour l\'utilisateur', () => {
    localStorage.setItem('garage.dashboard.hideMad.7', '1')
    renderPage()
    expect((screen.getByRole('checkbox', { name: 'Masquer les véhicules en MàD' }) as HTMLInputElement).checked).toBe(true)
    expect(screen.queryByText('BB-402-BB')).toBeNull()
  })

  it('relu toutes les 5 minutes et au retour sur l\'onglet', () => {
    renderPage()
    const args = useCustom.mock.calls.find(([call]) => call.url.endsWith('/garage/dashboard/'))?.[0]
    expect(args.queryOptions).toEqual({ refetchInterval: 5 * 60 * 1000, refetchOnWindowFocus: true })
  })

  it('tout est masqué par la case MàD : le dit au lieu de « rien à faire »', () => {
    localStorage.setItem('garage.dashboard.hideMad.7', '1')
    dashboard = { data: { data: [FLEET[1]] } }
    renderPage()
    expect(screen.getByText('Tout ce qui reste à faire concerne des véhicules en MàD (masqués).')).toBeTruthy()
    expect(screen.queryByText(/Rien en retard/)).toBeNull()
  })

  it('rien à faire', () => {
    dashboard = { data: { data: [] } }
    renderPage()
    expect(screen.getByText('Rien en retard ni proche de l\'échéance. Le détail de chaque véhicule reste sur sa fiche.')).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('erreur, puis Réessayer', () => {
    dashboard = { isError: true }
    renderPage()
    expect(screen.getByText('Le tableau de bord n\'a pas pu être chargé.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }))
    expect(refetch).toHaveBeenCalled()
  })
})

describe('GarageHome — téléphone', () => {
  beforeEach(() => {
    isMobile = true
  })

  it('les véhicules ouverts récemment, avec leur statut relu en ligne ; aucun appel au tableau de bord', () => {
    localStorage.setItem(recentVehiclesKey(7), JSON.stringify([
      { id: 2, imat: 'BB-402-BB', label: 'Peugeot 208', openedAt: new Date().toISOString() },
      { id: 1, imat: 'AA-401-AA', label: 'Renault Clio', openedAt: new Date().toISOString() },
      { id: 9, imat: 'ZZ-999-ZZ', label: 'Archivé', openedAt: new Date().toISOString() },
    ]))
    vehiclesState = { data: { data: { count: 2, next: null, previous: null, results: [
      { id: 1, imat: 'AA-401-AA', label: 'Renault Clio', status: 'maintenance' },
      { id: 2, imat: 'BB-402-BB', label: 'Peugeot 208', status: 'available' },
    ] } } }
    renderPage()
    expect(urls()).not.toContain('/api/garage/dashboard/')
    expect(useCustom.mock.calls.at(-1)?.[0].config.query.ids).toBe('2,1')
    const links = screen.getAllByRole('link')
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['/vehicle/2', '/vehicle/1'])
    expect(within(links[1]).getByText('Maintenance')).toBeTruthy()
    expect(within(links[0]).getByText(/^Consulté /)).toBeTruthy()
    expect(JSON.parse(localStorage.getItem(recentVehiclesKey(7)) ?? '[]').map((v: { id: number }) => v.id)).toEqual([2, 1])
  })

  it('plaque relue en ligne ; rien n\'est retiré pendant une relecture', () => {
    localStorage.setItem(recentVehiclesKey(7), JSON.stringify([
      { id: 1, imat: 'AA-401-AX', label: 'Renault Clio', openedAt: new Date().toISOString() },
      { id: 2, imat: 'BB-402-BB', label: 'Peugeot 208', openedAt: new Date().toISOString() },
    ]))
    // Données en cache relues : le véhicule 2 n'y est pas, mais la réponse n'est pas fraîche
    vehiclesState = { data: { data: { count: 1, next: null, previous: null, results: [{ id: 1, imat: 'AA-401-AA', label: 'Renault Clio', status: 'available' }] } }, isFetching: true }
    renderPage()
    expect(screen.getByText('AA-401-AA')).toBeTruthy()
    expect(screen.queryByText('AA-401-AX')).toBeNull()
    expect(JSON.parse(localStorage.getItem(recentVehiclesKey(7)) ?? '[]')).toHaveLength(2)
  })

  it('hors ligne : les lignes sans badge', () => {
    localStorage.setItem(recentVehiclesKey(7), JSON.stringify([{ id: 1, imat: 'AA-401-AA', label: 'Renault Clio', openedAt: new Date().toISOString() }]))
    vehiclesState = { isError: true }
    renderPage()
    expect(screen.getByRole('link', { name: /AA-401-AA/ })).toBeTruthy()
    expect(screen.queryByText('Maintenance')).toBeNull()
  })

  it('première ouverture : PWA puis navigateur', () => {
    renderPage()
    expect(screen.getByText(/touchez/).textContent).toContain('Pour commencer, touchez + en bas de l\'écran.')
    expect(urls()).not.toContain('/api/garage/dashboard/')
    cleanup()
    isStandalone = false
    renderPage()
    expect(screen.getByText(/ouvrez un véhicule depuis le menu Véhicules\./)).toBeTruthy()
  })

  it('sans garage.view_vehicle : le statut n\'est pas demandé', () => {
    permissions = []
    localStorage.setItem(recentVehiclesKey(7), JSON.stringify([{ id: 1, imat: 'AA-401-AA', label: 'Renault Clio', openedAt: new Date().toISOString() }]))
    renderPage()
    expect(useCustom.mock.calls.at(-1)?.[0].queryOptions.enabled).toBe(false)
  })
})
