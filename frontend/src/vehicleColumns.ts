import { PermissionType } from './types/PermissionType'

/** Colonnes de la page Véhicules (story 5.3), dans l'ordre d'affichage. La future page Paramètres s'y branchera, comme
 * sur les tableaux d'accueil (dashboards.ts). Le rendu de chaque colonne est dans VehicleList. */
export type VehicleColumnKey =
  | 'fleet_id' | 'photo' | 'type-icon' | 'brand' | 'modele' | 'plate_model' | 'imat' | 'action' | 'status'
  | 'kilometer' | 'todo' | 'actions'

export type VehicleColumn = { key: VehicleColumnKey; label: string; permKey?: PermissionType }

export const VEHICLE_COLUMNS: VehicleColumn[] = [
  { key: 'fleet_id', label: 'ID' },
  { key: 'photo', label: 'Photo' },
  { key: 'type-icon', label: 'Type' },
  { key: 'brand', label: 'Marque' },
  { key: 'modele', label: 'Modèle' },
  { key: 'plate_model', label: 'Plaque et modèle' },
  { key: 'imat', label: 'Immatriculation' },
  { key: 'action', label: 'Action' },
  { key: 'status', label: 'Statut' },
  { key: 'kilometer', label: 'Kilométrage' },
  { key: 'todo', label: 'À faire', permKey: 'garage.view_vehicle' },
  { key: 'actions', label: 'Actions', permKey: 'api.change_vehicle' },
]

/** Colonnes de la plaque : l'une des deux reste toujours affichée. */
export const PLATE_COLUMNS: VehicleColumnKey[] = ['plate_model', 'imat']

type IsAuthorized = (perm: PermissionType) => boolean | undefined

/** Le garagiste (garage.manage_intervention, même critère que l'accueil de la 5.2) a les colonnes de l'atelier. */
export const isWorkshopUser = (isAuthorized: IsAuthorized) => !!isAuthorized('garage.manage_intervention')

/** Colonnes proposées selon les droits. */
export function availableVehicleColumns(isAuthorized: IsAuthorized): VehicleColumn[] {
  return VEHICLE_COLUMNS.filter((column) => !column.permKey || isAuthorized(column.permKey))
}

/** Défaut selon le groupe : les autres gardent les colonnes d'avant la 5.3 ; le garagiste ne voit la colonne Action
 * que s'il appartient à plus d'une Action. */
export function defaultVehicleColumns(isAuthorized: IsAuthorized, actionCount: number): VehicleColumnKey[] {
  const keys: VehicleColumnKey[] = isWorkshopUser(isAuthorized)
    ? ['plate_model', ...(actionCount > 1 ? ['action' as const] : []), 'status', 'kilometer', 'todo']
    : ['fleet_id', 'photo', 'type-icon', 'brand', 'modele', 'imat', 'status', 'actions']
  const available = new Set(availableVehicleColumns(isAuthorized).map((column) => column.key))
  return keys.filter((key) => available.has(key))
}

/** Colonnes affichées : le choix gardé (s'il y en a un), limité aux colonnes proposées, avec toujours une plaque. */
export function visibleVehicleColumns(
  chosen: VehicleColumnKey[] | null, available: VehicleColumn[], defaults: VehicleColumnKey[],
): VehicleColumnKey[] {
  const availableKeys = available.map((column) => column.key)
  const keys = (chosen ?? defaults).filter((key) => availableKeys.includes(key))
  if (!keys.some((key) => PLATE_COLUMNS.includes(key))) {
    const plate = defaults.find((key) => PLATE_COLUMNS.includes(key)) ?? 'imat'
    return availableKeys.filter((key) => key === plate || keys.includes(key))
  }
  return availableKeys.filter((key) => keys.includes(key))
}

/** Colonnes fusionnées dans « Plaque et modèle » sur téléphone (pas la place pour trois colonnes de texte). */
const PLATE_PARTS: VehicleColumnKey[] = ['brand', 'modele', 'imat']

/** Tableau du téléphone (référents) : ses colonnes, Marque, Modèle et IMMAT remplacées par « Plaque et modèle ». */
export function mobileTableColumns(keys: VehicleColumnKey[]): VehicleColumnKey[] {
  const merged = keys.map((key) => (PLATE_PARTS.includes(key) ? 'plate_model' : key))
  return merged.filter((key, index) => merged.indexOf(key) === index)
}

/** Tri par défaut : celui d'avant la 5.3 pour les référents (numéro de flotte), la plaque pour le garagiste. */
export const defaultVehicleSort = (isAuthorized: IsAuthorized): 'plate_model' | 'fleet_id' =>
  isWorkshopUser(isAuthorized) ? 'plate_model' : 'fleet_id'
