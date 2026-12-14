import { NavigateToResource } from '@refinedev/react-router-v6'
import { Navigate, useSearchParams } from 'react-router-dom'

/** Une fois connecté : la page demandée avant la connexion (`/login?to=…`, ex. lien d'un e-mail), sinon l'accueil.
 * Seulement un chemin de l'application : jamais un autre site. */
export function RedirectAfterLogin() {
  const [params] = useSearchParams()
  const to = params.get('to')
  // Ni « // », ni « /\ », ni tabulation ou saut de ligne (retirés par le navigateur : « /<tab>/site » devient « //site »)
  return to && /^\/(?![/\\])[^\t\n\r]*$/.test(to) ? <Navigate to={to} replace /> : <NavigateToResource />
}
