/**
 * Côté page de la saisie hors ligne (story 6.1) : session de l'envoi, déclenchement de l'envoi, conversions entre l'état
 * du stepper (`LocalDamage`, `LocalTask`, avec des URL pour l'affichage) et la copie gardée sur l'appareil (sans URL).
 */
import { useEffect, useState } from 'react'
import { API_URL, REFRESH_TOKEN_KEY } from '../../constants'
import { InspectionSheet, LocalDamage, LocalTask } from '../../types/garage'
import { TaskCatalogItem } from '../../components/garage/taskCardUtils'
import { catalogPeriodicityLabel } from '../../components/garage/periodicityUtils'
import { onSheetChanged } from '../../offline/events'
import { hasLocalChanges, nextRequest, photoKey, serverPhotoKey } from '../../offline/plan'
import { tokenOwner } from '../../providers/persistedQueries'
import { offlineStore } from '../../offline/store'
import { resetSyncSession, SESSION_ENDED_META, SESSION_META, SessionMeta, syncAll, withSyncLock } from '../../offline/sync'
import { ATTENTION_MESSAGE, notifyProblems, SESSION_NOTIFIED_META } from '../../offline/notify'
import { DamageChoice, InspectionDraft, OfflineItem, OfflinePhoto, OfflineRefs, OfflineSheet, SheetState } from '../../offline/types'

// ── Session de l'envoi ─────────────────────────────────────────────────────

/** Compte du jeton de renouvellement : celui de la copie gardée (même lecture que les requêtes persistées, 6.2). */
export const tokenUserId = tokenOwner

/** Écrite au démarrage et à la connexion : le service worker (PR 2) ne lit pas `localStorage`. */
export async function writeSyncSession() {
  const refresh = localStorage.getItem(REFRESH_TOKEN_KEY)
  const userId = tokenUserId()
  if (!refresh || userId === null) return
  const store = offlineStore()
  const previous = await store.getMeta<SessionMeta>(SESSION_META)
  if (previous?.refresh !== refresh) {
    resetSyncSession()
    await store.deleteMeta(SESSION_ENDED_META)
    // Nouvelle session : une session refusée plus tard sera de nouveau signalée (src/sw.ts)
    await store.deleteMeta(SESSION_NOTIFIED_META)
  }
  await store.setMeta(SESSION_META, { refresh, userId, apiUrl: API_URL } satisfies SessionMeta)
}

/** Déconnexion : la session de l'envoi est retirée ; les saisies restent sur l'appareil (D6). */
export async function clearSyncSession() {
  resetSyncSession()
  try {
    await offlineStore().deleteMeta(SESSION_META)
  } catch {
    // Stockage indisponible : rien n'y était écrit
  }
}

// ── Déclenchement de l'envoi ───────────────────────────────────────────────

let running: Promise<void> | null = null
let again = false
let syncing = false
let pending = false
const syncListeners = new Set<() => void>()
const notify = () => syncListeners.forEach((listener) => listener())

/**
 * Lance l'envoi, ou le relance à la fin de celui en cours (une écriture arrivée pendant l'envoi ne doit jamais rester
 * sans réveil). Un autre onglet (ou le service worker) qui tient le verrou envoie à sa place : il relit la base.
 */
export function requestSync(): Promise<void> {
  if (running) {
    again = true
    return running
  }
  running = (async () => {
    syncing = true
    notify()
    try {
      do {
        again = false
        const report = await withSyncLock(() => syncAll({ store: offlineStore(), fetch: (...args) => globalThis.fetch(...args) }), { ifAvailable: true })
        pending = report?.pending ?? pending
        // Application en arrière-plan mais vivante : c'est elle qui reçoit le refus, pas le service worker (AC 16)
        if (report) await notifyFromHiddenPage(report.sessionEnded)
      } while (again)
      // Il reste un envoi : le navigateur le relancera au retour du réseau, même application fermée
      if (pending) registerBackgroundSync()
    } catch {
      pending = true // base indisponible : nouvel essai plus tard
    } finally {
      syncing = false
      running = null
      notify()
    }
  })()
  return running
}

/** Notification affichée par le service worker pour une page cachée ; rien si la page est à l'écran (elle le montre). */
async function notifyFromHiddenPage(sessionEnded: boolean) {
  if (typeof document === 'undefined' || document.visibilityState !== 'hidden') return
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted' || !navigator.serviceWorker) return
  const registration = await navigator.serviceWorker.ready.catch(() => undefined)
  if (!registration) return
  await notifyProblems({
    store: offlineStore(),
    canNotify: async () => document.visibilityState === 'hidden',
    show: (tag, id) => registration.showNotification(ATTENTION_MESSAGE, { icon: '/favicon.png', tag, data: { id } }),
  }, sessionEnded).catch(() => undefined)
}

