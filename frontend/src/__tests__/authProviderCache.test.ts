// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import axios from 'axios'
import { MutationObserver } from '@tanstack/react-query'
import { authProvider } from '../providers/auth-provider'
import { queryClient } from '../providers/queryClient'
import { ACCESS_TOKEN_KEY, REFRESH_TOKEN_KEY } from '../constants'

vi.mock('@sentry/react', () => ({ setUser: vi.fn() }))

const whoamiKey = ['default', 'custom', 'get', '/api/whoami/']
const vehiclesKey = ['default', 'vehicle', 'list', {}]
const cacheOfAccountA = () => {
  queryClient.setQueryData(whoamiKey, { data: { email: 'a@example.com', permissions: ['api.view_contract'] } })
  queryClient.setQueryData(vehiclesKey, { data: [{ id: 1 }], total: 1 })
}
const tokensOk = () => vi.spyOn(axios, 'post').mockResolvedValue({ data: { access: 'a', refresh: 'r' } })

// Le cache est vidé à chaque connexion, jamais à la déconnexion : authProvider.logout est aussi appelé sur un 401, et y
// vider le cache relance les requêtes, qui renvoient un 401 (boucle sur la page de connexion).
describe('cache des requêtes et connexion (story 5.3)', () => {
  afterEach(() => { vi.restoreAllMocks(); queryClient.clear(); localStorage.clear() })

  it('connexion réussie : droits et données du compte précédent effacés', async () => {
    cacheOfAccountA()
    tokensOk()
    expect((await authProvider.login({ email: 'b@example.com', password: 'x' })).success).toBe(true)
    expect(queryClient.getQueryData(whoamiKey)).toBeUndefined()
    expect(queryClient.getQueryData(vehiclesKey)).toBeUndefined()
  })

  it('connexion refusée : le cache reste (rien ne change de compte)', async () => {
    cacheOfAccountA()
    vi.spyOn(axios, 'post').mockRejectedValue({ response: { status: 401, data: { detail: 'Identifiants invalides' } } })
    expect((await authProvider.login({ email: 'b@example.com', password: 'faux' })).success).toBe(false)
    expect(queryClient.getQueryData(whoamiKey)).toBeDefined()
  })

  it('déconnexion (aussi appelée sur un 401) : le cache reste', async () => {
    cacheOfAccountA()
    await authProvider.logout({})
    expect(queryClient.getQueryData(whoamiKey)).toBeDefined()
  })

  it('session expirée puis connexion d\'un autre compte : rien du compte précédent', async () => {
    cacheOfAccountA()
    localStorage.setItem(ACCESS_TOKEN_KEY, 'expiré')
    localStorage.setItem(REFRESH_TOKEN_KEY, 'expiré')
    // 401, renouvellement refusé : déconnexion demandée, cache gardé (pas de boucle)
    vi.spyOn(axios, 'post').mockRejectedValueOnce({ response: { status: 401 } })
    expect(await authProvider.onError({ statusCode: 401 })).toMatchObject({ logout: true })
    await authProvider.logout({})
    expect(queryClient.getQueryData(whoamiKey)).toBeDefined()

    tokensOk()
    await authProvider.login({ email: 'b@example.com', password: 'x' })
    expect(queryClient.getQueryData(whoamiKey)).toBeUndefined()
    expect(queryClient.getQueryData(vehiclesKey)).toBeUndefined()
  })

  it('renouvellement du jeton : le cache reste', async () => {
    cacheOfAccountA()
    localStorage.setItem(REFRESH_TOKEN_KEY, 'r')
    vi.spyOn(axios, 'post').mockResolvedValue({ data: { access: 'nouveau' } })
    expect(await authProvider.onError({ statusCode: 401 })).toEqual({ retry: true })
    expect(queryClient.getQueryData(whoamiKey)).toBeDefined()
  })

  it('la mutation de connexion va à son terme : sa suite (redirection de Refine) a lieu', async () => {
    tokensOk()
    const onSuccess = vi.fn()
    // Comme useLogin : une mutation du cache partagé qui appelle authProvider.login
    const observer = new MutationObserver(queryClient, {
      mutationFn: (variables: { email: string; password: string }) => authProvider.login(variables),
      onSuccess,
    })
    await observer.mutate({ email: 'b@example.com', password: 'x' })
    expect(onSuccess).toHaveBeenCalledWith(expect.objectContaining({ success: true, redirectTo: '/' }), expect.anything(), undefined)
    expect(observer.getCurrentResult().isSuccess).toBe(true)
  })
})
