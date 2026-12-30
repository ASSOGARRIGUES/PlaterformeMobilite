/**
 * Base locale « garage-offline » (IndexedDB) : magasin `sheets`, clé (userId, id), et magasin `meta` (session de
 * l'envoi). Chaque écriture relit l'enregistrement dans une transaction `readwrite` et ne touche que ce que la fonction
 * change : la page et l'envoi écrivent chacun leurs champs. Une transaction ne reste jamais ouverte pendant un `fetch`.
 *
 * En test, `useMemoryStore()` remplace IndexedDB (absent de jsdom) par une base en mémoire au comportement identique.
 */
import { OfflineSheet } from './types'

export type SheetUpdate = (current: OfflineSheet | undefined) => OfflineSheet | undefined | null

export interface OfflineStore {
  getSheet(userId: number, id: number): Promise<OfflineSheet | undefined>
  listSheets(userId: number): Promise<OfflineSheet[]>
  /** `update` renvoie le nouvel enregistrement, `undefined` pour ne rien changer, `null` pour l'effacer. */
  updateSheet(userId: number, id: number, update: SheetUpdate): Promise<OfflineSheet | undefined>
  getMeta<T>(key: string): Promise<T | undefined>
  setMeta(key: string, value: unknown): Promise<void>
  deleteMeta(key: string): Promise<void>
}

const DB_NAME = 'garage-offline'
const SHEETS = 'sheets'
const META = 'meta'

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error ?? new Error('Transaction annulée'))
  })
}

let opening: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    let req: IDBOpenDBRequest
    try {
      req = indexedDB.open(DB_NAME, 1)
    } catch (error) {
      // Stockage interdit (SecurityError) : pas de promesse rejetée gardée, le prochain essai rouvre
      opening = null
      reject(error)
      return
    }
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(SHEETS)) req.result.createObjectStore(SHEETS, { keyPath: ['userId', 'id'] })
      if (!req.result.objectStoreNames.contains(META)) req.result.createObjectStore(META)
    }
    req.onsuccess = () => {
      // Une nouvelle version ouverte ailleurs (mise à jour de l'application) : on ferme pour ne pas la bloquer
      req.result.onversionchange = () => {
        req.result.close()
        opening = null
      }
      // Fermée par le navigateur (données effacées, manque de mémoire) : rouvrir à la prochaine écriture
      req.result.onclose = () => {
        opening = null
      }
      resolve(req.result)
    }
    req.onerror = () => {
      opening = null
      reject(req.error)
    }
  })
  return opening
}

export const indexedDbStore: OfflineStore = {
  async getSheet(userId, id) {
    const db = await openDb()
    return request(db.transaction(SHEETS).objectStore(SHEETS).get([userId, id]))
  },
  async listSheets(userId) {
    const db = await openDb()
    const all = await request(db.transaction(SHEETS).objectStore(SHEETS).getAll() as IDBRequest<OfflineSheet[]>)
    return all.filter((sheet) => sheet.userId === userId)
  },
  async updateSheet(userId, id, update) {
    const db = await openDb()
    const tx = db.transaction(SHEETS, 'readwrite')
    const store = tx.objectStore(SHEETS)
    let result: OfflineSheet | undefined
    const current = await request(store.get([userId, id]) as IDBRequest<OfflineSheet | undefined>)
    const next = update(current)
    if (next === null) store.delete([userId, id])
    else if (next !== undefined) store.put(next)
    result = next === null ? undefined : next ?? current
    await done(tx)
    return result
  },
  async getMeta(key) {
    const db = await openDb()
    return request(db.transaction(META).objectStore(META).get(key))
  },
  async setMeta(key, value) {
    const db = await openDb()
    const tx = db.transaction(META, 'readwrite')
    tx.objectStore(META).put(value, key)
    await done(tx)
  },
  async deleteMeta(key) {
    const db = await openDb()
    const tx = db.transaction(META, 'readwrite')
    tx.objectStore(META).delete(key)
    await done(tx)
  },
}

/** Base en mémoire, pour les tests (et un navigateur sans IndexedDB : la saisie marche, seulement pas après fermeture). */
export function memoryStore(): OfflineStore & { sheets: Map<string, OfflineSheet>; meta: Map<string, unknown>; failWrites?: boolean } {
  const sheets = new Map<string, OfflineSheet>()
  const meta = new Map<string, unknown>()
  const clone = <T,>(value: T): T => (value === undefined ? value : structuredClone(value))
  const store = {
    sheets,
    meta,
    failWrites: false,
    async getSheet(userId: number, id: number) {
      return clone(sheets.get(`${userId}:${id}`))
    },
    async listSheets(userId: number) {
      return [...sheets.values()].filter((sheet) => sheet.userId === userId).map(clone)
    },
    async updateSheet(userId: number, id: number, update: SheetUpdate) {
      const key = `${userId}:${id}`
      const current = clone(sheets.get(key))
      const next = update(current)
      if (next !== undefined && store.failWrites) throw new DOMException('Stockage plein', 'QuotaExceededError')
      if (next === null) sheets.delete(key)
      else if (next !== undefined) sheets.set(key, clone(next))
      return next === null ? undefined : clone(next ?? current)
    },
    async getMeta<T>(key: string) {
      return clone(meta.get(key)) as T | undefined
    },
    async setMeta(key: string, value: unknown) {
      meta.set(key, clone(value))
    },
    async deleteMeta(key: string) {
      meta.delete(key)
    },
  }
  return store
}

let current: OfflineStore | null = null

/** Base utilisée par l'application : IndexedDB, sinon (navigateur sans, test) en mémoire. */
export function offlineStore(): OfflineStore {
  current ??= typeof indexedDB === 'undefined' ? memoryStore() : indexedDbStore
  return current
}

/** Tests : remplace la base. */
export function setOfflineStore(store: OfflineStore | null) {
  current = store
}
