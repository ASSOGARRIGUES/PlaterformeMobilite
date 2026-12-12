// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/no-empty-function */
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'

// Droits de l'utilisateur renvoyés par le faux useAccessControl
let permissions: string[] = []
vi.mock('../hooks/useAccessControl', () => ({
  default: () => ({ isAuthorized: (perm: string) => permissions.includes(perm), isLoading: false }),
}))
vi.mock('@refinedev/core', () => ({
  useApiUrl: () => 'http://api',
  useCustomMutation: () => ({ mutateAsync: vi.fn(), isLoading: false }),
  useInvalidate: () => vi.fn(),
}))
vi.mock('../hooks/garage/useBlockingPanel', () => ({ useBlockingPanel: () => ({ openIfBlocked: vi.fn() }) }))

import QuickStatusButton from '../components/Vehicle/QuickStatusButton'
import { Vehicle } from '../types/vehicle'

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({ matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false }),
  })
})
afterEach(cleanup)

const vehicle = { id: 1, status: 'maintenance' } as unknown as Vehicle
const renderButton = () => render(<MantineProvider><QuickStatusButton vehicle={vehicle} /></MantineProvider>)

describe('QuickStatusButton (story 4.4, AC 5)', () => {
  it('n’est pas affiché sans droit de changer le statut', () => {
    permissions = ['garage.view_vehicle']
    renderButton()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it.each(['garage.change_vehicle_status', 'api.change_vehicle'])('est affiché avec %s', (perm) => {
    permissions = [perm]
    renderButton()
    expect(screen.getByRole('button', { name: 'Remettre en disponible' })).toBeTruthy()
  })
})
