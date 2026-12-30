import { beforeEach, describe, expect, it } from 'vitest'
import { memoryStore } from '../offline/store'
import { resetSyncSession, SESSION_ENDED_META, SESSION_META, syncAll, withSyncLock } from '../offline/sync'
import { emptyDraft, OfflineSheet } from '../offline/types'
import { item, offlineSheet, state } from './fixtures/offlineSheet'

type Call = { method: string; url: string; key: string | null; body: unknown; auth: string | null; finished: string | null }
type Reply = { status: number; body?: unknown } | 'network'

/** Faux serveur : `routes` répond selon « MÉTHODE chemin », dans l'ordre des réponses données. */
function fakeServer(routes: Record<string, Reply[]>) {
  const calls: Call[] = []
  const fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input).replace('http://api/', '')
    const method = (init.method ?? 'GET').toUpperCase()
    const headers = (init.headers ?? {}) as Record<string, string>
    calls.push({ method, url, key: headers['Idempotency-Key'] ?? null, body: init.body ? JSON.parse(String(init.body)) : undefined, auth: headers.Authorization ?? null, finished: headers['X-Finished-At'] ?? null })
    const queue = routes[`${method} ${url}`]
    const reply = queue && queue.length > 1 ? queue.shift()! : queue?.[0]
    if (!reply) throw new Error(`route inattendue ${method} ${url}`)
    if (reply === 'network') throw new TypeError('Failed to fetch')
    return new Response(reply.status === 204 ? null : JSON.stringify(reply.body ?? {}), { status: reply.status, headers: { 'Content-Type': 'application/json' } })
  }) as typeof globalThis.fetch
  return { fetch, calls, sent: () => calls.filter((call) => call.method !== 'GET' && !call.url.startsWith('token/')) }
}

const TOKEN = { 'POST token/refresh/': [{ status: 200, body: { access: 'A1' } }] as Reply[] }
const pendingMileage = (over: Partial<OfflineSheet> = {}) => {
  const wanted = state({ fields: { ...emptyDraft(), startMileage: 84350 }, currentStep: 2 })
  return offlineSheet({ wanted, draft: wanted, ...over })
}

