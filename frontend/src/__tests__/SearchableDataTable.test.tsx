// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/no-empty-function */
import { createRef } from 'react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'

vi.mock('@refinedev/core', () => ({
  useParsed: () => ({ params: {} }),
  useTable: () => ({ tableQueryResult: { data: { data: [], total: 0 } }, current: 1, setCurrent: vi.fn(), pageSize: 20, setSorters: vi.fn(), setFilters: vi.fn() }),
}))
vi.mock('mantine-datatable', () => ({ DataTable: () => null }))

import SearchableDataTable from '../components/SearchableDataTable'

const columns = [{ accessor: 'name' }]
const renderTable = (props = {}) => render(<MantineProvider><SearchableDataTable columns={columns} searchPlaceHolder="Rechercher" {...props} /></MantineProvider>)

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({ matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false }),
  })
})
afterEach(cleanup)

describe('SearchableDataTable : searchInputProps (story 9.3)', () => {
  it('sans la propriété : le champ de recherche seul, comme avant', () => {
    const { container } = renderTable()
    expect(container.querySelector('[data-position="right"]')).toBeNull()
    expect(screen.getByLabelText('Rechercher')).toBeTruthy()
  })

  it('avec : bouton dans le champ, ref posée, la saisie marche toujours', () => {
    const ref = createRef<HTMLInputElement>()
    renderTable({ searchInputProps: { ref, rightSection: <button>Scanner</button> } })
    expect(screen.getByText('Scanner')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Rechercher'), { target: { value: 'AB' } })
    expect(ref.current?.value).toBe('AB')
  })
})
