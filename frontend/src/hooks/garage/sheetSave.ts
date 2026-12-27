/** Résultat de « Garder pour plus tard » (story 5.6) : tout est enregistré ; une saisie est refusée (l'erreur est sur la
 * fiche) ; ou l'envoi a échoué (réseau, serveur) et l'on peut réessayer. */
export type SaveResult = 'saved' | 'invalid' | 'failed'

/** Avant chaque envoi de « Garder » : hors ligne, React Query mettrait la requête en pause et l'écran attendrait sans fin. */
export function requireOnline() {
  if (!navigator.onLine) throw Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' })
}

type SheetQuery<T> = { data?: { data: T }; isFetchedAfterMount?: boolean; fetchStatus?: string }

/** Fiche lue depuis l'ouverture de l'écran. Celle du cache peut dater d'avant le dernier « Garder », et les saisies n'en sont
 * recopiées qu'une fois : on attend la relecture en cours (hors ligne, elle est en pause : le cache sert). */
export function freshSheet<T>(query: SheetQuery<T>): T | undefined {
  return query.fetchStatus === 'fetching' && query.isFetchedAfterMount === false ? undefined : query.data?.data
}
