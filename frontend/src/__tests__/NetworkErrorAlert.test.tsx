// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/no-empty-function */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, renderHook, screen } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { LONG_SEND_MS, NetworkErrorAlert, unlessNetworkError } from '../components/network/NetworkErrorAlert'
import { offlineSelectProps, OFFLINE_SEARCH_MESSAGE, SERVER_SEARCH_MESSAGE } from '../components/network/offlineSelect'
import { OfflineListNote } from '../components/network/OfflineListNote'
import { isNetworkError, networkNotification, NOT_SENT_MESSAGE, UNKNOWN_MESSAGE } from '../utils/networkError'
import { useFormNetwork } from '../components/network/useFormNetwork'

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({ matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false }),
  })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})
const show = (ui: React.ReactElement) => render(<MantineProvider>{ui}</MantineProvider>)
const notSent = { statusCode: 'ERR_NETWORK', network: 'not_sent', message: NOT_SENT_MESSAGE }
const unknown = { statusCode: 'ERR_NETWORK', network: 'unknown', message: UNKNOWN_MESSAGE }

describe('messages d’enregistrement (story 6.2)', () => {
  it('pas parti : « Rien n’a été enregistré »', () => {
    show(<NetworkErrorAlert error={notSent} />)
    expect(screen.getByRole('alert').textContent).toContain('Pas de réseau')
    expect(screen.getByRole('alert').textContent).toContain("Rien n'a été enregistré")
  })

  it('réponse perdue : « peut-être passé », jamais « rien n’a été enregistré »', () => {
    show(<NetworkErrorAlert error={unknown} unknownMessage="L'enregistrement est peut-être passé. Vérifiez la liste des paiements avant de recommencer." />)
    const text = screen.getByRole('alert').textContent ?? ''
    expect(text).toContain('Réponse non reçue')
    expect(text).toContain('Vérifiez la liste des paiements')
    expect(text).not.toContain("Rien n'a été enregistré")
  })

  it('erreur de validation ou 403 : rien ici, le message actuel reste', () => {
    show(<NetworkErrorAlert error={{ statusCode: 400, response: { status: 400, data: { amount: ['Trop grand'] } } }} />)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(unlessNetworkError({ statusCode: 403 })).toBeUndefined()
    expect(unlessNetworkError(notSent)).toBe(false)
  })

  it('envoi long : au bout de 10 s, « Envoi toujours en cours », sans rien couper', () => {
    vi.useFakeTimers()
    show(<NetworkErrorAlert pending />)
    expect(screen.queryByText(/Envoi toujours en cours/)).toBeNull()
    act(() => { vi.advanceTimersByTime(LONG_SEND_MS) })
    expect(screen.getByText(/Envoi toujours en cours/)).toBeTruthy()
    expect(screen.getByText(/Ne fermez pas la page/)).toBeTruthy()
  })

  it('bouton seul : la notification dit « Pas de réseau » ou « Réponse non reçue », sans code technique', () => {
    expect(networkNotification(NOT_SENT_MESSAGE)).toEqual({ title: 'Pas de réseau', message: "Rien n'a été enregistré. Réessayez quand il revient." })
    expect(networkNotification(UNKNOWN_MESSAGE)?.title).toBe('Réponse non reçue')
    expect(networkNotification('{"detail":"Interdit."}')).toBeUndefined()
  })
})

describe('listes sans réseau', () => {
  it('liste à choisir : message court, jamais un chargement', () => {
    expect(offlineSelectProps({ fetchStatus: 'paused' }).nothingFoundMessage).toBe(OFFLINE_SEARCH_MESSAGE)
    expect(offlineSelectProps({ fetchStatus: 'idle' })).toEqual({})
  })

  it('tableau : résultats précédents gardés, ou liste indisponible', () => {
    show(<OfflineListNote query={{ fetchStatus: 'paused', data: { data: [] } }} />)
    expect(screen.getByRole('status').textContent).toContain('résultats précédents')
    cleanup()
    show(<OfflineListNote query={{ fetchStatus: 'paused' }} />)
    expect(screen.getByRole('status').textContent).toContain('Liste indisponible sans réseau')
    cleanup()
    show(<OfflineListNote query={{ fetchStatus: 'idle', data: {} }} />)
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('réseau présent, serveur qui ne répond pas : jamais « sans réseau » (décision de Simon du 2026-12-30)', () => {
    const failed = { fetchStatus: 'idle', isError: true, error: { statusCode: 'ECONNABORTED' } }
    const online = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine')
    try {
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true })
      expect(offlineSelectProps(failed).nothingFoundMessage).toBe(SERVER_SEARCH_MESSAGE)
      show(<OfflineListNote query={{ ...failed, data: { data: [] } }} />)
      expect(screen.getByRole('status').textContent).toBe('Le serveur ne répond pas : résultats précédents.')
      cleanup()
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false })
      expect(offlineSelectProps(failed).nothingFoundMessage).toBe(OFFLINE_SEARCH_MESSAGE)
      show(<OfflineListNote query={failed} />)
      expect(screen.getByRole('status').textContent).toContain('Liste indisponible sans réseau')
    } finally {
      delete (navigator as { onLine?: boolean }).onLine
      if (online) Object.defineProperty(Navigator.prototype, 'onLine', online)
    }
  })
})

describe('fenêtre de modification sans réseau (revue de code 6.2)', () => {
  it('fiche pas lue : champs et bouton bloqués, sinon des champs vides écraseraient la fiche au retour du réseau', () => {
    const paused = { formLoading: true, queryResult: { data: undefined, fetchStatus: 'paused' }, mutationResult: { isLoading: false } }
    const { result } = renderHook(() => useFormNetwork(paused))
    expect(result.current.blocked).toBe(true)
    expect(result.current.overlay).toBe(false)
    const loaded = { formLoading: false, queryResult: { data: { data: {} }, fetchStatus: 'paused' }, mutationResult: { isLoading: false } }
    expect(renderHook(() => useFormNetwork(loaded)).result.current.blocked).toBe(false)
  })

  it('une requête annulée n’est pas une panne de réseau', () => {
    expect(isNetworkError({ code: 'ERR_CANCELED', message: 'canceled' })).toBe(false)
    expect(isNetworkError({ code: 'ERR_NETWORK', message: 'Network Error' })).toBe(true)
  })
})