/** Envoi en cours (« Envoi… »), et reste-t-il quelque chose après le dernier envoi (réseau, serveur en erreur). */
export function useSyncActivity(): { syncing: boolean; pending: boolean } {
  const [state, setState] = useState({ syncing, pending })
  useEffect(() => {
    const listener = () => setState({ syncing, pending })
    syncListeners.add(listener)
    return () => {
      syncListeners.delete(listener)
    }
  }, [])
  return state
}

/** Fiches de l'utilisateur gardées sur l'appareil, relues à chaque changement. */
export function useOfflineSheets(userId: number | null): OfflineSheet[] | undefined {
  const [sheets, setSheets] = useState<OfflineSheet[] | undefined>(undefined)
  useEffect(() => {
    if (userId === null) {
      setSheets([])
      return
    }
    let alive = true
    const read = () =>
      offlineStore().listSheets(userId).then((list) => alive && setSheets(list)).catch(() => alive && setSheets([]))
    void read()
    const stop = onSheetChanged((change) => {
      if (change.userId === userId) void read()
    })
    return () => {
      alive = false
      stop()
    }
  }, [userId])
  return sheets
}

/** Fiche gardée qui attend encore un envoi, un refus à régler ou une validation. */
export const isWaiting = (sheet: OfflineSheet) => hasLocalChanges(sheet) || sheet.finishedAt != null

/** Refus définitifs : ces saisies ne partiront plus (validé, expiré ou supprimé ailleurs). */
const DEFINITIVE = ['sheet_validated', 'sheet_expired', 'sheet_deleted']

let persistAsked = false
/** Demande une seule fois que la base ne soit pas effacée quand l'appareil manque de place, sans rien afficher. */
export function askPersistentStorage() {
  if (persistAsked) return
  persistAsked = true
  void navigator.storage?.persist?.().catch(() => undefined)
}

// ── Conversions ────────────────────────────────────────────────────────────

/** Vignette neutre d'une photo déjà sur le serveur quand son URL n'est pas connue (hors ligne, après réouverture). */
export const OFFLINE_PHOTO_SRC =
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 3"><rect width="4" height="3" fill="#dee2e6"/></svg>')

function toPhotos(photos: string[], photoIds: (number | null)[] | undefined): OfflinePhoto[] {
  return photos.map((src, index) => {
    const id = photoIds?.[index] ?? null
    return id != null ? { id, key: serverPhotoKey(id), src: null } : { id: null, key: photoKey(src), src }
  })
}

function fromPhotos(photos: OfflinePhoto[], urls: Map<number, string>) {
  return {
    photos: photos.map((photo) => photo.src ?? (photo.id != null ? urls.get(photo.id) : undefined) ?? OFFLINE_PHOTO_SRC),
    photoIds: photos.map((photo) => photo.id),
  }
}

export const damageToItem = (damage: LocalDamage): OfflineItem => ({
  localId: damage.localId,
  serverId: damage.serverId ?? null,
  description: damage.description,
  photos: toPhotos(damage.photos, damage.photoIds),
})

export const itemToDamage = (item: OfflineItem, urls: Map<number, string>): LocalDamage => ({
  localId: item.localId,
  serverId: item.serverId ?? undefined,
  description: item.description,
  ...fromPhotos(item.photos, urls),
})

export const taskToItem = (task: LocalTask): OfflineItem => ({
  localId: task.localId,
  serverId: task.serverId ?? null,
  description: task.description ?? '',
  photos: toPhotos(task.photos, task.photoIds),
  catalogTaskId: task.catalogTaskId ?? null,
  name: task.name,
})

export function itemToTask(item: OfflineItem, catalogById: Map<number, TaskCatalogItem>, urls: Map<number, string>, sheetId: number): LocalTask {
  const catalogItem = item.catalogTaskId != null ? catalogById.get(item.catalogTaskId) : undefined
  return {
    localId: item.localId,
    serverId: item.serverId ?? undefined,
    sheetId,
    catalogTaskId: item.catalogTaskId ?? undefined,
    name: catalogItem?.name || item.name || 'Tâche',
    type: 'planned',
    periodicityLabel: catalogItem ? catalogPeriodicityLabel(catalogItem) : undefined,
    icon: catalogItem?.icon,
    isWearTask: false,
    description: item.description,
    parts: [],
    ...fromPhotos(item.photos, urls),
  }
}

/** URL des photos du serveur, pour l'affichage seulement (jamais gardées sur l'appareil). */
export function photoUrls(sheet: InspectionSheet | undefined): Map<number, string> {
  const urls = new Map<number, string>()
  sheet?.damages.forEach((damage) => damage.photos.forEach((photo) => urls.set(photo.id, photo.url)))
  sheet?.tasks.forEach((task) => task.photos.forEach((photo) => urls.set(photo.id, photo.url)))
  return urls
}

