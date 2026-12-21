import { AlertTrigger, DashboardVehicle } from '../../../types/garage'

/** Une chose à faire du PC de l'atelier : un déclencheur ou un « à prévoir » d'un véhicule de `garage/dashboard/`. */
export type TaskRow = { vehicle: DashboardVehicle; item: AlertTrigger; blocking: boolean; isToPlan: boolean }

export type TaskFilter = 'all' | 'ct' | 'usure' | 'entretien' | 'fiche' | 'to_plan'

export const TASK_FILTERS: { value: TaskFilter; label: string }[] = [
  { value: 'all', label: 'Tout' },
  { value: 'ct', label: 'Contrôle technique' },
  { value: 'usure', label: 'Usure' },
  { value: 'entretien', label: 'Entretien' },
  { value: 'fiche', label: 'Fiches ouvertes' },
  { value: 'to_plan', label: 'À prévoir (à l\'atelier)' },
]

/** Type d'affichage de chaque code de déclencheur (présentation, pas une règle métier). Un code absent : « Tout » seulement. */
const CODE_FILTER: Record<string, Exclude<TaskFilter, 'all' | 'to_plan'>> = {
  ct_immobilized: 'ct',
  ct_counter_visit_pending: 'ct',
  ct_expiring_soon: 'ct',
  wear_critical: 'usure',
  wear_alert: 'usure',
  critical_task_overdue: 'entretien',
  task_overdue: 'entretien',
  km_since_last_intervention: 'entretien',
  open_sheet: 'fiche',
  open_sheet_stale: 'fiche',
}

/** Lignes dans l'ordre de l'API : déclencheurs du véhicule, puis ses « à prévoir ». */
export function flattenDashboard(vehicles: DashboardVehicle[]): TaskRow[] {
  return vehicles.flatMap((vehicle) => [
    ...vehicle.triggers.map((item) => ({ vehicle, item, blocking: vehicle.level === 'blocking', isToPlan: false })),
    ...vehicle.to_plan.map((item) => ({ vehicle, item, blocking: false, isToPlan: true })),
  ])
}

const gravity = (row: TaskRow) => (row.blocking ? 0 : row.isToPlan ? 2 : 1)

/** Ce qui empêche la MàD, puis le reste, puis les « à prévoir » ; dans chaque groupe le plus en retard d'abord (sans
 * échéance à la fin), puis par immatriculation. Tri stable : l'ordre de l'API départage le reste. */
export function sortRows(rows: TaskRow[]): TaskRow[] {
  return [...rows].sort((a, b) => {
    const byGravity = gravity(a) - gravity(b)
    if (byGravity !== 0) return byGravity
    const dueA = a.item.due_in_days ?? Infinity
    const dueB = b.item.due_in_days ?? Infinity
    if (dueA !== dueB) return dueA < dueB ? -1 : 1
    return a.vehicle.imat.localeCompare(b.vehicle.imat)
  })
}

export function rowFilter(row: TaskRow): TaskFilter | null {
  return row.isToPlan ? 'to_plan' : CODE_FILTER[row.item.code] ?? null
}

export function filterRows(rows: TaskRow[], filter: TaskFilter, hideMad: boolean): TaskRow[] {
  return rows.filter((row) => (!hideMad || row.vehicle.status !== 'rented') && (filter === 'all' || rowFilter(row) === filter))
}

export function countByFilter(rows: TaskRow[]): Record<TaskFilter, number> {
  const counts: Record<TaskFilter, number> = { all: rows.length, ct: 0, usure: 0, entretien: 0, fiche: 0, to_plan: 0 }
  for (const row of rows) {
    const filter = rowFilter(row)
    if (filter) counts[filter] += 1
  }
  return counts
}

/** Les travaux d'un véhicule : une ligne du tableau de l'atelier. */
export type VehicleGroup = { vehicle: DashboardVehicle; tasks: TaskRow[] }

/** En MàD alors qu'un blocage est actif : ce que le tableau montre en rouge et en premier. */
export const isBlockedAway = (vehicle: DashboardVehicle) => vehicle.status === 'rented' && vehicle.level === 'blocking'

/** Lignes regroupées par véhicule. Les véhicules en MàD malgré un blocage d'abord, puis chaque véhicule prend le rang
 * de son travail le plus grave et le plus en retard. */
export function groupByVehicle(rows: TaskRow[]): VehicleGroup[] {
  const groups = new Map<number, VehicleGroup>()
  for (const row of sortRows(rows)) {
    const group = groups.get(row.vehicle.id)
    if (group) group.tasks.push(row)
    else groups.set(row.vehicle.id, { vehicle: row.vehicle, tasks: [row] })
  }
  return [...groups.values()].sort((a, b) => Number(isBlockedAway(b.vehicle)) - Number(isBlockedAway(a.vehicle)))
}

/** Fiche du véhicule, sur l'onglet de son premier travail affiché. */
export function vehicleUrl({ vehicle, tasks }: VehicleGroup): string {
  return `/vehicle/${vehicle.id}?tab=${rowFilter(tasks[0]) === 'ct' ? 'technical-controls' : 'maintenance'}`
}