describe('syncAll : envoi des fiches gardées (story 6.1)', () => {
  let store: ReturnType<typeof memoryStore>
  beforeEach(async () => {
    resetSyncSession()
    store = memoryStore()
    await store.setMeta(SESSION_META, { refresh: 'R', userId: '1', apiUrl: 'http://api' })
  })
  const put = (sheet: OfflineSheet) => store.updateSheet(sheet.userId, sheet.id, () => sheet)
  const get = (id = 9, userId = 1) => store.getSheet(userId, id)

  it('envoie, reporte la réponse et finit « Enregistré » ; jeton propre, en-tête de clé', async () => {
    await put(pendingMileage())
    const server = fakeServer({ ...TOKEN, 'PATCH garage/inspection/9/': [{ status: 200, body: { start_mileage: 84350, ignored_fields: [] } }] })
    const report = await syncAll({ store, fetch: server.fetch })
    expect(report).toEqual({ sent: 1, pending: false, sessionEnded: false, validated: [] })
    const [call] = server.sent()
    expect(call.auth).toBe('Bearer A1')
    expect(call.key).toMatch(/^[0-9a-f-]{36}$/)
    const sheet = (await get())!
    expect(sheet.synced.fields.startMileage).toBe(84350)
    expect(sheet.inflight).toBeNull()
  })

  it('réponse perdue : la même requête repart avec la même clé et le même corps, même si la saisie a changé', async () => {
    await put(pendingMileage())
    const lost = fakeServer({ ...TOKEN, 'PATCH garage/inspection/9/': ['network'] })
    expect((await syncAll({ store, fetch: lost.fetch })).pending).toBe(true)
    const first = lost.sent()[0]
    // L'utilisateur corrige pendant ce temps
    await store.updateSheet(1, 9, (sheet) => sheet && { ...sheet, wanted: { ...sheet.wanted, fields: { ...sheet.wanted.fields, startMileage: 84400 } } })
    const back = fakeServer({ 'PATCH garage/inspection/9/': [{ status: 200, body: { ignored_fields: [] } }] })
    await syncAll({ store, fetch: back.fetch })
    const [replayed, next] = back.sent()
    expect(replayed.key).toBe(first.key)
    expect(replayed.body).toEqual(first.body)
    expect(next.key).not.toBe(first.key)
    expect(next.body).toMatchObject({ start_mileage: 84400 })
  })

  it('hors ligne : rien ne part et rien n’est noté « peut-être parti » (`inflight` vide)', async () => {
    await put(pendingMileage())
    const server = fakeServer({ ...TOKEN })
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false })
    try {
      expect((await syncAll({ store, fetch: server.fetch })).pending).toBe(true)
    } finally {
      delete (navigator as { onLine?: boolean }).onLine
    }
    expect(server.calls).toHaveLength(0)
    expect((await get())!.inflight).toBeNull()
  })

  it('jeton expiré : renouvelé, puis l’envoi reprend', async () => {
    await put(pendingMileage())
    const server = fakeServer({
      'POST token/refresh/': [{ status: 200, body: { access: 'A1' } }, { status: 200, body: { access: 'A2' } }],
      'PATCH garage/inspection/9/': [{ status: 401 }, { status: 200, body: { ignored_fields: [] } }],
    })
    expect((await syncAll({ store, fetch: server.fetch })).sent).toBe(1)
    expect(server.sent().map((call) => call.auth)).toEqual(['Bearer A1', 'Bearer A2'])
  })

  it('session vraiment finie : rien n’est perdu, l’envoi attend la reconnexion', async () => {
    await put(pendingMileage())
    const server = fakeServer({ 'POST token/refresh/': [{ status: 401 }] })
    expect(await syncAll({ store, fetch: server.fetch })).toEqual({ sent: 0, pending: true, sessionEnded: true, validated: [] })
    expect(await store.getMeta(SESSION_ENDED_META)).toBe(true)
    expect((await get())!.failure).toBeNull()
  })

  it.each([408, 429, 500, 503])('réponse %i : en attente, nouvel essai plus tard, jamais un refus', async (status) => {
    await put(pendingMileage())
    const server = fakeServer({ ...TOKEN, 'PATCH garage/inspection/9/': [{ status }] })
    expect((await syncAll({ store, fetch: server.fetch })).pending).toBe(true)
    const sheet = (await get())!
    expect(sheet.failure).toBeNull()
    expect(sheet.inflight).not.toBeNull()
  })

  it('400 : refus corrigeable avec ses champs ; la correction part avec une nouvelle clé', async () => {
    await put(pendingMileage())
    const server = fakeServer({ ...TOKEN, 'PATCH garage/inspection/9/': [{ status: 400, body: { start_mileage: ['Trop bas'] } }, { status: 200, body: { ignored_fields: [] } }] })
    await syncAll({ store, fetch: server.fetch })
    let sheet = (await get())!
    expect(sheet.failure).toMatchObject({ code: 'invalid', fields: { start_mileage: ['Trop bas'] } })
    expect(sheet.inflight).toBeNull()
    // Rien ne part tant que la page n'a pas effacé le refus
    await syncAll({ store, fetch: server.fetch })
    expect(server.sent()).toHaveLength(1)
    await store.updateSheet(1, 9, (s) => s && { ...s, failure: null, wanted: { ...s.wanted, fields: { ...s.wanted.fields, startMileage: 84500 } } })
    await syncAll({ store, fetch: server.fetch })
    const [refused, corrected] = server.sent()
    expect(corrected.key).not.toBe(refused.key)
    sheet = (await get())!
    expect(sheet.synced.fields.startMileage).toBe(84500)
  })

  it.each([['sheet_validated'], ['sheet_expired']])('409 %s : refus définitif', async (code) => {
    await put(pendingMileage())
    const server = fakeServer({ ...TOKEN, 'PATCH garage/inspection/9/': [{ status: 409, body: { code, message: 'Non' } }] })
    await syncAll({ store, fetch: server.fetch })
    expect((await get())!.failure).toMatchObject({ code, message: 'Non' })
  })

  it('404 sur la fiche : supprimée (vérifiée par une relecture)', async () => {
    await put(pendingMileage())
    const server = fakeServer({ ...TOKEN, 'PATCH garage/inspection/9/': [{ status: 404 }], 'GET garage/inspection/9/': [{ status: 404 }] })
    await syncAll({ store, fetch: server.fetch })
    expect((await get())!.failure).toMatchObject({ code: 'sheet_deleted' })
  })

  it('404 sur la suppression d’un dégât : un succès', async () => {
    await put(offlineSheet({ synced: state({ damages: [item({ localId: 'a', serverId: 4, description: 'x' })] }), wanted: state({ damageChoice: 'none' }) }))
    const server = fakeServer({ ...TOKEN, 'DELETE garage/inspection/9/damages/4/': [{ status: 404 }] })
    await syncAll({ store, fetch: server.fetch })
    const sheet = (await get())!
    expect(sheet.failure).toBeNull()
    expect(sheet.synced.damages).toEqual([])
  })

  it.each([403, 413, 418])('%i : refus à décider (« Réessayer » ou « Supprimer »)', async (status) => {
    await put(pendingMileage())
    const server = fakeServer({ ...TOKEN, 'PATCH garage/inspection/9/': [{ status }] })
    await syncAll({ store, fetch: server.fetch })
    expect((await get())!.failure).toMatchObject({ code: 'refused', status })
  })

  it('une fiche refusée ne bloque pas l’envoi des autres', async () => {
    await put(pendingMileage())
    await put(pendingMileage({ id: 10 }))
    const server = fakeServer({
      ...TOKEN,
      'PATCH garage/inspection/9/': [{ status: 409, body: { code: 'sheet_expired', message: '' } }],
      'PATCH garage/inspection/10/': [{ status: 200, body: { ignored_fields: [] } }],
    })
    expect((await syncAll({ store, fetch: server.fetch })).sent).toBe(1)
    expect((await get(10))!.inflight).toBeNull()
  })

  it('erreur du serveur sur une fiche : elle attend, les suivantes partent quand même (revue de code)', async () => {
    await put(pendingMileage())
    await put(pendingMileage({ id: 10 }))
    const server = fakeServer({
      ...TOKEN,
      'PATCH garage/inspection/9/': [{ status: 500 }],
      'PATCH garage/inspection/10/': [{ status: 200, body: { ignored_fields: [] } }],
    })
    const report = await syncAll({ store, fetch: server.fetch })
    expect(report).toMatchObject({ sent: 1, pending: true })
    expect((await get(9))!.inflight).not.toBeNull()
    expect((await get(9))!.failure).toBeNull()
  })

  it('succès dont le corps n’est pas du JSON (portail Wi-Fi) : jamais pris pour un succès, même clé au retour', async () => {
    await put(pendingMileage())
    const html: typeof globalThis.fetch = (async (input: RequestInfo | URL) =>
      String(input).includes('token/') ? new Response(JSON.stringify({ access: 'A1' }), { status: 200 })
        : new Response('<html>Connexion au Wi-Fi</html>', { status: 200 })) as typeof globalThis.fetch
    expect((await syncAll({ store, fetch: html })).pending).toBe(true)
    const sheet = (await get())!
    expect(sheet.inflight).not.toBeNull()
    expect(sheet.synced.fields.startMileage).toBeNull()
  })

  it('404 sur une création alors que la fiche existe : un refus, pas une boucle (revue de code)', async () => {
    const wanted = state({ damages: [item({ description: 'Rayure' })] })
    await put(offlineSheet({ wanted, draft: wanted }))
    const server = fakeServer({ ...TOKEN, 'POST garage/inspection/9/damages/': [{ status: 404 }], 'GET garage/inspection/9/': [{ status: 200, body: {} }] })
    await syncAll({ store, fetch: server.fetch })
    expect(server.sent()).toHaveLength(1)
    expect((await get())!.failure).toMatchObject({ code: 'refused', status: 404 })
  })

  it('renouvellement accepté : le refus passé de la session est oublié', async () => {
    await store.setMeta(SESSION_ENDED_META, true)
    await put(pendingMileage())
    const server = fakeServer({ ...TOKEN, 'PATCH garage/inspection/9/': [{ status: 200, body: { ignored_fields: [] } }] })
    await syncAll({ store, fetch: server.fetch })
    expect(await store.getMeta(SESSION_ENDED_META)).toBeUndefined()
  })

  it('jamais avec le compte d’un autre (D6) ; identifiant du jeton en chaîne comparé en nombre', async () => {
    await put(pendingMileage({ userId: 2 }))
    await put(pendingMileage({ id: 10 }))
    const server = fakeServer({ ...TOKEN, 'PATCH garage/inspection/10/': [{ status: 200, body: { ignored_fields: [] } }] })
    await syncAll({ store, fetch: server.fetch })
    expect(server.sent().map((call) => call.url)).toEqual(['garage/inspection/10/'])
    expect((await get(9, 2))!.inflight).toBeNull()
  })

  it('sans session (déconnecté) : rien ne part', async () => {
    await store.deleteMeta(SESSION_META)
    await put(pendingMileage())
    const server = fakeServer({})
    expect((await syncAll({ store, fetch: server.fetch })).sent).toBe(0)
    expect(server.calls).toHaveLength(0)
  })

  it('verrou : un seul envoi à la fois ; `ifAvailable` ne l’attend pas', async () => {
    let release!: () => void
    const held = withSyncLock(() => new Promise<void>((resolve) => { release = resolve }))
    await Promise.resolve()
    expect(await withSyncLock(async () => 'deux', { ifAvailable: true })).toBeUndefined()
    const waiting = withSyncLock(async () => 'trois')
    release()
    await held
    expect(await waiting).toBe('trois')
  })
})

