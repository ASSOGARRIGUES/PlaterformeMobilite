/// <reference lib="webworker" />
/**
 * Service worker de l'application (story 6.1, PR 2). Ce que faisait la configuration de `vite.config.ts` (précache,
 * page de repli, caches de la lecture du PV et de la plaque), plus l'envoi des contrôles saisis hors ligne quand le
 * réseau revient, même application fermée (Android : `sync`), et une notification quand un envoi demande une action.
 *
 * Une nouvelle version n'est activée que sur demande de la page (`SKIP_WAITING`), quand aucune fiche n'est ouverte et
 * que rien n'attend d'être envoyé (AC 18).
 */
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching'
import { NavigationRoute, registerRoute } from 'workbox-routing'
import { CacheFirst } from 'workbox-strategies'
import { ExpirationPlugin } from 'workbox-expiration'
import { CacheableResponsePlugin } from 'workbox-cacheable-response'
import { clientsClaim } from 'workbox-core'
import { indexedDbStore } from './offline/store'
import { syncAll, withSyncLock } from './offline/sync'
import { ATTENTION_MESSAGE, notifyProblems } from './offline/notify'

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: (string | { url: string; revision: string | null })[] }
type SyncEvent = ExtendableEvent & { tag: string }

const YEAR = 365 * 24 * 3600

const manifest = self.__WB_MANIFEST
cleanupOutdatedCaches()
precacheAndRoute(manifest)
clientsClaim()

// En développement, rien n'est précaché : sans index.html, pas de page de repli (le service worker ne démarrerait pas)
if (manifest.some((entry) => (typeof entry === 'string' ? entry : entry.url).endsWith('index.html'))) {
  registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: [/^\/api\//, /^\/admin\//] }))
}

// Lecture du PV (story 4.2) : jamais précachée pour tout le monde à l'installation, mise en cache à la première lecture
registerRoute(
  ({ url }) => /\/(ocr\/|assets\/(ocr-|pvreader|pvReaderEngine|pdf\.worker))/.test(url.href),
  new CacheFirst({
    cacheName: 'pv-reader',
    plugins: [new ExpirationPlugin({ maxEntries: 20, maxAgeSeconds: YEAR }), new CacheableResponsePlugin({ statuses: [0, 200] })],
  }),
)

// Lecture de plaque (story 9.3) : moteur, WebAssembly et modèles, gardés après le premier scan
registerRoute(
  ({ url }) => /\/assets\/(plateruntime-|plateEngine-|ort-wasm-|yolo-|cct_)/.test(url.href),
  new CacheFirst({
    cacheName: 'plate-reader',
    plugins: [new ExpirationPlugin({ maxEntries: 12, maxAgeSeconds: YEAR }), new CacheableResponsePlugin({ statuses: [200] })],
  }),
)

// Jamais pendant une fiche ouverte, dans aucune fenêtre : la page qui le demande ne voit que la sienne (AC 18)
const SHEET_PAGE = /\/garage\/(inspection|intervention)\/\d+/
self.addEventListener('message', (event) => {
  if ((event.data as { type?: string } | null)?.type !== 'SKIP_WAITING') return
  event.waitUntil((async () => {
    const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    if (!pages.some((page) => SHEET_PAGE.test(new URL(page.url).pathname))) await self.skipWaiting()
  })())
})

// ── Envoi application fermée ────────────────────────────────────────────────

const SYNC_TAG = 'garage-offline'
const show = (tag: string, id: number) =>
  self.registration.showNotification(ATTENTION_MESSAGE, { icon: '/favicon.png', tag, data: { id } })

const canNotify = async () => Notification.permission === 'granted'
  && !(await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).some((client) => client.visibilityState === 'visible')

/** Rejetée s'il reste un envoi : le navigateur relancera `sync` plus tard. */
async function sendPending() {
  const report = await withSyncLock(() => syncAll({ store: indexedDbStore, fetch: self.fetch.bind(self) }))
  if (!report) throw new Error('Envoi déjà en cours')
  await notifyProblems({ store: indexedDbStore, canNotify, show }, report.sessionEnded).catch(() => undefined)
  if (report.pending && !report.sessionEnded) throw new Error('Envoi incomplet')
}

self.addEventListener('sync', (event) => {
  const sync = event as SyncEvent
  if (sync.tag === SYNC_TAG) sync.waitUntil(sendPending())
})

// Appui : reprendre une page ouverte sur la fiche, ou l'ouvrir
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const id = (event.notification.data as { id?: number } | null)?.id
  const path = id ? `/garage/inspection/${id}` : '/garage'
  event.waitUntil((async () => {
    // Une page de cette application, contrôlée par ce service worker (sinon `navigate` est refusé)
    const pages = await self.clients.matchAll({ type: 'window' })
    const page = pages.find((client) => client.url.startsWith(self.location.origin))
    if (page) {
      await page.focus()
      const moved = await page.navigate(path).catch(() => null)
      if (moved) return
    }
    await self.clients.openWindow(path)
  })())
})
