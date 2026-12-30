/**
 * Notification locale quand un envoi demande une action (story 6.1, AC 16), affichée par le service worker. Une par
 * problème (`failure.notified`), jamais si une page est à l'écran (elle le montre déjà), sans plaque (écran verrouillé).
 * Aussi quand la session est refusée avec un contrôle terminé : sinon rien ne dirait au garagiste qu'il n'est pas parti.
 */
import { OfflineStore } from './store'
import { SESSION_META, SessionMeta, asUserId } from './sync'

export const ATTENTION_MESSAGE = 'Un contrôle a besoin de votre attention pour être envoyé'
export const SESSION_NOTIFIED_META = 'sessionNotified'

export type NotifyDeps = {
  store: OfflineStore
  /** Autorisation accordée et aucune page visible. */
  canNotify: () => Promise<boolean>
  show: (tag: string, sheetId: number) => Promise<void>
}

export async function notifyProblems({ store, canNotify, show }: NotifyDeps, sessionEnded: boolean): Promise<number> {
  if (!(await canNotify())) return 0
  const userId = asUserId((await store.getMeta<SessionMeta>(SESSION_META))?.userId)
  if (userId === null) return 0
  let shown = 0
  const sheets = await store.listSheets(userId)
  for (const sheet of sheets) {
    if (!sheet.failure || sheet.failure.notified) continue
    await show(`garage-offline-${sheet.id}`, sheet.id)
    shown += 1
    await store.updateSheet(userId, sheet.id, (current) =>
      current?.failure ? { ...current, failure: { ...current.failure, notified: true } } : undefined)
  }
  const finished = sheets.find((sheet) => sheet.finishedAt && !sheet.failure)
  if (sessionEnded && finished && !(await store.getMeta<boolean>(SESSION_NOTIFIED_META))) {
    await show('garage-offline-session', finished.id)
    shown += 1
    await store.setMeta(SESSION_NOTIFIED_META, true)
  }
  return shown
}
