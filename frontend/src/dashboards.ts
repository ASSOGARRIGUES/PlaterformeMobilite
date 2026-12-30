import { ComponentType } from 'react'
import useAccessControl, { RightsFailure } from './hooks/useAccessControl'
import { PermissionType } from './types/PermissionType'
import GarageHome from './pages/garage/GarageHome'
import Dashboard from './pages/dashboard/Dashboard'

/** Tableaux de bord proposés à l'accueil `/` (story 5.2). La future page Paramètres laissera chacun choisir le sien. */
export type HomeDashboard = { key: 'garage' | 'contracts'; label: string; permKey: PermissionType; component: ComponentType }

// Ouvert à tous : le repli quand un autre tableau n'est pas permis
const CONTRACTS: HomeDashboard = { key: 'contracts', label: 'Contrats', permKey: true, component: Dashboard }

export const DASHBOARDS: HomeDashboard[] = [
  { key: 'garage', label: 'Garage', permKey: 'garage.view_dashboard', component: GarageHome },
  CONTRACTS,
]

/** Défaut selon le groupe : le garagiste (seul à avoir garage.manage_intervention, les référents ont aussi
 * garage.view_dashboard) arrive sur le garage, les autres sur les contrats. */
export function defaultDashboardKey(isAuthorized: (perm: PermissionType) => boolean | undefined): HomeDashboard['key'] {
  return isAuthorized('garage.manage_intervention') ? 'garage' : 'contracts'
}

/** Tableau d'accueil à afficher, null tant que les droits chargent, `{ failure }` s'ils sont introuvables (story 6.2).
 * Demain : la préférence enregistrée si elle est encore permise, sinon ce défaut. */
export function useHomeDashboard(): HomeDashboard | { failure: RightsFailure } | null {
  const { isAuthorized, isLoading, rightsFailure } = useAccessControl()
  if (rightsFailure) return { failure: rightsFailure }
  if (isLoading) return null
  const key = defaultDashboardKey(isAuthorized)
  return DASHBOARDS.find((dashboard) => dashboard.key === key && isAuthorized(dashboard.permKey)) ?? CONTRACTS
}
