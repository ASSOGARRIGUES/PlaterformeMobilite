// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/no-empty-function */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ReactNode } from 'react'
import { MantineProvider } from '@mantine/core'
import { ModalsProvider } from '@mantine/modals'
import { onlineManager } from '@tanstack/react-query'
import { NetworkHarness, server, setOnline } from './fixtures/networkHarness'
import ContractComment from '../components/contract/ContractComment'
import PaymentSummary from '../components/contract/PaymentSummary'
import { useMileageCorrection } from '../hooks/garage/useMileageCorrection'
import { networkErrorNotification } from '../utils/networkError'
import { queryClient } from '../providers/queryClient'
import { ACCESS_TOKEN_KEY, REFRESH_TOKEN_KEY } from '../constants'
import type { Contract } from '../types/contract'
import type { MileageEntry } from '../types/garage'

vi.mock('@sentry/react', () => ({ setUser: vi.fn() }))
vi.mock('../hooks/useAccessControl', () => ({ default: () => ({ isAuthorized: () => true }) }))

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({ matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false }),
  })
})
beforeEach(() => {
  server.reset()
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

const mount = (ui: ReactNode) => render(<MantineProvider><ModalsProvider><NetworkHarness>{ui}</NetworkHarness></ModalsProvider></MantineProvider>)
const contract = { id: 7, comment: '' } as unknown as Contract

describe('inventaire sans réseau (story 6.2, 2.4)', () => {
  it('commentaire de contrat : « Pas de réseau » sous le texte, qui reste ; pas d’envoi', async () => {
    mount(<ContractComment contract={contract} />)
    setOnline(false)
    fireEvent.change(screen.getByPlaceholderText("Commentaire d'équipe"), { target: { value: 'Pneus à voir' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    expect((await screen.findByRole('alert')).textContent).toContain("Rien n'a été enregistré")
    expect((screen.getByPlaceholderText("Commentaire d'équipe") as HTMLTextAreaElement).value).toBe('Pneus à voir')
    expect(server.requests.filter((r) => r.method !== 'get')).toHaveLength(0)
  })

  it('résumé des paiements jamais chargé : message court, pas de squelette', async () => {
    setOnline(false)
    mount(<PaymentSummary contract={contract} />)
    expect(await screen.findByText('Montants indisponibles sans réseau.')).toBeTruthy()
    expect(document.querySelector('.mantine-Skeleton-root')).toBeNull()
  })

  it('correction du kilométrage, réponse perdue : la fenêtre reste ouverte avec « Réponse non reçue »', async () => {
    server.handler = () => 'network'
    function Open() {
      const { openCorrectionModal } = useMileageCorrection(3)
      return <button onClick={() => openCorrectionModal({ id: 1, value: 1200 } as MileageEntry)}>corriger</button>
    }
    mount(<Open />)
    fireEvent.click(screen.getByRole('button', { name: 'corriger' }))
    fireEvent.change(await screen.findByLabelText(/Raison de la correction/), { target: { value: 'Faute de frappe' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Valider' })) })
    expect((await screen.findByRole('alert')).textContent).toContain('Réponse non reçue')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Valider' })).toBeTruthy())
  })

  it('boutons seuls : titre et texte réseau, rien pour une autre erreur', () => {
    expect(networkErrorNotification({ network: 'not_sent', statusCode: 'ERR_NETWORK' })?.title).toBe('Pas de réseau')
    expect(networkErrorNotification({ network: 'unknown', statusCode: 'ERR_NETWORK' })?.title).toBe('Réponse non reçue')
    expect(networkErrorNotification({ statusCode: 'ERR_NETWORK' })?.title).toBe('Serveur injoignable')
    expect(networkErrorNotification({ statusCode: 400 })).toBeUndefined()
  })
})
