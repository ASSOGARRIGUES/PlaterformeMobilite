// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/no-empty-function */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { ReactNode } from 'react'
import axios from 'axios'
import { useCreate, useCustom, useGetIdentity, useIsAuthenticated, useList, useLogin, useLogout } from '@refinedev/core'
import { onlineManager } from '@tanstack/react-query'
import { NetworkHarness, server, setOnline } from './fixtures/networkHarness'
import { queryClient } from '../providers/queryClient'
import { authProvider } from '../providers/auth-provider'
import { axiosInstance } from '../providers/rest-data-provider/utils'
import { PERSIST_STORAGE_KEY, restorePersistedQueries, startPersisting, stopPersisting } from '../providers/persistedQueries'
import { ACCESS_TOKEN_KEY, API_URL, REFRESH_TOKEN_KEY } from '../constants'
import { NOT_SENT_MESSAGE, READ_TIMEOUT_MS, SEND_IDLE_MS, SEND_MAX_MS, UNKNOWN_MESSAGE, isNetworkError, networkFailure } from '../utils/networkError'
import { extractStepError } from '../hooks/garage/interventionStepperUtils'

vi.mock('@sentry/react', () => ({ setUser: vi.fn() }))

const wrapper = ({ children }: { children: ReactNode }) => <NetworkHarness>{children}</NetworkHarness>
/** Jeton de renouvellement factice du compte `userId` (seule la charge utile est lue). */
const refreshFor = (userId: number) => `x.${btoa(JSON.stringify({ user_id: userId }))}.y`
const signIn = (userId = 7) => {
  localStorage.setItem(ACCESS_TOKEN_KEY, 'acces')
  localStorage.setItem(REFRESH_TOKEN_KEY, refreshFor(userId))
}
const whoami = { id: 7, email: 'a@example.com', permissions: ['api.view_contract'], avatar: 'http://media/signe.png?sig=1' }

beforeEach(() => {
  server.reset()
  setOnline(true)
  signIn()
})
afterEach(() => {
  stopPersisting()
  queryClient.clear()
  localStorage.clear()
  vi.restoreAllMocks()
  onlineManager.setOnline(undefined)
})

