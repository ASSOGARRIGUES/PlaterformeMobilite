// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import axios from 'axios'
import { authProvider } from '../providers/auth-provider'
import { queryClient } from '../providers/queryClient'

vi.mock('@sentry/react', () => ({ setUser: vi.fn() }))

const whoamiKey = ['default', 'custom', 'get', '/api/whoami/']

// Le cache n'est vidé qu'au clic sur « Déconnexion » (menu). authProvider.logout est aussi appelé sur un 401 : y vider
// le cache relance les requêtes, qui renvoient un 401, et la page de connexion boucle.
describe("authProvider ne vide jamais le cache", () => {
  afterEach(() => { vi.restoreAllMocks(); queryClient.clear() })

  it('déconnexion (aussi appelée sur un 401)', async () => {
    queryClient.setQueryData(whoamiKey, { data: { permissions: [] } })
    await authProvider.logout({})
    expect(queryClient.getQueryData(whoamiKey)).toBeDefined()
  })

  it('connexion', async () => {
    queryClient.setQueryData(whoamiKey, { data: { permissions: [] } })
    vi.spyOn(axios, 'post').mockResolvedValue({ data: { access: 'a', refresh: 'r' } })
    expect((await authProvider.login({ email: 'g@example.com', password: 'x' })).success).toBe(true)
    expect(queryClient.getQueryData(whoamiKey)).toBeDefined()
  })
})
