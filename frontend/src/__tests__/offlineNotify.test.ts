import { beforeEach, describe, expect, it } from 'vitest'
import { memoryStore } from '../offline/store'
import { SESSION_META } from '../offline/sync'
import { notifyProblems, SESSION_NOTIFIED_META } from '../offline/notify'
import { OfflineSheet } from '../offline/types'
import { offlineSheet } from './fixtures/offlineSheet'

describe('notifyProblems : notification quand un envoi demande une action (story 6.1, AC 16)', () => {
  let store: ReturnType<typeof memoryStore>
  let shown: string[]
  const show = async (tag: string) => { shown.push(tag) }
  const put = (sheet: OfflineSheet) => store.updateSheet(sheet.userId, sheet.id, () => sheet)
  beforeEach(async () => {
    store = memoryStore()
    shown = []
    await store.setMeta(SESSION_META, { refresh: 'R', userId: '1', apiUrl: 'http://api' })
  })

  it('une seule par problème', async () => {
    await put(offlineSheet({ finishedAt: '2026-12-28T09:00:00Z', failure: { code: 'maintenance', message: '' } }))
    await put(offlineSheet({ id: 10 }))
    const deps = { store, canNotify: async () => true, show }
    expect(await notifyProblems(deps, false)).toBe(1)
    expect(await notifyProblems(deps, false)).toBe(0)
    expect(shown).toEqual(['garage-offline-9'])
    expect((await store.getSheet(1, 9))?.failure?.notified).toBe(true)
  })

  it('aucune si une page est à l’écran (ou sans autorisation), et le problème reste à signaler', async () => {
    await put(offlineSheet({ failure: { code: 'invalid', message: '' } }))
    expect(await notifyProblems({ store, canNotify: async () => false, show }, false)).toBe(0)
    expect(shown).toEqual([])
    expect((await store.getSheet(1, 9))?.failure?.notified).toBeUndefined()
  })

  it('session refusée avec un contrôle terminé : signalée une fois', async () => {
    await put(offlineSheet({ finishedAt: '2026-12-28T09:00:00Z' }))
    const deps = { store, canNotify: async () => true, show }
    await notifyProblems(deps, true)
    await notifyProblems(deps, true)
    expect(shown).toEqual(['garage-offline-session'])
    expect(await store.getMeta(SESSION_NOTIFIED_META)).toBe(true)
  })
})
