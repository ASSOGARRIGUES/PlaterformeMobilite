import { useList } from '@refinedev/core'
import { useDebouncedValue } from '@mantine/hooks'
import { isExactPlate, normalizePlate } from '../../components/Vehicle/plate'
import { Vehicle } from '../../types/vehicle'

const MIN_CHARS = 2

/** Véhicules dont la plaque contient `value` (tirets et espaces ignorés), dès 2 caractères : saisie du + et scan (stories 9.1 et 9.3). */
export function usePlateSearch(value: string) {
  const [debounced] = useDebouncedValue(value, 200)
  const typed = normalizePlate(value)
  const searched = normalizePlate(debounced)
  const { data, isPreviousData, isFetched, isFetching, fetchStatus, refetch } = useList<Vehicle>({
    resource: 'vehicle',
    filters: [
      { field: 'plate', operator: 'eq', value: searched },
      { field: 'archived', operator: 'eq', value: 0 },
    ],
    pagination: { pageSize: 20 },
    sorters: [{ field: 'imat', order: 'asc' }],
    // Un seul nouvel essai (3 par défaut, soit 7 s d'écran figé) : l'échec est dit, avec « Réessayer »
    queryOptions: { enabled: searched.length >= MIN_CHARS, retry: 1 },
    errorNotification: false,
  })
  // Résultats de la saisie actuelle seulement (pas ceux de la frappe précédente). Un rechargement en arrière-plan (retour
  // dans l'application) garde les résultats affichés : la carte et sa confirmation ne disparaissent pas
  const settled = typed.length >= MIN_CHARS && searched === typed
  const current = settled && !isPreviousData ? data : undefined
  // Échec, nouvel essai compris (pas de « Aucun véhicule » pendant « Réessayer ») ; requête en pause = hors ligne
  const failed = settled && !current && (isFetched || fetchStatus === 'paused')
  const vehicles = current?.data ?? []
  return {
    typed,
    vehicles,
    exact: vehicles.filter((vehicle) => isExactPlate(value, vehicle.imat)),
    total: current?.total ?? 0,
    pending: typed.length >= MIN_CHARS && !current && !failed,
    none: !!current && vehicles.length === 0,
    failed,
    retry: () => void refetch(),
    isRetrying: failed && isFetching,
  }
}