describe('syncAll : contrôle terminé sans réseau (story 6.1, PR 2)', () => {
  let store: ReturnType<typeof memoryStore>
  const FINISHED = '2026-12-28T09:00:00.000Z'
  beforeEach(async () => {
    resetSyncSession()
    store = memoryStore()
    await store.setMeta(SESSION_META, { refresh: 'R', userId: '1', apiUrl: 'http://api' })
  })
  const put = (sheet: OfflineSheet) => store.updateSheet(sheet.userId, sheet.id, () => sheet)

  it('saisies puis validation, toutes avec l’heure du clic ; validée : copie effacée', async () => {
    await put(pendingMileage({ finishedAt: FINISHED }))
    const server = fakeServer({
      ...TOKEN,
      'PATCH garage/inspection/9/': [{ status: 200, body: { ignored_fields: [] } }],
      'POST garage/inspection/9/validate/': [{ status: 200, body: { id: 9, status: 'validated', warnings: [] } }],
    })
    const report = await syncAll({ store, fetch: server.fetch })
    expect(server.sent().map((call) => `${call.method} ${call.url}`)).toEqual(['PATCH garage/inspection/9/', 'POST garage/inspection/9/validate/'])
    expect(server.sent().every((call) => call.finished === FINISHED && call.key)).toBe(true)
    expect(report.validated).toEqual([9])
    expect(await store.getSheet(1, 9)).toBeUndefined()
  })

  it('pas terminée : aucune validation, aucun en-tête', async () => {
    await put(pendingMileage())
    const server = fakeServer({ ...TOKEN, 'PATCH garage/inspection/9/': [{ status: 200, body: { ignored_fields: [] } }] })
    await syncAll({ store, fetch: server.fetch })
    expect(server.sent()).toHaveLength(1)
    expect(server.sent()[0].finished).toBeNull()
  })

  it('maintenance à confirmer (D8) : la fiche attend, saisies gardées ; la confirmation repart avec une nouvelle clé', async () => {
    await put(offlineSheet({ finishedAt: FINISHED }))
    const confirmation = { requires_confirmation: true, vehicle_rented: false, blocking_conditions: [{ key: 'wear:1', code: 'wear_critical' }] }
    const first = fakeServer({ ...TOKEN, 'POST garage/inspection/9/validate/': [{ status: 200, body: confirmation }] })
    await syncAll({ store, fetch: first.fetch })
    const waiting = (await store.getSheet(1, 9))!
    expect(waiting.failure?.code).toBe('maintenance')
    expect(waiting.failure?.confirmation?.blocking_conditions).toEqual(confirmation.blocking_conditions)
    expect(waiting.finishedAt).toBe(FINISHED)
    // Rien ne repart tant que le garagiste n'a pas répondu
    const idle = fakeServer({ ...TOKEN })
    await syncAll({ store, fetch: idle.fetch })
    expect(idle.sent()).toHaveLength(0)
    // Confirmé à l'ouverture de la fiche
    await store.updateSheet(1, 9, (sheet) => sheet && { ...sheet, failure: null, confirmedConditions: ['wear:1'] })
    const second = fakeServer({ ...TOKEN, 'POST garage/inspection/9/validate/': [{ status: 200, body: { id: 9, status: 'validated' } }] })
    await syncAll({ store, fetch: second.fetch })
    const [confirmed] = second.sent()
    expect(confirmed.body).toEqual({ confirmed_conditions: ['wear:1'] })
    expect(confirmed.key).not.toBe(first.sent()[0].key)
    expect(confirmed.finished).toBe(FINISHED)
    expect(await store.getSheet(1, 9)).toBeUndefined()
  })

  it('validation : une réponse qui ne dit ni « validée » ni « à confirmer » n’efface jamais la copie (revue de code)', async () => {
    await put(offlineSheet({ finishedAt: FINISHED }))
    const odd = fakeServer({ ...TOKEN, 'POST garage/inspection/9/validate/': [{ status: 200, body: { id: 9, status: 'open' } }] })
    expect((await syncAll({ store, fetch: odd.fetch })).pending).toBe(true)
    const kept = (await store.getSheet(1, 9))!
    expect(kept.inflight?.op.type).toBe('validate')
    expect(kept.failure).toBeNull()
  })

  it('validation refusée car déjà validée : nos saisies étaient toutes acceptées, la copie part (revue de code)', async () => {
    await put(offlineSheet({ finishedAt: FINISHED }))
    const server = fakeServer({ ...TOKEN, 'POST garage/inspection/9/validate/': [{ status: 409, body: { code: 'sheet_validated', message: '' } }] })
    const report = await syncAll({ store, fetch: server.fetch })
    expect(report.validated).toEqual([9])
    expect(await store.getSheet(1, 9)).toBeUndefined()
  })

  it('expirée à l’arrivée malgré l’en-tête : refus définitif, copie gardée', async () => {
    await put(offlineSheet({ finishedAt: FINISHED }))
    const server = fakeServer({ ...TOKEN, 'POST garage/inspection/9/validate/': [{ status: 409, body: { code: 'sheet_expired', message: 'Expiré.' } }] })
    await syncAll({ store, fetch: server.fetch })
    expect((await store.getSheet(1, 9))?.failure?.code).toBe('sheet_expired')
  })
})