describe('envois sans réseau (story 6.2)', () => {
  it('hors ligne : échec immédiat « rien n’a été enregistré », et rien ne part au retour du réseau', async () => {
    const { result } = renderHook(() => useCreate(), { wrapper })
    setOnline(false)
    let caught: unknown
    await act(async () => {
      await result.current.mutateAsync({ resource: 'payment', values: { amount: 60 }, errorNotification: false }).catch((error) => { caught = error })
    })
    expect(networkFailure(caught)).toBe('not_sent')
    expect((caught as Error).message).toBe(NOT_SENT_MESSAGE)
    expect(server.requests).toHaveLength(0)

    await act(async () => { setOnline(true) })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(server.requests).toHaveLength(0)
    expect(queryClient.getMutationCache().getAll().some((mutation) => mutation.state.isPaused)).toBe(false)
  })

  it('coupure pendant l’envoi : « réponse non reçue », jamais « rien n’a été enregistré »', async () => {
    server.handler = () => 'network'
    const { result } = renderHook(() => useCreate(), { wrapper })
    let caught: unknown
    await act(async () => {
      await result.current.mutateAsync({ resource: 'payment', values: { amount: 60 }, errorNotification: false }).catch((error) => { caught = error })
    })
    expect(server.requests).toHaveLength(1)
    expect(networkFailure(caught)).toBe('unknown')
    expect((caught as Error).message).toBe(UNKNOWN_MESSAGE)
    expect((caught as Error).message).not.toMatch(/Network Error|ERR_/)
  })

  it('les erreurs réseau restent reconnues par les steppers, qui gardent leur texte', () => {
    const notSent = Object.assign(new Error(NOT_SENT_MESSAGE), { statusCode: 'ERR_NETWORK', network: 'not_sent' })
    expect(isNetworkError(notSent)).toBe(true)
    expect(extractStepError(notSent)).toBe('La connexion a échoué. Vos saisies sont gardées sur cet écran.')
  })

  it('délai de 20 s sur les lectures, plafond de 5 min sur les envois', async () => {
    await axiosInstance.get(`${API_URL}/vehicle/`)
    await axiosInstance.post(`${API_URL}/payment/`, {})
    expect(server.requests[0].timeout).toBe(READ_TIMEOUT_MS)
    expect(server.requests[1].timeout).toBe(SEND_MAX_MS)
    // Les PDF gardent leur délai de 2 min
    await axiosInstance.get(`${API_URL}/contract/1/pdf/`, { timeout: 120_000 })
    expect(server.requests[2].timeout).toBe(120_000)
  })

  describe('envoi sans activité', () => {
    beforeEach(() => { vi.useFakeTimers() })
    afterEach(() => { vi.useRealTimers() })

    it('60 s sans aucun octet : « réponse non reçue », l’envoi a peut-être été traité', async () => {
      server.handler = () => new Promise(() => {}) // connexion à moitié ouverte : rien ne revient
      const sent = axiosInstance.post(`${API_URL}/payment/`, { amount: 60 }).catch((error) => error)
      await vi.advanceTimersByTimeAsync(SEND_IDLE_MS - 1)
      expect(server.requests).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(1)
      const caught = await sent
      expect(networkFailure(caught)).toBe('unknown')
      expect((caught as Error).message).toBe(UNKNOWN_MESSAGE)
    })

    it('un envoi qui avance n’est pas coupé : la minuterie repart à chaque progrès', async () => {
      let answer: (reply: { status: number; data?: unknown }) => void = () => {}
      server.handler = (config) => {
        const progress = config.onUploadProgress as (event: unknown) => void
        setTimeout(() => progress({ loaded: 1 }), SEND_IDLE_MS - 1000)
        setTimeout(() => progress({ loaded: 2 }), 2 * SEND_IDLE_MS - 2000)
        return new Promise((resolve) => { answer = resolve })
      }
      let done = false
      const sent = axiosInstance.post(`${API_URL}/photo/`, {}).then((response) => { done = true; return response })
      await vi.advanceTimersByTimeAsync(2 * SEND_IDLE_MS)
      answer({ status: 201, data: { id: 3 } })
      await expect(sent).resolves.toMatchObject({ data: { id: 3 } })
      expect(done).toBe(true)
    })

    it('une annulation voulue reste une annulation, pas une panne de réseau', async () => {
      server.handler = () => new Promise(() => {})
      const controller = new AbortController()
      const sent = axiosInstance.post(`${API_URL}/payment/`, {}, { signal: controller.signal }).catch((error) => error)
      controller.abort()
      const caught = await sent
      expect(isNetworkError(caught)).toBe(false)
    })

    it('les lectures ne sont pas concernées', async () => {
      server.handler = () => new Promise(() => {})
      void axiosInstance.get(`${API_URL}/vehicle/`).catch(() => undefined)
      await vi.advanceTimersByTimeAsync(SEND_IDLE_MS + 1)
      expect(server.requests[0].signal).toBeUndefined()
    })
  })

  it('403 et 404 gardent leur message', async () => {
    server.handler = (config) => config.url?.includes('absent') ? { status: 404, data: { detail: 'Pas trouvé.' } } : { status: 403, data: { detail: 'Interdit.' } }
    await expect(axiosInstance.get(`${API_URL}/absent/`)).rejects.toMatchObject({ statusCode: 404, message: expect.stringContaining('Ressource introuvable') })
    await expect(axiosInstance.post(`${API_URL}/interdit/`, {})).rejects.toMatchObject({ statusCode: 403, message: '{"detail":"Interdit."}' })
  })
})

describe('lectures sans réseau', () => {
  it('une lecture hors ligne attend en pause, puis s’affiche seule au retour du réseau', async () => {
    server.handler = () => ({ status: 200, data: [{ id: 1 }] })
    setOnline(false)
    const { result } = renderHook(() => useList({ resource: 'vehicle' }), { wrapper })
    await waitFor(() => expect(result.current.fetchStatus).toBe('paused'))
    expect(server.requests).toHaveLength(0)
    await act(async () => { setOnline(true) })
    await waitFor(() => expect(result.current.data?.data).toEqual([{ id: 1 }]))
  })

  it('la vérification de session n’attend pas le réseau', async () => {
    setOnline(false)
    const { result } = renderHook(() => useIsAuthenticated(), { wrapper })
    await waitFor(() => expect(result.current.data?.authenticated).toBe(true))
  })
})

