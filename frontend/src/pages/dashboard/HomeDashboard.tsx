import { useHomeDashboard } from '../../dashboards'
import { RightsUnavailable } from '../../components/network/RightsUnavailable'

/** Accueil `/` : le tableau de bord de l'utilisateur (story 5.2). Rien tant que les droits chargent : pas de clignotement. */
export default function HomeDashboard() {
  const dashboard = useHomeDashboard()
  if (!dashboard) return null
  if ('failure' in dashboard) return <RightsUnavailable failure={dashboard.failure} />
  const Component = dashboard.component
  return <Component />
}
