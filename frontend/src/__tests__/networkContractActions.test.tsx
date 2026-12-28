// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/no-empty-function */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ReactNode } from 'react'
import { MantineProvider } from '@mantine/core'
import { onlineManager } from '@tanstack/react-query'
import { NetworkHarness, server, setOnline } from './fixtures/networkHarness'
import CancelEndContractModal from '../components/contract/CancelEndContractModal'
import { queryClient } from '../providers/queryClient'
import { ACCESS_TOKEN_KEY, REFRESH_TOKEN_KEY } from '../constants'

const refresh = vi.fn()
vi.mock('@sentry/react', () => ({ setUser: vi.fn() }))
vi.mock('../hooks/contract/useRefreshContractData', () => ({ default: () => refresh }))
vi.mock('../components/contract/ContractIdentity', () => ({ default: () => null }))
vi.mock('../components/contract/ContractDialog', () => ({
  default: ({ opened, children, footer }: { opened: boolean; children: ReactNode; footer: ReactNode }) => opened ? <div>{children}{footer}</div> : null,
}))

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({ matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false }),
  })
})
beforeEach(() => {
  server.reset()
  refresh.mockClear()
  setOnline(true)
  localStorage.setItem(ACCESS_TOKEN_KEY, 'a')
  localStorage.setItem(REFRESH_TOKEN_KEY, 'r')
})
afterEach(() => {
  cleanup()
  queryClient.clear()
  localStorage.clear()
  onlineManager.setOnline(undefined)
})

const contract = {
  id: 7, status: 'payed', restored_status: 'running', price: 10, restored_price: 10, discount: 0, restored_discount: 0,
  deposit: 0, restored_deposit: 0, restored_vehicle_kilometer: 100, payments_sum: 0, vehicle: { status: 'available', kilometer: 120 },
}

const openModal = async () => {
  render(<MantineProvider><NetworkHarness><CancelEndContractModal contractId={7} onClose={() => {}} /></NetworkHarness></MantineProvider>)
  await screen.findByText('Le contrat reprend comme avant la clôture :')
}

describe('annuler une clôture sans réseau (story 6.2)', () => {
  it('rien n’est parti : « Rien n’a été enregistré », pas d’envoi', async () => {
    server.handler = () => ({ status: 200, data: contract })
    await openModal()
    setOnline(false)
    fireEvent.click(screen.getByRole('button', { name: 'Annuler la clôture' }))
    expect(await screen.findByText(/Pas de réseau. Rien n'a été enregistré/)).toBeTruthy()
    expect(server.requests.filter((r) => r.method === 'post')).toHaveLength(0)
    expect(refresh).not.toHaveBeenCalled()
  })

  it('réponse perdue : « peut-être passée », et le contrat est relu', async () => {
    server.handler = (config) => config.method === 'post' ? 'network' : { status: 200, data: contract }
    await openModal()
    fireEvent.click(screen.getByRole('button', { name: 'Annuler la clôture' }))
    expect(await screen.findByText(/Réponse non reçue. L'annulation est peut-être passée/)).toBeTruthy()
    expect(screen.queryByText(/Rien n'a été enregistré/)).toBeNull()
    expect(refresh).toHaveBeenCalled()
  })
})
