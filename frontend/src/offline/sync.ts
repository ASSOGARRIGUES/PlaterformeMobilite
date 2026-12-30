/**
 * Envoi des fiches gardées sur l'appareil (story 6.1). `fetch` directement, jamais les hooks Refine ni axios : ceux-ci
 * refusent tout envoi hors ligne (6.2) et lisent `localStorage`, absent du service worker. L'envoi a sa propre session
 * (magasin `meta`) et son propre jeton d'accès ; il ne prend que les fiches du compte de cette session (D6).
 *
 * `inflight` est écrit avant l'envoi, avec sa clé : tant qu'aucune réponse définitive n'est reçue, c'est la même requête
 * (même clé, même corps) qui repart, même si la saisie a changé depuis. La suite part après.
 */
import { emitSheetChanged } from './events'
import { applyItemGone, applySuccess, nextRequest } from './plan'
import { OfflineStore } from './store'
import { Inflight, OfflineSheet, SyncFailure } from './types'

export type SessionMeta = { refresh: string; userId: number | string; apiUrl: string }
export const SESSION_META = 'session'
/** Le renouvellement du jeton a été refusé : les saisies attendent la reconnexion du même compte. */
export const SESSION_ENDED_META = 'sessionEnded'

export const READ_TIMEOUT_MS = 20_000
/** Une photo en réseau faible peut être longue : au-delà, elle repartirait sans fin. */
export const PHOTO_TIMEOUT_MS = 120_000

export type SyncDeps = { store: OfflineStore; fetch: typeof fetch }
export type SyncReport = {
  /** Requêtes acceptées. */
  sent: number
  /** Il reste quelque chose à envoyer (réseau, serveur en erreur, session finie). */
  pending: boolean
  sessionEnded: boolean
  /** Fiches validées pendant cet envoi (copie effacée). */
  validated: number[]
}

type Outcome =
  | { type: 'ok'; status: number; data: unknown }
  | { type: 'http'; status: number; data: unknown }
  | { type: 'network' }
  /** 408, 429, 5xx : la requête repart plus tard, mais les autres fiches peuvent partir (revue de code). */
  | { type: 'server' }
  | { type: 'session' }

export function newKey(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** Identifiant du compte, nombre ou chaîne selon la version de simplejwt : toujours comparé en nombre. */
export const asUserId = (value: unknown): number | null => {
  const id = typeof value === 'string' ? Number(value) : value
  return typeof id === 'number' && Number.isInteger(id) ? id : null
}

/** Requête et lecture du corps sous le même délai : un corps qui n'arrive jamais ne garde pas le verrou de l'envoi.
 * `data` vaut `undefined` quand le corps n'est pas du JSON (portail Wi-Fi, corps coupé). */
async function fetchWithTimeout(deps: SyncDeps, url: string, init: RequestInit, timeout: number): Promise<{ response: Response; data: unknown }> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeout)
  try {
    const response = await deps.fetch(url, { ...init, signal: controller.signal })
    if (response.status === 204) return { response, data: null }
    try {
      return { response, data: await response.json() }
    } catch {
      return { response, data: undefined }
    }
  } finally {
    clearTimeout(timer)
  }
}

let access: { refresh: string; token: string } | null = null

/** Jeton d'accès de l'envoi ; `null` si le renouvellement est refusé (session finie), `undefined` faute de réseau. */
async function accessToken(deps: SyncDeps, session: SessionMeta, force = false): Promise<string | null | undefined> {
  if (!force && access?.refresh === session.refresh) return access.token
  let response: Response
  let body: unknown
  try {
    ({ response, data: body } = await fetchWithTimeout(deps, `${session.apiUrl}/token/refresh/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh: session.refresh }),
    }, READ_TIMEOUT_MS))
  } catch {
    return undefined
  }
  if (response.status === 400 || response.status === 401) {
    access = null
    return null
  }
  if (!response.ok) return undefined
  const data = body as { access?: string } | null | undefined
  if (!data?.access) return undefined
  access = { refresh: session.refresh, token: data.access }
  return access.token
}

/** Tests : oublie le jeton d'accès gardé en mémoire. */
export function resetSyncSession() {
  access = null
}

async function send(deps: SyncDeps, session: SessionMeta, method: string, path: string, body: unknown, key: string | null, timeout: number, finishedAt: string | null = null): Promise<Outcome> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const token = await accessToken(deps, session, attempt > 0)
    if (token === undefined) return { type: 'network' }
    if (token === null) return { type: 'session' }
    let response: Response
    let data: unknown
    try {
      ({ response, data } = await fetchWithTimeout(deps, `${session.apiUrl}/${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(key ? { 'Idempotency-Key': key } : {}),
          // Contrôle terminé : toutes ses requêtes portent l'heure du clic, l'expiration s'y juge (D3)
          ...(finishedAt ? { 'X-Finished-At': finishedAt } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      }, timeout))
    } catch {
      return { type: 'network' }
    }
    if (response.status === 401 && attempt === 0) continue
    if (response.status === 401) return { type: 'session' }
    // Serveur en difficulté ou trop sollicité : rien n'est perdu, nouvel essai plus tard
    if (response.status === 408 || response.status === 429 || response.status >= 500) return { type: 'server' }
    // Succès sans corps lisible (portail Wi-Fi, réponse coupée) : jamais pris pour un succès, la même clé repart
    if (response.ok && data === undefined) return { type: 'network' }
    return response.ok ? { type: 'ok', status: response.status, data } : { type: 'http', status: response.status, data: data ?? null }
  }
  return { type: 'session' }
}

