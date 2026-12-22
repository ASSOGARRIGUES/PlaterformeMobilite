import { useEffect, useRef, useState } from 'react'

/**
 * Bouton retour du téléphone dans une fiche en cours (story 9.1, revue de Simon du 22/12) : il recule d'une étape tant
 * qu'il en reste une, au lieu de quitter la fiche. Tant que `canGoBack` est vrai, une entrée d'historique à la même
 * adresse est posée devant la fiche ; le retour la retire, et l'on recule d'une étape. À la première étape, le retour
 * quitte la fiche comme avant.
 */
export function useStepBackButton(canGoBack: boolean, goBack: () => void) {
  const armed = useRef(false)
  // Change à chaque retour consommé : l'entrée est reposée si une étape précédente reste
  const [pops, setPops] = useState(0)
  const canGoBackRef = useRef(canGoBack)
  const goBackRef = useRef(goBack)
  canGoBackRef.current = canGoBack
  goBackRef.current = goBack

  useEffect(() => {
    if (canGoBack && !armed.current) {
      // Même état (index du routeur compris) : le routeur ne voit pas de changement de page
      window.history.pushState({ ...window.history.state, stepGuard: true }, '')
      armed.current = true
    }
  }, [canGoBack, pops])

  useEffect(() => {
    const onPop = () => {
      if (!armed.current) return
      armed.current = false
      setPops((count) => count + 1)
      // Revenu à la première étape par le bouton « Retour » du bas : l'entrée posée ne sert plus, on quitte la fiche
      if (canGoBackRef.current) goBackRef.current()
      else window.history.back()
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
}
