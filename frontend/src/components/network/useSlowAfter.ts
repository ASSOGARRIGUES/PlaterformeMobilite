import { useCallback, useEffect, useState } from 'react'
import { SLOW_AFTER_MS } from './NetworkGate'

/**
 * Vrai quand `waiting` dure depuis 8 s sans interruption (N1-C, AC 4), pour une attente que `NetworkGate` ne voit pas :
 * droits (requête du cadre), fiche ouverte sur une copie en cache. `restart` remet le compteur à zéro (« Réessayer »).
 */
export function useSlowAfter(waiting: boolean, delay = SLOW_AFTER_MS): [boolean, () => void] {
  const [slow, setSlow] = useState(false)
  const [round, setRound] = useState(0)
  useEffect(() => {
    setSlow(false)
    if (!waiting) return
    const timer = setTimeout(() => setSlow(true), delay)
    return () => clearTimeout(timer)
  }, [waiting, round, delay])
  const restart = useCallback(() => setRound((value) => value + 1), [])
  return [waiting && slow, restart]
}