function message(data: unknown, fallback: string): string {
  const body = data && typeof data === 'object' ? (data as { message?: unknown; detail?: unknown }) : {}
  if (typeof body.message === 'string' && body.message) return body.message
  if (typeof body.detail === 'string' && body.detail) return body.detail
  return fallback
}

/** Refus du serveur pour une requête : `null` quand la requête est en fait réussie (objet déjà supprimé). */
async function failureFor(deps: SyncDeps, session: SessionMeta, sheet: OfflineSheet, request: Inflight, status: number, data: unknown): Promise<SyncFailure | 'gone' | 'retry'> {
  if (status === 404) {
    if (request.method === 'DELETE' && request.op.type !== 'fields') return 'gone'
    // La fiche, ou seulement l'objet visé ? Relire la fiche : supprimée, ou hors de la portée de l'utilisateur
    const check = await send(deps, session, 'GET', `garage/inspection/${sheet.id}/`, undefined, null, READ_TIMEOUT_MS)
    if (check.type === 'network' || check.type === 'server' || check.type === 'session') return 'retry'
    if (check.type === 'http' && check.status === 404) {
      return { code: 'sheet_deleted', status, message: 'Ce contrôle a été supprimé.' }
    }
    // Une création ne vise aucun objet : la rejouer recevrait le même 404, sans fin
    return request.op.type === 'fields' || request.op.type === 'create' || request.op.type === 'validate'
      ? { code: 'refused', status, message: message(data, "Le serveur a refusé l'envoi.") } : 'gone'
  }
  if (status === 409) {
    const code = (data as { code?: string } | null)?.code
    if (code === 'sheet_validated' || code === 'sheet_expired') return { code, status, message: message(data, '') }
  }
  if (status === 400) {
    const fields = data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : undefined
    // Erreur d'un dégât ou d'une opération : l'étape où la corriger
    const scoped = request.op.type === 'fields' || request.op.type === 'validate' || !fields ? fields : { [request.op.kind === 'damage' ? 'damages' : 'tasks']: Object.values(fields).flat()[0] }
    return { code: 'invalid', status, message: message(data, 'Une saisie a été refusée.'), fields: scoped }
  }
  return { code: 'refused', status, message: message(data, status === 413 ? 'La photo est trop lourde.' : "Le serveur a refusé l'envoi.") }
}

type SheetOutcome = 'done' | 'network' | 'server' | 'session'

