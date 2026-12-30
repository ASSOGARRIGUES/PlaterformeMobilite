// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/no-empty-function */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { useOfflinePagination } from '../components/network/useOfflinePagination'

// Tableau piloté par le test : page demandée, résultats affichés (ceux d'avant hors ligne, `isPreviousData`)
const setCurrent = vi.fn()
let table: { current: number; isPreviousData: boolean; rows: { id: number; name: string }[] } = { current: 1, isPreviousData: false, rows: [] }
vi.mock('@refinedev/core', () => ({
  useParsed: () => ({ params: {} }),
  useTable: () => ({
    tableQueryResult: { data: { data: table.rows, total: 28 }, isPreviousData: table.isPreviousData, fetchStatus: 'idle' },
    current: table.current, setCurrent, pageSize: 15, setSorters: vi.fn(), setFilters: vi.fn(),
  }),
}))

import SearchableDataTable from '../components/SearchableDataTable'

let online = true
const goOffline = () => act(() => {
  online = false
  window.dispatchEvent(new Event('offline'))
})
beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({ matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false }),
  })
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  // Le tableau remonte en haut avant d'appeler onPageChange
  Element.prototype.scrollTo = () => {}
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online })
})
beforeEach(() => {
  online = true
  setCurrent.mockReset()
  table = { current: 1, isPreviousData: false, rows: Array.from({ length: 15 }, (_, i) => ({ id: i + 1, name: `Ligne ${i + 1}` })) }
})
afterEach(cleanup)

describe('pagination sans réseau (story 6.2, décision de Simon du 2026-12-30)', () => {
  it('hors ligne : on ne change plus de page ; en ligne, si', () => {
    const { result, rerender } = renderHook(() => useOfflinePagination({ data: {} }, 1, setCurrent))
    result.current.onPageChange(2)
    expect(setCurrent).toHaveBeenCalledWith(2)
    expect(result.current.paginationStyle).toBeUndefined()
    setCurrent.mockReset()
    goOffline()
    rerender()
    result.current.onPageChange(2)
    expect(setCurrent).not.toHaveBeenCalled()
    expect(result.current.paginationStyle).toMatchObject({ pointerEvents: 'none' })
  })

  it('l’indicateur montre la page des résultats affichés, pas celle demandée (coupure juste après le clic)', () => {
    let props = { query: { data: {}, isPreviousData: false }, current: 1 }
    const { result, rerender } = renderHook(() => useOfflinePagination(props.query, props.current, setCurrent))
    expect(result.current.page).toBe(1)
    props = { query: { data: {}, isPreviousData: true }, current: 2 }
    rerender()
    expect(result.current.page).toBe(1)
    // Au retour du réseau, la page 2 arrive : l'indicateur la suit
    props = { query: { data: {}, isPreviousData: false }, current: 2 }
    rerender()
    expect(result.current.page).toBe(2)
  })

  it('tableau : pagination grisée hors ligne, un clic sur une page ne fait rien, texte de la page affichée', () => {
    const view = render(<MantineProvider><SearchableDataTable columns={[{ accessor: 'name' }]} searchPlaceHolder="Rechercher" /></MantineProvider>)
    expect(screen.getByText('1 - 15 / 28')).toBeTruthy()
    goOffline()
    fireEvent.click(screen.getByRole('button', { name: '2' }))
    expect(setCurrent).not.toHaveBeenCalled()
    const pagination = document.querySelector('.mantine-datatable-pagination') as HTMLElement
    expect(pagination.style.pointerEvents).toBe('none')
    // Page 2 demandée (adresse, retour arrière) mais résultats de la page 1 encore affichés
    table = { ...table, current: 2, isPreviousData: true }
    view.rerender(<MantineProvider><SearchableDataTable columns={[{ accessor: 'name' }]} searchPlaceHolder="Rechercher" /></MantineProvider>)
    expect(screen.getByText('1 - 15 / 28')).toBeTruthy()
  })
})
