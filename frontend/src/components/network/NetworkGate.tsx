import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { Query, QueryKey, useQueryClient } from '@tanstack/react-query'
import { useLocation } from 'react-router-dom'
import { API_URL } from '../../constants'
import { errorStatus, isNetworkError } from '../../utils/networkError'
import { NeedsNetwork } from './NeedsNetwork'

/** Attente avant d'afficher l'écran, pour éviter un clignotement. */
export const GATE_DELAY_MS = 300
/** Sans première donnée au bout de ce délai : « Le chargement est long » (N1-C). */
export const SLOW_AFTER_MS = 8000
/** Toutes les requêtes réglées depuis ce délai : la page est affichée, l'écran ne peut plus la remplacer. */
export const SETTLED_AFTER_MS = 500

const FRAME_URLS = ['/whoami/', '/identity/', '/user-actions/', '/garage/config/'].map((path) => `${API_URL}${path}`)
const FRAME_RESOURCES = ['notification', 'appcom/broadcast']

/**
 * Requêtes du cadre, autour de la page : session, droits, identité, Actions, notifications, annonces, réglages du garage.
 * **Liste fermée.** Elles ne disent rien de la page : sans elles, une page sans réseau ne serait jamais masquée.
 */
export function isFrameQuery(queryKey: QueryKey): boolean {
  const [scope, , resource, params] = queryKey as [unknown, unknown, unknown, { url?: string } | undefined]
  if (scope === 'auth' || scope === 'access') return true
  if (scope !== 'data') return false
  if (resource === 'custom') return FRAME_URLS.includes(params?.url ?? '')
  return FRAME_RESOURCES.includes(resource as string)
}

const RIGHTS_URL = `${API_URL}/whoami/`
const isRightsQuery = (queryKey: QueryKey) =>
  queryKey[0] === 'data' && queryKey[2] === 'custom' && (queryKey[3] as { url?: string } | undefined)?.url === RIGHTS_URL

type QueryState = Pick<Query['state'], 'data' | 'status' | 'fetchStatus' | 'error'>

/** Réglée : a des données, ou a fini en refus (403, 404, autre 4xx), qui n'en aura jamais. */
export function isSettledQuery(state: QueryState): boolean {
  if (state.data !== undefined) return true
  const status = errorStatus(state.error)
  return state.status === 'error' && status !== undefined && status >= 400 && status < 500
}

/**
 * Ce que montre une page dont aucune requête n'a de données : `offline` (N1-A), `slow` (N1-C) ou la page. Dès qu'une
 * requête a des données, la page s'affiche : la partie manquante montre son propre message (une page en cache ne doit pas
 * être cachée à cause d'un panneau secondaire, ni une page en ligne à cause d'un 5xx isolé).
 */
export function pageNetworkState(queries: QueryState[], fetchingForMs: number, online: boolean): 'page' | 'offline' | 'slow' {
  if (queries.some((state) => state.data !== undefined)) return 'page'
  if (queries.some((state) => state.fetchStatus === 'paused')) return 'offline'
  if (queries.some((state) => state.status === 'error' && isNetworkError(state.error))) return online ? 'slow' : 'offline'
  if (queries.some((state) => state.status === 'error' && (errorStatus(state.error) ?? 0) >= 500)) return 'slow'
  if (fetchingForMs >= SLOW_AFTER_MS && queries.some((state) => state.fetchStatus === 'fetching')) return 'slow'
  return 'page'
}

const WorksOfflineContext = createContext<(worksOffline: boolean) => void>(() => undefined)

/** Une page qui sait vivre sans réseau le déclare : l'écran « a besoin du réseau » ne la remplace jamais. */
export function useWorksOffline(enabled = true) {
  const declare = useContext(WorksOfflineContext)
  useEffect(() => {
    if (!enabled) return
    declare(true)
    return () => declare(false)
  }, [enabled, declare])
}

/**
 * Écran « Cette page a besoin du réseau » (story 6.2), autour de la page dans le layout. Il observe les requêtes actives
 * de la page et la remplace seulement tant qu'aucune n'a de données. Une fois la page affichée (tout réglé depuis 500 ms,
 * ou une première frappe), il ne fait plus rien jusqu'au changement de page : une saisie n'est jamais masquée.
 *
 * La page reste montée, masquée : démontée, ses requêtes ne seraient plus actives et ne repartiraient pas au retour du
 * réseau ; le titre de la barre, posé par la page, reste aussi.
 */
export function NetworkGate({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  const client = useQueryClient()
  const [shown, setShown] = useState<'page' | 'offline' | 'slow'>('page')
  const worksOffline = useRef(false)
  const done = useRef(false)
  // Depuis quand une requête sans données charge, sans interruption (une pause hors ligne remet le compteur à zéro)
  const fetchingSince = useRef<number | null>(null)
  const declare = useCallback((value: boolean) => {
    worksOffline.current = value
    if (value) setShown('page')
  }, [])

  useEffect(() => {
    done.current = false
    fetchingSince.current = null
    setShown('page')
    let settledSince: number | null = null
    let blockedSince: number | null = null
    const tick = () => {
      if (done.current) return
      const now = Date.now()
      const active = client.getQueryCache().findAll({ type: 'active' })
      const states = active.filter((query) => !isFrameQuery(query.queryKey)).map((query) => query.state)
      // Droits pas encore lus (en lecture, ou en échec : RequirePermission montre son message) : la page n'a pas encore
      // lancé ses requêtes. Pas « réglée », sinon elle serait déclarée affichée avant d'avoir rien lu, et l'écran ne
      // pourrait plus la remplacer (AC 4), même après un « Réessayer » réussi
      const rightsPending = active.some((query) => isRightsQuery(query.queryKey) && query.state.data === undefined)
      if (!rightsPending && states.every(isSettledQuery)) {
        settledSince ??= now
        if (now - settledSince >= SETTLED_AFTER_MS) {
          done.current = true
          setShown('page')
          return
        }
      } else settledSince = null
      const fetching = states.some((state) => state.fetchStatus === 'fetching' && state.data === undefined)
      fetchingSince.current = fetching ? fetchingSince.current ?? now : null
      const elapsed = fetchingSince.current === null ? 0 : now - fetchingSince.current
      const next = worksOffline.current ? 'page' : pageNetworkState(states, elapsed, navigator.onLine)
      if (next === 'page') {
        blockedSince = null
        setShown('page')
      } else {
        blockedSince ??= now
        if (now - blockedSince >= GATE_DELAY_MS) setShown(next)
      }
    }
    const timer = setInterval(tick, 100)
    tick()
    return () => clearInterval(timer)
  }, [pathname, client])

  const retry = () => {
    fetchingSince.current = null
    setShown('page')
    void client.cancelQueries({ type: 'active' }).then(() => client.refetchQueries({ type: 'active' }))
  }

  const typed = () => {
    if (shown === 'page') done.current = true
  }

  return (
    <WorksOfflineContext.Provider value={declare}>
      {shown !== 'page' && <NeedsNetwork slow={shown === 'slow'} onRetry={retry} />}
      <div style={{ display: shown !== 'page' ? 'none' : 'contents' }} onInputCapture={typed}>{children}</div>
    </WorksOfflineContext.Provider>
  )
}
