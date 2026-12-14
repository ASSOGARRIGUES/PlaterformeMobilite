import { useCallback, useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

/**
 * Flèches de retour sans boucle (revue epic 4). Une flèche qui faisait une nouvelle navigation vers la page parente
 * empilait l'historique : le retour de cette page parente ramenait alors sur la page qu'on venait de quitter.
 * Ici, si la page parente est dans l'historique de l'onglet, on y revient en arrière ; sinon elle remplace la page
 * actuelle. L'historique est suivi par position (`history.state.idx`, posé par react-router).
 * Le retour arrière ramène la page telle qu'on l'a quittée : la fiche véhicule garde son onglet dans l'adresse (?tab=).
 */
const visited = new Map<number, string>()

const currentIdx = (): number | undefined => {
  const idx = (window.history.state as { idx?: unknown } | null)?.idx
  return typeof idx === 'number' ? idx : undefined
}

/** À monter une fois sous le routeur : retient le chemin de chaque position de l'historique. */
export function HistoryTracker() {
  const location = useLocation()
  useEffect(() => {
    const idx = currentIdx()
    if (idx !== undefined) visited.set(idx, location.pathname)
  }, [location])
  return null
}

/** Retour vers `to` (ex. `/vehicle/42?tab=technical-controls`) : en arrière s'il est dans l'historique, sinon remplacé. */
export function useReturnTo() {
  const navigate = useNavigate()
  return useCallback((to: string) => {
    const pathname = to.split('?')[0]
    const idx = currentIdx()
    if (idx !== undefined) {
      for (let previous = idx - 1; previous >= 0 && visited.has(previous); previous--) {
        if (visited.get(previous) === pathname) {
          navigate(previous - idx)
          return
        }
      }
    }
    navigate(to, { replace: true })
  }, [navigate])
}

/** Retour à la page précédente, ou vers `fallback` si l'onglet s'est ouvert directement sur cette page. */
export function useGoBack(fallback: string) {
  const navigate = useNavigate()
  return useCallback(() => {
    if (currentIdx()) navigate(-1)
    else navigate(fallback, { replace: true })
  }, [navigate, fallback])
}
