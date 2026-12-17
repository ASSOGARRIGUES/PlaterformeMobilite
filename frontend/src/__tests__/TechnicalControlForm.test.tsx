// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/no-empty-function */
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { TechnicalControl } from '../types/garage'

let record: TechnicalControl
let readerStatus = 'idle'
const create = vi.fn()
const captureMessage = vi.hoisted(() => vi.fn())
vi.mock('@sentry/react', () => ({ captureMessage }))

vi.mock('@refinedev/core', () => ({
  useGo: () => vi.fn(),
  useInvalidate: () => vi.fn(),
  useCreate: () => ({ mutate: create, isLoading: false }),
  useUpdate: () => ({ mutate: vi.fn(), isLoading: false }),
  useList: () => ({ data: { data: [] } }),
  useOne: ({ resource, queryOptions }: { resource: string; queryOptions?: { enabled?: boolean } }) => (resource === 'vehicle'
    ? { data: { data: { id: 4, brand: 'Renault', modele: 'Clio', imat: 'AB-123-CD', type: 'voiture', kilometer: 120000 } }, isError: false }
    : { data: queryOptions?.enabled === false ? undefined : { data: record }, isError: false }),
}))
vi.mock('../hooks/useAccessControl', () => ({ default: () => ({ isAuthorized: () => true }) }))
vi.mock('../hooks/garage/useGarageConfig', () => ({
  useGarageConfig: () => ({ ctRules: [{ vehicle_type: 'voiture', required: true, periodicity_months: 24 }] }),
}))
const readPv = vi.fn()
vi.mock('../hooks/garage/usePvReader', () => ({
  usePvReader: () => ({ status: readerStatus, progress: 0, reading: null, read: readPv, cancel: vi.fn(), preload: vi.fn() }),
}))
vi.mock('@mantine/hooks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@mantine/hooks')>()),
  useMediaQuery: () => true,
}))

import TechnicalControlForm from '../pages/garage/technicalControl/TechnicalControlForm'

const control = (extra: Partial<TechnicalControl> = {}) => ({
  id: 1, vehicle: 4, kind: 'periodic', original: null, counter_visit: null, date: '2026-06-05', result: 'major_defects',
  expiry_date: '2026-08-04', expiry_date_source: 'computed', mileage: 120000, plate_read: '', center: '', report_number: '',
  created_by: { first_name: 'Karim', last_name: 'B.' }, created_at: '2026-06-05T10:00:00Z',
  scan: { url: 'http://x/api/media/garage/a.pdf?sig=1', kind: 'pdf', size: 600000 },
  defects: [], defect_counts: { critical: 0, major: 0, minor: 0 }, can_edit: true, ...extra,
}) as unknown as TechnicalControl

beforeAll(() => {
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({ matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false }),
  })
})
afterEach(cleanup)

const renderEdit = () => render(
  <MantineProvider>
    <MemoryRouter initialEntries={['/vehicle/4/technical-control/1/edit']}>
      <Routes><Route path="/vehicle/:id/technical-control/:ctId/edit" element={<TechnicalControlForm />} /></Routes>
    </MemoryRouter>
  </MantineProvider>,
)

const expiryInput = () => screen.getByRole('button', { name: 'Date limite de validité' })

describe('TechnicalControlForm — date limite de validité', () => {
  it('S : délai légal calculé, non modifiable', () => {
    record = control()
    renderEdit()
    expect(expiryInput().hasAttribute('data-read-only')).toBe(true)
    expect(screen.getByText(/Délai légal de 2 mois/)).toBeTruthy()
  })

  it('A : modifiable d\'après le PV', () => {
    record = control({ result: 'favorable' as TechnicalControl['result'], expiry_date: '2028-06-04' })
    renderEdit()
    expect(expiryInput().hasAttribute('data-read-only')).toBe(false)
    expect(screen.getByText(/Modifiable si le PV indique autre chose/)).toBeTruthy()
  })
})

