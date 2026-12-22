import { useEffect, useRef, useState } from 'react'
import { useCreate, useDelete, useGo, useList } from '@refinedev/core'
import { notifications } from '@mantine/notifications'
import { SHEET_KINDS, SheetKind } from '../../components/garage/start/sheetKinds'
import { showStartedNotification } from '../../components/garage/start/startedNotification'

export type StartError = { message: string; canRetry: boolean }
type Target = { vehicleId: number; imat?: string }

/**
 * Création d'une fiche de contrôle ou d'intervention (story 9.1), commune aux deux types et aux deux entrées
 * (`?vehicle=` et le +). 400 = une fiche du même type est déjà ouverte sur ce véhicule → on l'ouvre ; 403 et autre
 * erreur → message (avec « Réessayer » hors 403). `imat` donné = création depuis le + : message « commencé · Annuler ».
 */
export function useStartSheet(kind: SheetKind) {
  const { resource, route, of } = SHEET_KINDS[kind]
  const go = useGo()
  const { mutateAsync: create } = useCreate()
  const { mutateAsync: remove } = useDelete()
  const creatingRef = useRef(false)
  const lastRef = useRef<Target | null>(null)
  const [isCreating, setIsCreating] = useState(false)
  const [conflictVehicle, setConflictVehicle] = useState<number | null>(null)
  const [error, setError] = useState<StartError | null>(null)
  const genericError = { message: `Impossible de créer la fiche ${of}. Réessayez.`, canRetry: true }

  // On quitte la fiche avant de la supprimer (sinon elle se recharge et répond 404) ; échec : on y revient, elle reste ouverte
  const undo = async (id: number) => {
    go({ to: `${route}/create`, type: 'replace' })
    try {
      await remove({ resource, id, successNotification: false, errorNotification: false })
    } catch {
      notifications.show({ color: 'red', message: "Impossible d'annuler la fiche." })
      go({ to: `${route}/${id}`, type: 'replace' })
    }
  }

  const start = async (target: Target) => {
    if (creatingRef.current) return
    creatingRef.current = true
    lastRef.current = target
    setError(null)
    setIsCreating(true)
    try {
      const response = await create({
        resource,
        values: { vehicle: target.vehicleId },
        successNotification: false,
        errorNotification: false,
      })
      const id = Number(response.data.id)
      // Remplace la création dans l'historique : y revenir (flèche, retour Android) recréerait une fiche
      go({ to: `${route}/${id}`, type: 'replace' })
      if (target.imat) showStartedNotification({ kind, id, imat: target.imat, onUndo: () => void undo(id) })
    } catch (caught) {
      creatingRef.current = false
      setIsCreating(false)
      const statusCode = (caught as { statusCode?: number })?.statusCode
      if (statusCode === 400) setConflictVehicle(target.vehicleId)
      else if (statusCode === 403) setError({ message: `Vous n'avez pas la permission de créer une fiche ${of}.`, canRetry: false })
      else setError(genericError)
    }
  }

  // Une fiche du même type a été ouverte sur ce véhicule entre-temps : on l'ouvre
  // Même requête que la carte du véhicule : on attend la réponse fraîche, pas le « aucune fiche » gardé en cache
  const { data: conflictData, isFetched: conflictFetched, isFetching: conflictFetching, isError: conflictFailed } = useList({
    resource,
    filters: [
      { field: 'vehicle', operator: 'eq', value: conflictVehicle },
      { field: 'status', operator: 'eq', value: 'open' },
    ],
    pagination: { pageSize: 1 },
    queryOptions: { enabled: conflictVehicle != null },
  })
  useEffect(() => {
    if (conflictVehicle == null || !conflictFetched || conflictFetching) return
    const existing = conflictData?.data?.[0]
    if (existing) go({ to: `${route}/${existing.id}`, type: 'replace' })
    else {
      setConflictVehicle(null)
      // Recherche en échec : on peut réessayer. Sinon, le 400 a une autre cause (véhicule archivé ou hors de portée) :
      // réessayer rejouerait la même erreur
      setError(conflictFailed ? genericError : { message: `Impossible de créer la fiche ${of} sur ce véhicule.`, canRetry: false })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conflictVehicle, conflictData, conflictFetched, conflictFetching])

  const retry = () => {
    setError(null)
    setConflictVehicle(null)
    if (lastRef.current) void start(lastRef.current)
  }

  return { start, retry, error, isCreating: isCreating || conflictVehicle != null }
}