describe('session et connexion', () => {
  it('coupure pendant le renouvellement : toujours connecté, jeton remis ; puis un vrai refus déconnecte', async () => {
    server.handler = () => ({ status: 401, data: { detail: 'expiré' } })
    vi.spyOn(axios, 'post').mockRejectedValueOnce(Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' }))
    await expect(axiosInstance.get(`${API_URL}/vehicle/`)).rejects.toMatchObject({ statusCode: 401 })
    expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBe('acces')
    expect(localStorage.getItem(REFRESH_TOKEN_KEY)).toBe(refreshFor(7))
    expect(await authProvider.check({})).toEqual({ authenticated: true })

    vi.spyOn(axios, 'post').mockRejectedValueOnce({ response: { status: 401 } })
    expect(await authProvider.onError({ statusCode: 401 })).toMatchObject({ logout: true })
    expect(localStorage.getItem(REFRESH_TOKEN_KEY)).toBeNull()
  })

  it('connexion à un autre compte pendant un renouvellement : ses jetons ne sont ni remplacés ni effacés', async () => {
    let answer: (value: unknown) => void = () => {}
    vi.spyOn(axios, 'post').mockReturnValueOnce(new Promise((resolve) => { answer = resolve }))
    const refreshing = authProvider.onError({ statusCode: 401 })
    signIn(8)
    localStorage.setItem(ACCESS_TOKEN_KEY, 'acces-8')
    answer({ data: { access: 'acces-de-7' } })
    expect(await refreshing).toEqual({})
    expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBe('acces-8')

    vi.spyOn(axios, 'post').mockImplementationOnce(async () => {
      signIn(9)
      throw { response: { status: 401 } }
    })
    expect(await authProvider.onError({ statusCode: 401 })).toEqual({})
    expect(localStorage.getItem(REFRESH_TOKEN_KEY)).toBe(refreshFor(9))
  })

  it('déconnexion pendant un renouvellement sans réseau : l’ancien jeton d’accès n’est pas remis', async () => {
    server.handler = () => ({ status: 401, data: { detail: 'expiré' } })
    vi.spyOn(axios, 'post').mockImplementationOnce(async () => {
      await authProvider.logout({})
      throw Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' })
    })
    await expect(axiosInstance.get(`${API_URL}/vehicle/`)).rejects.toMatchObject({ statusCode: 401 })
    expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBeNull()
  })

  it('un serveur en panne (500) au renouvellement ne déconnecte pas', async () => {
    vi.spyOn(axios, 'post').mockRejectedValueOnce({ response: { status: 502 } })
    expect(await authProvider.onError({ statusCode: 401 })).toEqual({})
    expect(localStorage.getItem(REFRESH_TOKEN_KEY)).not.toBeNull()
  })

  it('pendant un renouvellement lent, la session reste ouverte', async () => {
    let answer: (value: unknown) => void = () => {}
    vi.spyOn(axios, 'post').mockReturnValueOnce(new Promise((resolve) => { answer = resolve }))
    localStorage.removeItem(ACCESS_TOKEN_KEY)
    const refreshing = authProvider.onError({ statusCode: 401 })
    expect(await authProvider.check({})).toEqual({ authenticated: true })
    answer({ data: { access: 'nouveau' } })
    expect(await refreshing).toEqual({ retry: true })
    expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBe('nouveau')
  })

  it('connexion sans réseau : message immédiat, rien n’est envoyé', async () => {
    const post = vi.spyOn(axios, 'post')
    setOnline(false)
    expect(await authProvider.login({ email: 'b@example.com', password: 'x' })).toEqual({
      success: false,
      error: { name: 'Pas de réseau', message: 'La connexion à votre compte demande le réseau.' },
    })
    expect(post).not.toHaveBeenCalled()
  })

  it('connexion et déconnexion passent par des envois qui ne se mettent pas en pause', async () => {
    vi.spyOn(axios, 'post').mockResolvedValue({ data: { access: 'a', refresh: refreshFor(8) } })
    const { result } = renderHook(() => ({ login: useLogin(), logout: useLogout() }), { wrapper })
    setOnline(false)
    await act(async () => { await result.current.logout.mutateAsync({ redirectPath: false } as never) })
    expect(localStorage.getItem(REFRESH_TOKEN_KEY)).toBeNull()
    await act(async () => { await result.current.login.mutateAsync({ email: 'b@example.com', password: 'x' }) })
    expect(result.current.login.data).toMatchObject({ success: false, error: { name: 'Pas de réseau' } })
  })
})

describe('droits et identité gardés sur l’appareil', () => {
  const answerFrame = () => {
    server.handler = (config) => {
      if (config.url?.includes('/whoami/')) return { status: 200, data: whoami }
      if (config.url?.includes('/user-actions/')) return { status: 200, data: { actions: [{ id: 1, name: 'Garrigues' }], current_action: { id: 1 } } }
      return { status: 200, data: [{ id: 5, first_name: 'Camille' }] }
    }
  }
  const useFrame = () => ({
    rights: useCustom({ url: `${API_URL}/whoami/`, method: 'get' }),
    actions: useCustom({ url: `${API_URL}/user-actions/`, method: 'get' }),
    identity: useGetIdentity(),
    beneficiaries: useList({ resource: 'beneficiary' }),
  })
  const saved = () => JSON.parse(localStorage.getItem(PERSIST_STORAGE_KEY) ?? 'null')

  it('liste fermée : droits, identité et Action gardés ; aucun bénéficiaire, aucune adresse de média', async () => {
    answerFrame()
    startPersisting()
    const { result } = renderHook(useFrame, { wrapper })
    await waitFor(() => expect(result.current.beneficiaries.data && result.current.identity.data && result.current.actions.data).toBeTruthy())
    await waitFor(() => expect(saved()?.queries).toHaveLength(3))
    const text = localStorage.getItem(PERSIST_STORAGE_KEY)!
    expect(text).not.toContain('Camille')
    expect(text).not.toContain('signe.png')
    expect(saved().queries.map((query: { queryKey: unknown[] }) => query.queryKey[0]).sort()).toEqual(['auth', 'data', 'data'])
  })

  it('ouverture sans réseau : droits gardés restaurés, sans aucune requête ; relus dès le retour du réseau', async () => {
    answerFrame()
    startPersisting()
    const first = renderHook(useFrame, { wrapper })
    await waitFor(() => expect(first.result.current.rights.data).toBeTruthy())
    await waitFor(() => expect(saved()?.queries).toHaveLength(3))
    first.unmount()
    stopPersistingKeepCopy()
    queryClient.clear()

    setOnline(false)
    restorePersistedQueries()
    server.requests = []
    const { result } = renderHook(() => useCustom<typeof whoami>({ url: `${API_URL}/whoami/`, method: 'get', queryOptions: { staleTime: 10 * 60 * 1000 } }), { wrapper })
    expect(result.current.data?.data.permissions).toEqual(['api.view_contract'])
    expect(server.requests).toHaveLength(0)

    await act(async () => { setOnline(true) })
    await waitFor(() => expect(server.requests.some((config) => config.url?.includes('/whoami/'))).toBe(true))
  })

  it('ouverture sans réseau et sans copie : rien d’inventé', async () => {
    setOnline(false)
    restorePersistedQueries()
    const { result } = renderHook(() => useCustom({ url: `${API_URL}/whoami/`, method: 'get' }), { wrapper })
    await waitFor(() => expect(result.current.fetchStatus).toBe('paused'))
    expect(result.current.data).toBeUndefined()
  })

  it('autre compte : la copie du précédent n’est pas reprise', () => {
    localStorage.setItem(PERSIST_STORAGE_KEY, JSON.stringify({
      owner: 7, savedAt: Date.now(),
      queries: [{ queryKey: ['data', 'default', 'custom', { method: 'get', url: `${API_URL}/whoami/` }], data: { data: whoami }, updatedAt: Date.now() }],
    }))
    signIn(8)
    restorePersistedQueries()
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0)
    expect(localStorage.getItem(PERSIST_STORAGE_KEY)).toBeNull()
  })

  it('copie de plus de 7 jours : effacée', () => {
    localStorage.setItem(PERSIST_STORAGE_KEY, JSON.stringify({ owner: 7, savedAt: Date.now() - 8 * 24 * 3600 * 1000, queries: [] }))
    restorePersistedQueries()
    expect(localStorage.getItem(PERSIST_STORAGE_KEY)).toBeNull()
  })

  it('droits lus il y a plus de 7 jours : pas remis, même si la copie a été réécrite depuis', () => {
    const old = Date.now() - 8 * 24 * 3600 * 1000
    localStorage.setItem(PERSIST_STORAGE_KEY, JSON.stringify({
      owner: 7, savedAt: Date.now(),
      queries: [{ queryKey: ['data', 'default', 'custom', { method: 'get', url: `${API_URL}/whoami/` }], data: { data: whoami }, updatedAt: old }],
    }))
    restorePersistedQueries()
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0)
  })

  it('autre onglet connecté à un autre compte : cet onglet n’écrit plus ses droits sous le nouveau compte', async () => {
    answerFrame()
    startPersisting()
    const { result } = renderHook(useFrame, { wrapper })
    await waitFor(() => expect(saved()?.queries).toHaveLength(3))
    // L'autre onglet se déconnecte (copie effacée) puis se connecte en 8 : le stockage est partagé, pas le cache
    localStorage.removeItem(PERSIST_STORAGE_KEY)
    signIn(8)
    await act(async () => { await result.current.rights.refetch() })
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(localStorage.getItem(PERSIST_STORAGE_KEY)).toBeNull()
  })

  it('identifiant du jeton en chaîne (autres versions de simplejwt) : la copie est reprise', () => {
    localStorage.setItem(REFRESH_TOKEN_KEY, `x.${btoa(JSON.stringify({ user_id: '7' }))}.y`)
    localStorage.setItem(PERSIST_STORAGE_KEY, JSON.stringify({
      owner: 7, savedAt: Date.now(),
      queries: [{ queryKey: ['data', 'default', 'custom', { method: 'get', url: `${API_URL}/whoami/` }], data: { data: whoami }, updatedAt: Date.now() }],
    }))
    restorePersistedQueries()
    expect(queryClient.getQueryCache().getAll()).toHaveLength(1)
  })

  it('déconnexion : copie absente, même si une requête se termine ensuite ; reprise à la connexion suivante', async () => {
    let answer: (reply: { status: number; data: unknown }) => void = () => {}
    server.handler = () => new Promise((resolve) => { answer = resolve })
    startPersisting()
    localStorage.setItem(PERSIST_STORAGE_KEY, '{"owner":7}')
    const { result } = renderHook(() => useCustom({ url: `${API_URL}/whoami/`, method: 'get' }), { wrapper })
    await waitFor(() => expect(server.requests).toHaveLength(1))
    await authProvider.logout({})
    signIn() // un 401 n'a rien changé au cache : la requête finit quand même
    answer({ status: 200, data: whoami })
    await waitFor(() => expect(result.current.data).toBeTruthy())
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(localStorage.getItem(PERSIST_STORAGE_KEY)).toBeNull()

    vi.spyOn(axios, 'post').mockResolvedValue({ data: { access: 'a', refresh: refreshFor(7) } })
    await authProvider.login({ email: 'a@example.com', password: 'x' })
    localStorage.setItem(REFRESH_TOKEN_KEY, refreshFor(7))
    server.handler = () => ({ status: 200, data: whoami })
    const again = renderHook(() => useCustom({ url: `${API_URL}/whoami/`, method: 'get' }), { wrapper })
    await waitFor(() => expect(again.result.current.data).toBeTruthy())
    await waitFor(() => expect(saved()?.queries).toHaveLength(1))
  })
})

/** Arrête l'écriture sans effacer la copie (fermeture de l'application). */
function stopPersistingKeepCopy() {
  const copy = localStorage.getItem(PERSIST_STORAGE_KEY)
  stopPersisting()
  if (copy) localStorage.setItem(PERSIST_STORAGE_KEY, copy)
}