async function syncSheet(deps: SyncDeps, session: SessionMeta, userId: number, id: number, report: SyncReport): Promise<SheetOutcome> {
  const { store } = deps
  for (let guard = 0; guard < 500; guard += 1) {
    const sheet = await store.getSheet(userId, id)
    if (!sheet || sheet.failure) return 'done'
    let request = sheet.inflight
    if (!request) {
      const planned = nextRequest(sheet)
      if (!planned) return 'done'
      // Hors ligne : rien ne part, et `inflight` n'est pas écrit : il dirait la requête peut-être passée (une validation
      // ainsi notée grise « Modifier », décision de Simon du 2026-12-30). Le navigateur relance l'envoi au retour du réseau
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'network'
      const inflight: Inflight = { ...planned, key: newKey() }
      const written = await store.updateSheet(userId, id, (current) =>
        current && !current.inflight && !current.failure ? { ...current, inflight } : undefined)
      if (written?.inflight?.key !== inflight.key) continue
      request = inflight
    }
    const outcome = await send(deps, session, request.method, request.path, request.body, request.key, request.photo ? PHOTO_TIMEOUT_MS : READ_TIMEOUT_MS, sheet.finishedAt)
    if (outcome.type === 'network') return 'network'
    if (outcome.type === 'server') return 'server'
    if (outcome.type === 'session') return 'session'
    const sent = request
    const now = new Date().toISOString()
    if (outcome.type === 'ok' && sent.op.type === 'validate') {
      const data = outcome.data as { requires_confirmation?: boolean; status?: string; blocking_conditions?: { key: string }[] } | null
      // Ni validée ni confirmation demandée : réponse inattendue, la même clé repart (jamais une copie effacée à tort)
      if (!data?.requires_confirmation && data?.status !== 'validated') return 'network'
      if (data?.requires_confirmation) {
        // D8 : jamais de maintenance sans le garagiste ; la fiche attend sa confirmation
        const failure: SyncFailure = {
          code: 'maintenance', message: 'Le véhicule doit passer en maintenance : confirmation nécessaire.',
          confirmation: data as SyncFailure['confirmation'],
        }
        await store.updateSheet(userId, id, (current) =>
          current?.inflight?.key === sent.key ? { ...current, inflight: null, confirmedConditions: null, failure, updatedAt: now } : undefined)
      } else {
        // Validée : la copie n'a plus de raison d'être (AC 20)
        await store.updateSheet(userId, id, (current) => (current?.inflight?.key === sent.key ? null : undefined))
        report.validated.push(id)
      }
      report.sent += 1
    } else if (outcome.type === 'ok') {
      await store.updateSheet(userId, id, (current) =>
        current?.inflight?.key === sent.key ? { ...applySuccess(current, sent, outcome.status, outcome.data), inflight: null, updatedAt: now } : undefined)
      report.sent += 1
    } else if (sent.op.type === 'validate' && outcome.status === 409 && (outcome.data as { code?: string } | null)?.code === 'sheet_validated') {
      // La validation part en dernier, quand toutes les saisies sont acceptées : une fiche déjà validée (réponse de la
      // nôtre perdue puis clé abandonnée, ou validée ailleurs) a donc nos saisies ; la copie n'a plus de raison d'être
      await store.updateSheet(userId, id, (current) => (current?.inflight?.key === sent.key ? null : undefined))
      report.validated.push(id)
    } else {
      const failure = await failureFor(deps, session, sheet, sent, outcome.status, outcome.data)
      if (failure === 'retry') return 'network'
      await store.updateSheet(userId, id, (current) => {
        if (current?.inflight?.key !== sent.key) return undefined
        // Un refus oublie `inflight` : la correction part avec une nouvelle clé
        if (failure === 'gone') return { ...applyItemGone(current, sent), inflight: null, updatedAt: now }
        return { ...current, inflight: null, failure, updatedAt: now }
      })
    }
    emitSheetChanged(userId, id)
  }
  return 'done'
}

/**
 * Envoie tout ce qui attend, fiche par fiche. Une fiche refusée ne bloque pas les autres ; une erreur réseau arrête
 * l'envoi (les suivantes échoueraient aussi). Rien n'est jamais effacé ici, sauf une copie entièrement validée (PR 2).
 */
export async function syncAll(deps: SyncDeps): Promise<SyncReport> {
  const report: SyncReport = { sent: 0, pending: false, sessionEnded: false, validated: [] }
  const session = await deps.store.getMeta<SessionMeta>(SESSION_META)
  const userId = asUserId(session?.userId)
  if (!session || userId === null) return report
  const sheets = await deps.store.listSheets(userId)
  for (const sheet of sheets) {
    const outcome = await syncSheet(deps, session, userId, sheet.id, report)
    if (outcome === 'session') {
      await deps.store.setMeta(SESSION_ENDED_META, true)
      report.sessionEnded = true
      report.pending = true
      emitSheetChanged(userId, sheet.id)
      return report
    }
    if (outcome === 'network') {
      report.pending = true
      return report
    }
    // Erreur du serveur propre à cette fiche : elle repartira, les suivantes partent quand même
    if (outcome === 'server') report.pending = true
  }
  // Renouvellement accepté : un refus passé de la session ne vaut plus
  if (access?.refresh === session.refresh) await deps.store.deleteMeta(SESSION_ENDED_META)
  return report
}

// ── Un seul envoi à la fois ────────────────────────────────────────────────

export const SYNC_LOCK = 'garage-offline-sync'
let memoryLock: Promise<unknown> = Promise.resolve()
let memoryHeld = false

type LockManager = { request: <T>(name: string, options: { ifAvailable?: boolean }, fn: (lock: unknown) => Promise<T>) => Promise<T> }
const locks = (): LockManager | undefined => (typeof navigator !== 'undefined' ? (navigator as unknown as { locks?: LockManager }).locks : undefined)

/**
 * Exécute `fn` sous le verrou de l'envoi (onglets et service worker compris, `navigator.locks`). En HTTP, où il
 * n'existe pas, un verrou en mémoire ; la clé d'idempotence protège le reste. `ifAvailable` : renvoie `undefined` sans
 * attendre si le verrou est pris.
 */
export async function withSyncLock<T>(fn: () => Promise<T>, { ifAvailable = false } = {}): Promise<T | undefined> {
  const manager = locks()
  if (manager) return manager.request(SYNC_LOCK, { ifAvailable }, async (lock) => (lock ? fn() : undefined))
  if (ifAvailable && memoryHeld) return undefined
  const run = memoryLock.then(async () => {
    memoryHeld = true
    try {
      return await fn()
    } finally {
      memoryHeld = false
    }
  })
  memoryLock = run.catch(() => undefined)
  return run
}
