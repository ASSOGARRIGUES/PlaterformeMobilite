// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/no-empty-function */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { DefectSeverityEnum, MaintenanceSheetKindEnum } from '../types/schema.d'

// Contre-visite du CT 5 (CT d'origine 2, dont la défaillance « Freins » a un signalement encore ouvert, tâche 40)
const CONTROL = { id: 5, vehicle: 1, can_edit: true, original: { id: 2 }, defects: [{ id: 1, severity: DefectSeverityEnum.major, label: 'Freins', code: '1.2', signalements: [] }] }
const ORIGINAL = { id: 2, date: '2026-10-01', defects: [{ id: 7, severity: DefectSeverityEnum.major, label: 'Freins', code: '1.2', signalements: [{ id: 40 }] }] }
const SUMMARY = { signalements: [{ sheet_kind: MaintenanceSheetKindEnum.technical_control, sheet_id: 2, task_id: 40 }], tasks: [] }
let offline = true
const paused = { data: undefined, isError: false, fetchStatus: 'paused' }

vi.mock('@refinedev/core', () => ({
  useInvalidate: () => vi.fn(),
  useUpdate: () => ({ mutate: vi.fn(), isLoading: false }),
  useGo: () => vi.fn(),
  useList: () => ({ data: { data: [] } }),
  useOne: ({ resource, id }: { resource: string; id?: string | number }) => {
    if (resource === 'vehicle') return { data: { data: { id: 1, type: 'voiture' } }, fetchStatus: 'idle' }
    if (resource === 'garage/maintenance') return offline ? paused : { data: { data: SUMMARY }, fetchStatus: 'idle' }
    if (String(id) === '2') return offline ? paused : { data: { data: ORIGINAL }, fetchStatus: 'idle' }
    return { data: { data: CONTROL }, fetchStatus: 'idle' }
  },
}))
let rightsFailure: string | undefined
vi.mock('../hooks/useAccessControl', () => ({ default: () => ({ isAuthorized: () => true, isLoading: rightsFailure === 'slow', rightsFailure }) }))
vi.mock('../hooks/useReturnTo', () => ({ useReturnTo: () => vi.fn() }))
vi.mock('../components/layout/PageBar', () => ({ PageBar: () => null }))
vi.mock('react-router-dom', async (actual) => ({ ...(await actual<typeof import('react-router-dom')>()), useParams: () => ({ id: '1', ctId: '5' }) }))

import TechnicalControlSignalements from '../pages/garage/technicalControl/TechnicalControlSignalements'

beforeAll(() => {
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({ matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false }),
  })
})
afterEach(() => {
  cleanup()
  rightsFailure = undefined
})

const page = () => <MantineProvider><MemoryRouter initialEntries={['/vehicle/1/technical-control/5/signalements']}><TechnicalControlSignalements /></MemoryRouter></MantineProvider>

describe('contre-visite sans réseau (revue de code 6.2)', () => {
  it('attend le CT d’origine avec le message réseau, puis la défaillance déjà signalée arrive décochée', () => {
    offline = true
    const view = render(page())
    expect(screen.getByText('Cette page a besoin du réseau')).toBeTruthy()
    expect(document.querySelector('.mantine-Loader-root')).toBeNull()

    offline = false
    view.rerender(page())
    expect(screen.getByText('Déjà signalée sur le CT du 01/10/2026, signalement encore ouvert.')).toBeTruthy()
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false)
  })
})

describe('contre-visite, droits pas lus avec le réseau (décision de Simon du 2026-12-30)', () => {
  it('lecture des droits longue (8 s) : « Le chargement est long », pas « a besoin du réseau »', () => {
    offline = false
    rightsFailure = 'slow'
    render(<QueryClientProvider client={new QueryClient()}>{page()}</QueryClientProvider>)
    expect(screen.getByText('Le chargement est long')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeTruthy()
    expect(screen.queryByText('Cette page a besoin du réseau')).toBeNull()
  })
})
