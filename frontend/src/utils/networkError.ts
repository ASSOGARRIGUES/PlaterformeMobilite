/**
 * Erreurs sans réponse du serveur (story 6.2). Un envoi refusé avant de partir (`not_sent`) n'a rien enregistré ; un envoi
 * parti sans réponse (`unknown`) a peut-être été traité : on ne dit jamais « rien n'a été enregistré » dans ce cas.
 */
export type NetworkFailure = 'not_sent' | 'unknown'

export const NOT_SENT_TITLE = 'Pas de réseau'
export const NOT_SENT_MESSAGE = "Pas de réseau. Rien n'a été enregistré."
export const UNKNOWN_TITLE = 'Réponse non reçue'
export const UNKNOWN_MESSAGE = "Réponse non reçue. L'enregistrement est peut-être passé. Vérifiez avant de recommencer."
/** Lecture sans réponse (coupure, délai de 20 s dépassé). */
export const READ_FAILED_MESSAGE = 'Pas de réseau, ou le serveur ne répond pas.'

/** Délai des lectures : au-delà, un serveur muet ne fait plus attendre. */
export const READ_TIMEOUT_MS = 20_000
/** Envois (axios.ts) : coupés après 60 s sans aucun octet envoyé ni reçu, et au plus tard après 5 min. */
export const SEND_IDLE_MS = 60_000
export const SEND_MAX_MS = 300_000

type HttpLikeError = { response?: { status?: number }; statusCode?: number | string; code?: string; message?: string; network?: NetworkFailure }

/** Statut HTTP numérique de l'erreur, `undefined` sans réponse du serveur. */
export function errorStatus(error: unknown): number | undefined {
  const err = error as HttpLikeError
  const status = err?.response?.status ?? err?.statusCode
  return typeof status === 'number' ? status : undefined
}

/** Pas de réponse HTTP du serveur (axios : `code` ERR_NETWORK, ECONNABORTED… ; le data provider le copie dans `statusCode`). */
export function isNetworkError(error: unknown): boolean {
  const err = error as HttpLikeError
  if (!err || errorStatus(error) !== undefined) return false
  if (err.network) return true
  const code = typeof err.statusCode === 'string' ? err.statusCode : err.code
  // Une requête annulée (changement de page, « Réessayer ») n'est pas une panne de réseau
  if (code === 'ERR_CANCELED') return false
  return (typeof code === 'string' && /^(ERR_|ECONN|ETIMEDOUT)/.test(code)) || err.message === 'Network Error'
}

/** Envoi pas parti ou réponse perdue ; `undefined` pour une lecture ou une erreur avec réponse. */
export function networkFailure(error: unknown): NetworkFailure | undefined {
  return isNetworkError(error) ? (error as HttpLikeError).network : undefined
}

/** Titre et texte à montrer pour un envoi en échec réseau. */
export function networkFailureText(failure: NetworkFailure): { title: string; message: string } {
  return failure === 'not_sent'
    ? { title: NOT_SENT_TITLE, message: "Rien n'a été enregistré. Réessayez quand il revient." }
    : { title: UNKNOWN_TITLE, message: "L'enregistrement est peut-être passé. Vérifiez avant de recommencer." }
}

/**
 * Notification d'erreur de Refine (`description` = message de l'erreur) : titre et texte en français quand l'erreur est
 * réseau, au lieu de « Error (status code: ERR_NETWORK) ». `undefined` pour une autre erreur.
 */
export function networkNotification(description?: string): { title: string; message: string } | undefined {
  if (description === NOT_SENT_MESSAGE) return networkFailureText('not_sent')
  if (description === UNKNOWN_MESSAGE) return networkFailureText('unknown')
  if (description === READ_FAILED_MESSAGE) return { title: 'Serveur injoignable', message: READ_FAILED_MESSAGE }
  return undefined
}

/** Pour un bouton seul qui affiche sa propre notification : titre et texte réseau de l'erreur, `undefined` sinon. */
export function networkErrorNotification(error: unknown): { title: string; message: string } | undefined {
  const failure = networkFailure(error)
  if (failure) return networkFailureText(failure)
  return isNetworkError(error) ? { title: 'Serveur injoignable', message: READ_FAILED_MESSAGE } : undefined
}