describe('TechnicalControlForm — nouveau PV en modification', () => {
  it("sans l'immatriculation lue, l'enregistrement est impossible ; sur mobile, la raison n'occupe pas l'écran", () => {
    renderEdit()
    const button = screen.getByRole('button', { name: /Enregistrer les modifications/ })
    expect(button.getAttribute('aria-disabled')).toBe('true')
    // Pas de texte sous le bouton sur mobile (revue epic 4) : la raison vient dans une notification au toucher
    expect(screen.queryByText(/Pour enregistrer :/)).toBeNull()
  })

  it('remplacer le scan propose de lire le nouveau PV', async () => {
    URL.createObjectURL = () => 'blob:pv'
    URL.revokeObjectURL = () => {}
    record = control()
    renderEdit()
    expect(readPv).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Remplacer' }))
    const input = document.querySelector('input[accept="application/pdf"]') as HTMLInputElement
    const file = new File(['%PDF-1.4'], 'pv.pdf', { type: 'application/pdf' })
    fireEvent.change(input, { target: { files: [file] } })
    await waitFor(() => expect(screen.getByText('Lire le nouveau PV ?')).toBeTruthy())
    expect(readPv).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Lire le PV' }))
    expect(readPv).toHaveBeenCalledWith(file)
  })
})

describe('TechnicalControlForm — CT enregistré après un échec de lecture', () => {
  /** Saisie manuelle complète d'un nouveau CT, puis enregistrement. */
  const createWith = async (status: string) => {
    readerStatus = status
    captureMessage.mockClear()
    create.mockReset()
    create.mockImplementation((_params, { onSuccess }) => onSuccess({ data: control({ id: 7 }) }))
    URL.createObjectURL = () => 'blob:pv'
    render(
      <MantineProvider>
        <MemoryRouter initialEntries={['/vehicle/4/technical-control/create']}>
          <Routes>
            <Route path="/vehicle/:id/technical-control/create" element={<TechnicalControlForm />} />
            <Route path="*" element={null} />
          </Routes>
        </MemoryRouter>
      </MantineProvider>,
    )
    fireEvent.change(document.querySelector('input[accept="application/pdf"]') as HTMLInputElement, {
      target: { files: [new File(['%PDF-1.4'], 'pv.pdf', { type: 'application/pdf' })] },
    })
    fireEvent.click(screen.getByRole('button', { name: /Date du contrôle/ }))
    // Le 1er du mois affiché (le 1er du mois suivant, aussi visible, vient après)
    fireEvent.click((await screen.findAllByRole('button', { name: /^1 / }))[0])
    fireEvent.change(screen.getByLabelText(/Kilométrage relevé/), { target: { value: '121000' } })
    fireEvent.click(screen.getByText('Favorable'))
    fireEvent.change(screen.getByLabelText(/Immatriculation lue sur le PV/), { target: { value: 'AB-123-CD' } })
    const save = screen.getByText('Enregistrer le CT').closest('button') as HTMLElement
    await waitFor(() => expect(save.getAttribute('aria-disabled')).not.toBe('true'))
    expect(captureMessage).not.toHaveBeenCalled()
    fireEvent.click(save)
    expect(create).toHaveBeenCalledOnce()
  }
  afterEach(() => { readerStatus = 'idle' })

  it('lecture ratée : Sentry reçoit les identifiants du CT et du véhicule', async () => {
    await createWith('failed')
    expect(captureMessage).toHaveBeenCalledOnce()
    expect(captureMessage).toHaveBeenCalledWith('CT enregistré après un échec de lecture du PV', {
      level: 'warning',
      tags: { feature: 'pv-reading', technical_control: 7, vehicle: 4 },
      extra: { url: `${window.location.origin}/vehicle/4/technical-control/7` },
    })
  })

  it('sans échec de lecture : rien ne remonte', async () => {
    await createWith('done')
    expect(captureMessage).not.toHaveBeenCalled()
  })
})
