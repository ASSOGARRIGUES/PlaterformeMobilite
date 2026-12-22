// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/no-empty-function */
import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { MemoryRouter } from 'react-router-dom'

type ListState = { data?: { pages: { data: unknown[]; total: number }[] }; isLoading?: boolean; isError?: boolean; hasNextPage?: boolean }
const refetch = vi.fn()
// Comme react-query : une promesse (le composant lit le résultat de « Voir plus »)
const fetchNextPage = vi.fn(() => Promise.resolve({ isError: false }))
const useInfiniteList = vi.fn()
let state: ListState = {}

vi.mock('@refinedev/core', () => ({
  useInfiniteList: (args: unknown) => useInfiniteList(args),
  useGo: () => vi.fn(),
}))

import VehicleMobileList from '../components/Vehicle/VehicleMobileList'

const vehicle = (id: number, imat: string, todo: unknown = null) => ({
  id, imat, brand: 'Renault', modele: 'Clio', status: 'available', action: { id: 1, name: 'Garrigues' }, todo,
})

const renderList = (withTodo = true, url = '/vehicle') => render(
  <MantineProvider>
    <MemoryRouter initialEntries={[url]}><VehicleMobileList sortField="imat" withTodo={withTodo} /></MemoryRouter>
  </MantineProvider>,
)

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({ matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false }),
  })
})
beforeEach(() => {
  state = { data: { pages: [{ data: [vehicle(1, 'AB-123-CD', { kind: 'stop', label: 'CT expiré.' }), vehicle(2, 'AB123CD')], total: 2 }] } }
  useInfiniteList.mockImplementation(() => ({ ...state, refetch, fetchNextPage }))
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.useRealTimers()
})

describe('VehicleMobileList (story 5.3)', () => {
  it('des lignes en vrais liens : plaque, « marque modèle · Action », marque « À faire »', () => {
    renderList()
    const links = screen.getAllByRole('link')
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['/vehicle/1', '/vehicle/2'])
    expect(screen.getAllByText('Renault Clio · Garrigues')).toHaveLength(2)
    expect(screen.getByText('Empêche la MàD')).toBeTruthy()
    expect(screen.queryByText('CT expiré.')).toBeNull()
  })

  it('sans garage.view_vehicle : pas de marque « À faire »', () => {
    renderList(false)
    expect(screen.queryByText('Empêche la MàD')).toBeNull()
  })

  it('la recherche part en filtre search ; aucun résultat', () => {
    vi.useFakeTimers()
    renderList()
    fireEvent.change(screen.getByLabelText('Rechercher un véhicule'), { target: { value: 'XY-999' } })
    state = { data: { pages: [{ data: [], total: 0 }] } }
    act(() => { vi.advanceTimersByTime(300) })
    const filters = useInfiniteList.mock.calls.at(-1)?.[0].filters
    expect(filters).toContainEqual({ field: 'search', operator: 'eq', value: 'XY-999' })
    expect(screen.getByText('Aucun véhicule ne correspond à « XY-999 ».')).toBeTruthy()
  })

  it('la recherche de l\'adresse est reprise (retour depuis une fiche)', () => {
    renderList(true, '/vehicle?q=ab%20123')
    expect((screen.getByLabelText('Rechercher un véhicule') as HTMLInputElement).value).toBe('ab 123')
    expect(useInfiniteList.mock.calls.at(-1)?.[0].filters).toContainEqual({ field: 'search', operator: 'eq', value: 'ab 123' })
  })

  it('« Voir plus » charge la suite', () => {
    state = { ...state, hasNextPage: true }
    renderList()
    fireEvent.click(screen.getByRole('button', { name: 'Voir plus' }))
    expect(fetchNextPage).toHaveBeenCalled()
  })

  it('erreur puis « Réessayer »', () => {
    state = { isError: true }
    renderList()
    expect(screen.getByText("La liste des véhicules n'a pas pu être chargée.")).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }))
    expect(refetch).toHaveBeenCalled()
  })
})
