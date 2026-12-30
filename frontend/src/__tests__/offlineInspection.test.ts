import { describe, it, expect, beforeEach, vi } from 'vitest'
import { memoryStore, setOfflineStore } from '../offline/store'
import { resetSyncSession, SESSION_META, withSyncLock } from '../offline/sync'
import { emptyDraft } from '../offline/types'
import { requestSync, withSheetLock } from '../hooks/garage/offlineInspection'
import { offlineSheet, state } from './fixtures/offlineSheet'

let store = memoryStore()
beforeEach(async () => {
  store = memoryStore()
  setOfflineStore(store)
  resetSyncSession()
  await store.setMeta(SESSION_META, { refresh: 'R', userId: 1, apiUrl: 'http://api' })
})

const withMileage = (mileage: number) => state({ fields: { ...emptyDraft(), startMileage: mileage } })

describe('requestSync : déclenchement de l’envoi (story 6.1)', () => {
  it('une écriture arrivée pendant l’envoi repart sans attendre un autre réveil', async () => {
    await store.updateSheet(1, 9, () => offlineSheet({ wanted: withMileage(100), draft: withMileage(100) }))
    const bodies: unknown[] = []
    let release: () => void = () => undefined
    const fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      if (String(input).endsWith('/token/refresh/')) return new Response(JSON.stringify({ access: 'A' }), { status: 200 })
      bodies.push(JSON.parse(String(init.body)))
      // Le premier envoi reste en vol tant que le test ne le libère pas
      if (bodies.length === 1) await new Promise<void>((resolve) => { release = resolve })
      return new Response(JSON.stringify({ ignored_fields: [] }), { status: 200 })
    })
    vi.stubGlobal('fetch', fetch)
    const first = requestSync()
    await vi.waitFor(() => expect(bodies).toHaveLength(1))
    // Saisie pendant l'envoi, puis demande d'envoi : rattachée à l'envoi en cours
    await store.updateSheet(1, 9, (sheet) => sheet && { ...sheet, wanted: withMileage(200), draft: withMileage(200) })
    const second = requestSync()
    release()
    await Promise.all([first, second])
    expect(bodies.map((body) => (body as { start_mileage: number }).start_mileage)).toEqual([100, 200])
    expect((await store.getSheet(1, 9))?.synced.fields.startMileage).toBe(200)
  })

  it('la suppression d’un contrôle attend la fin de l’envoi en cours', async () => {
    const order: string[] = []
    let finish: () => void = () => undefined
    const sending = withSyncLock(() => new Promise<void>((resolve) => { finish = () => { order.push('envoi fini'); resolve() } }))
    const deleting = withSheetLock(async () => { order.push('suppression') })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(order).toEqual([])
    finish()
    await Promise.all([sending, deleting])
    expect(order).toEqual(['envoi fini', 'suppression'])
  })
})
