// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import axios from 'axios'
import { authProvider } from '../providers/auth-provider'
import { queryClient } from '../providers/queryClient'

vi.mock('@sentry/react', () => ({ setUser: vi.fn() }))

const whoamiKey = ['default', 'custom', 'get', '/api/whoami/']

describe("changement de compte : le cache ne passe pas d'un compte à l'autre", () => {
  afterEach(() => { vi.restoreAllMocks(); queryClient.clear() })

  it('vidé à la déconnexion', async () => {
    queryClient.setQueryData(whoamiKey, { data: { permissions: ['api.view_contract'] } })
    await authProvider.logout({})
    expect(queryClient.getQueryData(whoamiKey)).toBeUndefined()
  })

  it('vidé à la connexion, même sans déconnexion avant', async () => {
    queryClient.setQueryData(whoamiKey, { data: { permissions: ['api.view_contract'] } })
    vi.spyOn(axios, 'post').mockResolvedValue({ data: { access: 'a', refresh: 'r' } })
    const result = await authProvider.login({ email: 'garagiste@example.com', password: 'x' })
    expect(result.success).toBe(true)
    expect(queryClient.getQueryData(whoamiKey)).toBeUndefined()
  })

  it("pas vidé si la connexion échoue (l'écran reste celui du compte en place)", async () => {
    queryClient.setQueryData(whoamiKey, { data: { permissions: [] } })
    vi.spyOn(axios, 'post').mockRejectedValue({ response: { status: 401, data: {} } })
    await authProvider.login({ email: 'x@example.com', password: 'faux' })
    expect(queryClient.getQueryData(whoamiKey)).toBeDefined()
  })
})
