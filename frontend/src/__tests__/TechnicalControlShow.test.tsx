// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/no-empty-function */
import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { TechnicalControl } from '../types/garage'

const go = vi.fn()
let record: TechnicalControl | undefined

vi.mock('@refinedev/core', () => ({
  useGo: () => go,
  useShow: () => ({ queryResult: { data: record ? { data: record } : undefined, isError: false, error: null, refetch: vi.fn() } }),
  useOne: () => ({ data: { data: { id: 4, brand: 'Renault', modele: 'Clio', imat: 'AB-123-CD' } } }),
}))
vi.mock('@mantine/hooks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@mantine/hooks')>()),
  useMediaQuery: () => true,
}))

import TechnicalControlShow from '../pages/garage/technicalControl/TechnicalControlShow'

const control = (extra: Partial<TechnicalControl> = {}) => ({
  id: 1, vehicle: 4, kind: 'periodic', original: null, counter_visit: null, date: '2026-06-05', result: 'major_defects',
  expiry_date: '2026-08-04', expiry_date_source: 'computed', mileage: 120000, plate_read: 'AB 123 CD', center: 'Autosur', report_number: 'PV-1',
  created_by: { first_name: 'Karim', last_name: 'B.' }, scan: { url: 'http://x/api/media/garage/a.pdf?sig=1', kind: 'pdf', size: 600000 },
  defects: [
    { id: 1, severity: 'minor', label: 'Essuie-glace usé', code: '3.3' },
    { id: 2, severity: 'major', label: 'Feu stop', code: '' },
  ],
  defect_counts: { critical: 0, major: 1, minor: 1 }, can_edit: false, ...extra,
}) as unknown as TechnicalControl

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({ matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false }),
  })
})
beforeEach(() => { vi.clearAllMocks() })
afterEach(cleanup)

const renderShow = () => render(
  <MantineProvider>
    <MemoryRouter initialEntries={['/vehicle/4/technical-control/1']}>
      <Routes><Route path="/vehicle/:id/technical-control/:ctId" element={<TechnicalControlShow />} /></Routes>
    </MemoryRouter>
  </MantineProvider>,
)

describe('TechnicalControlShow', () => {
  it('défaillances triées de la plus grave à la moins grave, PV en dernier', () => {
    record = control()
    renderShow()
    expect(screen.getByText('CT du 05/06/2026')).toBeTruthy()
    const labels = screen.getAllByRole('listitem').map((item) => item.textContent)
    expect(labels[0]).toContain('Feu stop')
    expect(labels[1]).toContain('Essuie-glace usé')
    expect(screen.getByRole('link', { name: 'Ouvrir le PV' }).getAttribute('href')).toBe('http://x/api/media/garage/a.pdf?sig=1')
    expect(screen.queryByText(/Ne correspond pas/)).toBeNull()
  })

  it('lien vers la contre-visite qui a suivi', () => {
    record = control({ counter_visit: { id: 2, date: '2026-07-04', result: 'favorable' } } as Partial<TechnicalControl>)
    renderShow()
    fireEvent.click(screen.getByText(/Contre-visite faite le/))
    expect(go).toHaveBeenCalledWith({ to: '/vehicle/4/technical-control/2' })
  })

  it('« Modifier » seulement si can_edit', () => {
    record = control()
    renderShow()
    expect(screen.queryByRole('button', { name: 'Modifier' })).toBeNull()
    cleanup()
    record = control({ can_edit: true })
    renderShow()
    fireEvent.click(screen.getByRole('button', { name: 'Modifier' }))
    expect(go).toHaveBeenCalledWith({ to: '/vehicle/4/technical-control/1/edit' })
  })

  it('immatriculation lue différente : alerte', () => {
    record = control({ plate_read: 'XX-999-YY' })
    renderShow()
    expect(screen.getByText(/Ne correspond pas à l'immatriculation du véhicule/)).toBeTruthy()
  })
})
