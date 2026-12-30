/** Prévenir les écrans qu'une fiche gardée sur l'appareil a changé (envoi, autre onglet, service worker). */
type Listener = (change: { userId: number; id: number }) => void

const listeners = new Set<Listener>()
const CHANNEL = 'garage-offline'
let channel: BroadcastChannel | null | undefined

function getChannel(): BroadcastChannel | null {
  if (channel === undefined) {
    channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL)
    channel?.addEventListener('message', (event: MessageEvent) => {
      if (event.data?.type === 'sheet') listeners.forEach((listener) => listener(event.data))
    })
  }
  return channel
}

export function emitSheetChanged(userId: number, id: number) {
  listeners.forEach((listener) => listener({ userId, id }))
  getChannel()?.postMessage({ type: 'sheet', userId, id })
}

export function onSheetChanged(listener: Listener): () => void {
  getChannel()
  listeners.add(listener)
  return () => listeners.delete(listener)
}