export function stateFromServer(sheet: InspectionSheet, draft: InspectionDraft): SheetState {
  const photos = (list: { id: number }[]) => list.map((photo) => ({ id: photo.id, key: serverPhotoKey(photo.id), src: null }))
  const choice: DamageChoice = sheet.damages.length ? 'report' : null
  return {
    fields: draft,
    currentStep: sheet.current_step ?? 1,
    damageChoice: choice,
    damages: sheet.damages.map((damage) => ({ localId: `d${damage.id}`, serverId: damage.id, description: damage.description, photos: photos(damage.photos) })),
    tasks: sheet.tasks.map((task) => ({
      localId: `t${task.id}`, serverId: task.id, description: task.description ?? '', photos: photos(task.photos),
      catalogTaskId: task.catalog_task ?? null, name: task.catalog_task != null ? (task.catalog_task_name ?? task.name ?? '') : (task.name ?? ''),
    })),
  }
}

/** De quoi rouvrir la fiche sans réseau. Liste fermée de champs du véhicule : ni contrat, ni bénéficiaire, ni URL (AC 20). */
export function refsFromServer(sheet: InspectionSheet, catalog: TaskCatalogItem[], measurableTasks: { id: number; name: string; icon?: string | null }[]): OfflineRefs {
  const { vehicle } = sheet
  return {
    vehicle: {
      id: vehicle.id, imat: vehicle.imat, brand: vehicle.brand, modele: vehicle.modele, type: vehicle.type ?? '',
      status: vehicle.status ?? '', kilometer: vehicle.kilometer ?? null,
    },
    catalog: catalog.map((task) => ({ ...(task as unknown as Record<string, unknown>), id: task.id, name: task.name })),
    measurableTasks: measurableTasks.map(({ id, name, icon }) => ({ id, name, icon })),
  }
}

// ── Suppression d'une fiche de contrôle ────────────────────────────────────

/** La suppression attend l'envoi en cours : sinon il recevrait un 404 et afficherait « Contrôle supprimé ». */
export const withSheetLock = <T,>(fn: () => Promise<T>) => withSyncLock(fn)

/** Après la suppression du contrôle (204 ou 404) : la copie du téléphone part aussi. */
export async function forgetOfflineSheet(sheetId: number) {
  const userId = tokenUserId()
  if (userId === null) return
  await offlineStore().updateSheet(userId, sheetId, () => null).catch(() => undefined)
}

/** Contrôles de l'utilisateur pas encore envoyés ou validés (fenêtre de déconnexion, E10). Base illisible : 0. */
export async function countWaitingSheets(): Promise<number> {
  const userId = tokenUserId()
  if (userId === null) return 0
  try {
    // « partira quand vous vous reconnecterez » : pas les refus définitifs, qui ne partiront plus
    return (await offlineStore().listSheets(userId)).filter((sheet) => isWaiting(sheet) && !DEFINITIVE.includes(sheet.failure?.code ?? '')).length
  } catch {
    return 0
  }
}

/** Contrôles qui ont vraiment une requête à envoyer (mise à jour de l'application, AC 18). Pas ceux qui attendent une
 * action (maintenance à confirmer, refus) ni une frappe que rien ne peut envoyer : leur copie reste dans la base, que
 * la nouvelle version relit ; ils ne bloquent donc pas la mise à jour sans fin (revue de code). Base illisible : 0. */
export async function countSendingSheets(): Promise<number> {
  const userId = tokenUserId()
  if (userId === null) return 0
  try {
    return (await offlineStore().listSheets(userId)).filter((sheet) => !sheet.failure && (!!sheet.inflight || nextRequest(sheet) !== null)).length
  } catch {
    return 0
  }
}

// ── Notifications et envoi application fermée (PR 2) ───────────────────────

let notificationAsked = false
/** Au premier « Terminer » : demandée une fois ; un refus n'empêche rien et n'est pas redemandé (AC 16). */
export function askNotificationPermission() {
  if (notificationAsked || typeof Notification === 'undefined' || Notification.permission !== 'default') return
  notificationAsked = true
  void Notification.requestPermission().catch(() => undefined)
}

export const BACKGROUND_SYNC_TAG = 'garage-offline'

/** Demande au navigateur de relancer l'envoi dès le retour du réseau, même application fermée (Android, Chrome, Edge). */
export function registerBackgroundSync() {
  if (typeof navigator === 'undefined' || !navigator.serviceWorker) return
  void navigator.serviceWorker.ready
    .then((registration) => (registration as ServiceWorkerRegistration & { sync?: { register: (tag: string) => Promise<void> } }).sync?.register(BACKGROUND_SYNC_TAG))
    .catch(() => undefined)
}
