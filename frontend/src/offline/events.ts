/** Prévenir les écrans qu'une fiche gardée sur l'appareil a changé (envoi, autre onglet, service worker). */
type Listener = (change: { userId: number; id: number }) => void

const listeners = new Set<Listener>()
const CHANNEL = 'garage-offline'
let channel: BroadcastChannel | null | undefined

function getChannel(): BroadcastChannel | null {
  if (channel === undefined) {
    channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL)
    const relay = (event: MessageEvent) => {
      if (event.data?.type === 'sheet') listeners.forEach((listener) => listener(event.data))
    }
    channel?.addEventListener('message', relay)
    // Le BroadcastChannel du service worker n'atteint pas toujours la page (vu sur Android) : il lui écrit aussi
    if (typeof navigator !== 'undefined') navigator.serviceWorker?.addEventListener('message', relay)
  }
  return channel
}

type WorkerClients = { matchAll: (options: object) => Promise<{ postMessage: (message: unknown) => void }[]> }

export function emitSheetChanged(userId: number, id: number) {
  const message = { type: 'sheet', userId, id }
  listeners.forEach((listener) => listener({ userId, id }))
  getChannel()?.postMessage(message)
  // Dans le service worker : aux pages ouvertes
  const clients = (globalThis as { clients?: WorkerClients }).clients
  if (clients?.matchAll) {
    void clients.matchAll({ type: 'window', includeUncontrolled: true })
      .then((pages) => pages.forEach((page) => page.postMessage(message))).catch(() => undefined)
  }
}

export function onSheetChanged(listener: Listener): () => void {
  getChannel()
  listeners.add(listener)
  return () => listeners.delete(listener)
}
