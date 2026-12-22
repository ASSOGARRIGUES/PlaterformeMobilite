import { useState } from 'react'
import { useGetIdentity } from '@refinedev/core'
import useAccessControl from '../useAccessControl'
import { useUserActions } from '../../context/UserActionsProvider'
import { WhoAmI } from '../../types/auth'
import {
  availableVehicleColumns, defaultVehicleColumns, defaultVehicleSort, PLATE_COLUMNS, VehicleColumnKey,
  visibleVehicleColumns,
} from '../../vehicleColumns'

export const vehicleColumnsKey = (userId: number) => `vehicles.columns.${userId}`

function readChoice(key: string | null): VehicleColumnKey[] | null {
  if (!key) return null
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null')
    return Array.isArray(value) ? value : null
  } catch {
    return null
  }
}

/** Colonnes de la page Véhicules (story 5.3) : choix gardé dans le navigateur pour chaque utilisateur (poste partagé à
 * l'atelier), défaut selon le groupe. `ready` reste faux tant que les droits, l'identité et les Actions chargent. */
export function useVehicleColumns() {
  const { isAuthorized, isLoading } = useAccessControl()
  const { data: identity } = useGetIdentity<WhoAmI>()
  const { actions, isFetching } = useUserActions()
  const key = identity?.id != null ? vehicleColumnsKey(identity.id) : null
  const ready = !isLoading && key !== null && !(isFetching && actions.length === 0)

  // Choix lu pendant le rendu où la clé apparaît : jamais un rendu avec les colonnes par défaut avant le choix gardé
  const [stored, setStored] = useState<{ key: string | null; chosen: VehicleColumnKey[] | null }>(() => ({ key, chosen: readChoice(key) }))
  if (stored.key !== key) setStored({ key, chosen: readChoice(key) })
  const chosen = stored.key === key ? stored.chosen : readChoice(key)

  // Calculs légers, refaits à chaque rendu (isAuthorized change à chaque rendu)
  const available = ready ? availableVehicleColumns(isAuthorized) : []
  const defaults = ready ? defaultVehicleColumns(isAuthorized, actions.length) : []
  const visible = visibleVehicleColumns(chosen, available, defaults)

  const save = (keys: VehicleColumnKey[] | null) => {
    setStored({ key, chosen: keys })
    if (!key) return
    try {
      if (keys === null) localStorage.removeItem(key)
      else localStorage.setItem(key, JSON.stringify(keys))
    } catch {
      // Stockage plein ou bloqué : le choix vaut pour cette visite seulement
    }
  }

  /** Affiche ou masque une colonne ; la dernière colonne de plaque ne se masque pas. */
  const toggle = (column: VehicleColumnKey) => {
    if (visible.includes(column)) {
      const remaining = visible.filter((k) => k !== column)
      if (!remaining.some((k) => PLATE_COLUMNS.includes(k))) return
      save(remaining)
    } else {
      save([...visible, column])
    }
  }

  return {
    ready, available, visible, toggle,
    reset: () => save(null),
    isDefault: chosen === null,
    defaultSort: ready ? defaultVehicleSort(isAuthorized) : null,
  }
}
