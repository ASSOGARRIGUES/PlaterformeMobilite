import { useCallback, useEffect, useState } from 'react'
import { useGetIdentity } from '@refinedev/core'
import { WhoAmI } from '../../types/auth'

/** Véhicule ouvert sur cet appareil (story 5.2). Rien d'autre : ni bénéficiaire, ni contrat. */
export type RecentVehicle = { id: number; imat: string; label: string; openedAt: string }

export const RECENT_VEHICLES_MAX = 5
export const recentVehiclesKey = (userId: number) => `garage.recentVehicles.${userId}`

const isRecentVehicle = (value: unknown): value is RecentVehicle => {
  const v = value as RecentVehicle
  return !!v && typeof v.id === 'number' && typeof v.imat === 'string' && typeof v.label === 'string' && typeof v.openedAt === 'string'
}

/** Liste gardée ; JSON illisible ou absent : liste vide. */
export function readRecentVehicles(key: string): RecentVehicle[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter(isRecentVehicle).slice(0, RECENT_VEHICLES_MAX) : []
  } catch {
    return []
  }
}

/** Le véhicule en tête, sans doublon, 5 au plus. */
export function pushRecentVehicle(list: RecentVehicle[], vehicle: RecentVehicle): RecentVehicle[] {
  return [vehicle, ...list.filter((other) => other.id !== vehicle.id)].slice(0, RECENT_VEHICLES_MAX)
}

/** Derniers véhicules ouverts sur cet appareil, par utilisateur (appareil partagé à l'atelier). */
export function useRecentVehicles() {
  const { data: identity } = useGetIdentity<WhoAmI>()
  const key = identity?.id != null ? recentVehiclesKey(identity.id) : null
  const [vehicles, setVehicles] = useState<RecentVehicle[]>([])

  useEffect(() => {
    setVehicles(key ? readRecentVehicles(key) : [])
  }, [key])

  const save = useCallback((update: (list: RecentVehicle[]) => RecentVehicle[]) => {
    if (!key) return
    // Relu à chaque écriture : un autre onglet a pu ouvrir un véhicule entre-temps
    const next = update(readRecentVehicles(key))
    try {
      localStorage.setItem(key, JSON.stringify(next))
    } catch {
      // Stockage plein ou bloqué : la liste vaut pour cet écran seulement, la fiche véhicule ne doit pas tomber
    }
    setVehicles(next)
  }, [key])

  const addRecentVehicle = useCallback((vehicle: Omit<RecentVehicle, 'openedAt'>) => {
    save((list) => pushRecentVehicle(list, { ...vehicle, openedAt: new Date().toISOString() }))
  }, [save])

  /** Retire les véhicules qui ne s'ouvrent plus (archivés, hors portée). */
  const removeRecentVehicles = useCallback((ids: number[]) => {
    if (ids.length) save((list) => list.filter((vehicle) => !ids.includes(vehicle.id)))
  }, [save])

  return { vehicles, ready: key != null, addRecentVehicle, removeRecentVehicles }
}
