import { useHomeDashboard } from '../../dashboards'

/** Accueil `/` : le tableau de bord de l'utilisateur (story 5.2). Rien tant que les droits chargent : pas de clignotement. */
export default function HomeDashboard() {
  const dashboard = useHomeDashboard()
  if (!dashboard) return null
  const Component = dashboard.component
  return <Component />
}
