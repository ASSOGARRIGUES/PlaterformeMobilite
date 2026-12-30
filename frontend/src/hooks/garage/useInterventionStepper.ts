import { useEffect, useMemo, useRef, useState } from 'react'
import { useShow, useList, useOne, useCustomMutation, useUpdate, useGo, useInvalidate, useApiUrl } from '@refinedev/core'
import { showNotification } from '@mantine/notifications'
import { useQueryClient } from '@tanstack/react-query'
import {
  InterventionSheet, InterventionTask, LocalTask, MaintenanceConfirmation, MaintenanceSummary, PatchInterventionPayload, ValidateInterventionResponse,
} from '../../types/garage'
import { TaskCatalogItem } from '../../components/garage/taskCardUtils'
import {
  localTaskToCreatePayload,
  localTaskToUpdatePayload,
  localTaskFromApiTask,
  pendingSuggestions,
  errorStatus,
  extractFieldErrors,
  extractStepError,
} from './interventionStepperUtils'
import { saveFailure, SaveResult, useFreshSheet } from './sheetSave'
import { askMaintenanceConfirmation, closeMaintenanceConfirmation, isConfirmationRequest } from './useBlockingPanel'
import { isWaitingForNetwork } from '../../components/network/NeedsNetwork'
import { useSlowAfter } from '../../components/network/useSlowAfter'
import { useOnlineStatus } from './useOnlineStatus'
import { isNetworkError } from '../../utils/networkError'
import { unlessNetworkError } from '../../components/network/NetworkErrorAlert'

type Section = 'done' | 'planned'

/** `enabled: false` pendant la suppression de la fiche : la relire répondrait 404. */
export function useInterventionStepper(sheetId: number, { enabled = true } = {}) {
  const apiUrl = useApiUrl()
  const go = useGo()
  const invalidate = useInvalidate()

  const { queryResult } = useShow<InterventionSheet>({
    resource: 'garage/intervention', id: sheetId, queryOptions: { enabled }, errorNotification: false,
  })
  const sheet = useFreshSheet(queryResult, { fromServer: true })
  const vehicle = sheet?.vehicle

  // Catalogue de tâches du véhicule (pour reconstruction + périodicités)
  const { data: catalogData, isError: catalogError, refetch: refetchCatalog } = useList<TaskCatalogItem>({
    resource: 'garage/task-catalog',
    filters: vehicle ? [{ field: 'vehicle_types', operator: 'eq', value: vehicle.type }] : [],
    pagination: { mode: 'off' },
    queryOptions: { enabled: !!vehicle },
  })
  const catalogById = useMemo(() => {
    const map = new Map<number, TaskCatalogItem>()
    ;(catalogData?.data ?? []).forEach((item) => map.set(item.id, item))
    return map
  }, [catalogData])

  // Fiches validées précédentes du véhicule → carte "Historique" du panneau latéral
  const { data: validatedData } = useList<InterventionSheet>({
    resource: 'garage/intervention',
    filters: vehicle
      ? [
          { field: 'vehicle', operator: 'eq', value: vehicle.id },
          { field: 'status', operator: 'eq', value: 'validated' },
        ]
      : [],
    pagination: { pageSize: 100 },
    queryOptions: { enabled: !!vehicle },
  })
  const [doneTasks, setDoneTasks] = useState<LocalTask[]>([])
  const [plannedTasks, setPlannedTasks] = useState<LocalTask[]>([])
  const [syncedDoneTasks, setSyncedDoneTasks] = useState<LocalTask[]>([])
  const [syncedPlannedTasks, setSyncedPlannedTasks] = useState<LocalTask[]>([])
  const [activeStep, setActiveStep] = useState(0)
  const [stepError, setStepError] = useState<string | null>(null)
  const initializedRef = useRef(false)
  const [ready, setReady] = useState(false)

  // Fiches validées précédentes (hors fiche courante) — réutilisées pour
  // la carte "Historique" du panneau latéral desktop (story 2.8, pas de nouvel appel réseau)
  const previousSheets = useMemo(
    () => (validatedData?.data ?? []).filter((previous) => previous.id !== sheetId),
    [validatedData, sheetId],
  )
  const history = useMemo(
    () => [...previousSheets].sort((a, b) => (a.created_at > b.created_at ? -1 : 1)),
    [previousSheets],
  )

  // Suggestions : groupes « Dépassé » et « À prévoir » de la synthèse d'entretien (story 2.10). Absente
  // (403, erreur) → aucune suggestion, sans bloquer le stepper ; l'étape le dit (chargement / indisponible).
  const { data: maintenanceData, isLoading: maintenanceLoading, isError: maintenanceError } = useOne<MaintenanceSummary>({
    resource: 'garage/maintenance',
    id: vehicle?.id,
    queryOptions: { enabled: !!vehicle, retry: false },
  })
  const suggestionsState: 'loading' | 'error' | undefined = maintenanceLoading ? 'loading' : maintenanceError ? 'error' : undefined
  // Vue dérivée de la synthèse et des tâches faites, sans état propre ni identifiant local : les clés React viennent de catalog_task_id / task_id
  const suggestions = useMemo(() => pendingSuggestions(maintenanceData?.data, doneTasks), [maintenanceData, doneTasks])

  // Initialisation unique depuis sheet.tasks une fois la fiche ET le catalogue chargés (AC3)
  useEffect(() => {
    if (!sheet || catalogData === undefined || initializedRef.current) return
    const rebuilt = sheet.tasks.map((task) => localTaskFromApiTask(task, catalogById))
    const done = rebuilt.filter((task) => task.type === 'done')
    const planned = rebuilt.filter((task) => task.type === 'planned')
    setDoneTasks(done)
    setPlannedTasks(planned)
    setSyncedDoneTasks(done)
    setSyncedPlannedTasks(planned)
    setActiveStep(Math.max(0, (sheet.current_step ?? 1) - 1))
    initializedRef.current = true
    setReady(true)
  }, [sheet, catalogData, catalogById])

  const { mutateAsync: customMutate, isLoading: isMutating } = useCustomMutation<InterventionTask>()
  const { mutateAsync: customMutateValidate } = useCustomMutation<ValidateInterventionResponse | MaintenanceConfirmation>()
  const { mutateAsync: updateSheet, isLoading: isSavingStep } = useUpdate()

  /** Création immédiate d'une tâche (POST minimal) dès la sélection dans le TaskPicker. */
  const addTask = async (picked: LocalTask, section: Section) => {
    setStepError(null)
    try {
      const response = await customMutate({
        url: `${apiUrl}/garage/intervention/${sheetId}/tasks/`,
        method: 'post',
        values: localTaskToCreatePayload({ ...picked, type: section }),
        successNotification: false,
        // Story 6.2 : l'erreur réseau est déjà affichée dans la fiche (stepError), pas de notification en plus
        errorNotification: unlessNetworkError,
      })
      const rebuilt = { ...localTaskFromApiTask(response.data, catalogById), type: section, sourceSignalementId: picked.sourceSignalementId }
      const setter = section === 'done' ? setDoneTasks : setPlannedTasks
      const syncSetter = section === 'done' ? setSyncedDoneTasks : setSyncedPlannedTasks
      setter((prev) => [rebuilt, ...prev])
      syncSetter((prev) => [rebuilt, ...prev])
    } catch (error) {
      setStepError(extractStepError(error))
    }
  }

  /** Édition locale (non synchronisée jusqu'à la transition d'étape). Recalcule photoIds si photos changent. */
  const updateTask = (localId: string, patch: Partial<LocalTask>, section: Section) => {
    const setter = section === 'done' ? setDoneTasks : setPlannedTasks
    setter((prev) =>
      prev.map((task) => {
        if (task.localId !== localId) return task
        const next = { ...task, ...patch }
        if (patch.photos) {
          next.photoIds = patch.photos.map((url) => {
            const index = task.photos.indexOf(url)
            return index >= 0 ? (task.photoIds?.[index] ?? null) : null
          })
        }
        return next
      }),
    )
  }

  /** Suppression immédiate (DELETE si la tâche existe côté serveur). */
  const removeTask = async (localId: string, section: Section) => {
    setStepError(null)
    const list = section === 'done' ? doneTasks : plannedTasks
    const task = list.find((item) => item.localId === localId)
    if (!task) return
    try {
      if (task.serverId) {
        await customMutate({
          url: `${apiUrl}/garage/intervention/${sheetId}/tasks/${task.serverId}/`,
          method: 'delete',
          values: {},
          successNotification: false,
          // Story 6.2 : l'erreur réseau est déjà affichée dans la fiche (stepError), pas de notification en plus
          errorNotification: unlessNetworkError,
        })
      }
      const setter = section === 'done' ? setDoneTasks : setPlannedTasks
      const syncSetter = section === 'done' ? setSyncedDoneTasks : setSyncedPlannedTasks
      setter((prev) => prev.filter((item) => item.localId !== localId))
      syncSetter((prev) => prev.filter((item) => item.localId !== localId))
    } catch (error) {
      setStepError(extractStepError(error))
    }
  }

  /** Envoie les éditions locales d'une section (pièces, photos, description, usure…). `beforeRequest` : avant chaque envoi. */
  const syncTasks = async (section: Section, beforeRequest?: () => void) => {
    const tasks = section === 'done' ? doneTasks : plannedTasks
    const synced = section === 'done' ? syncedDoneTasks : syncedPlannedTasks
    const syncedById = new Map(synced.map((task) => [task.localId, task]))
    const setter = section === 'done' ? setDoneTasks : setPlannedTasks
    const syncSetter = section === 'done' ? setSyncedDoneTasks : setSyncedPlannedTasks
    for (const task of tasks) {
      if (!task.serverId) continue
      const previous = syncedById.get(task.localId)
      if (!previous) continue
      const payload = localTaskToUpdatePayload(task, previous)
      if (Object.keys(payload).length === 0) continue
      beforeRequest?.()
      let response
      try {
        response = await customMutate({
          url: `${apiUrl}/garage/intervention/${sheetId}/tasks/${task.serverId}/`,
          method: 'patch',
          values: payload,
          successNotification: false,
          // Story 6.2 : l'erreur réseau est déjà affichée dans la fiche (stepError), pas de notification en plus
          errorNotification: unlessNetworkError,
        })
      } catch (error) {
        throw Object.assign(new Error(`Échec de la synchronisation de "${task.name}" : ${extractStepError(error)}`), { cause: error })
      }
      const rebuilt = { ...localTaskFromApiTask(response.data, catalogById), localId: task.localId, type: section, sourceSignalementId: task.sourceSignalementId }
      setter((prev) => prev.map((item) => (item.localId === task.localId ? rebuilt : item)))
      syncSetter((prev) => prev.map((item) => (item.localId === task.localId ? rebuilt : item)))
    }
  }

  /** Synchronise les éditions de la section quittée, puis PATCH la fiche, puis avance. Abandonne sur échec. */
  const performTransition = async (nextStep: number, sheetValues: PatchInterventionPayload) => {
    const leavingStep = activeStep
    const section: Section | null = leavingStep === 1 ? 'done' : leavingStep === 2 ? 'planned' : null
    try {
      if (section) await syncTasks(section)
      await updateSheet({
        resource: 'garage/intervention',
        id: sheetId,
        values: { current_step: nextStep + 1, ...sheetValues },
        successNotification: false,
        // Story 6.2 : l'erreur réseau est déjà affichée dans la fiche (stepError), pas de notification en plus
        errorNotification: unlessNetworkError,
      })
      setActiveStep(nextStep)
    } catch (error) {
      setStepError(extractStepError(error))
    }
  }

  /** Transition d'étape (avant/arrière). Une usure refusée par le backend bloque la transition via stepError (story 2.10). */
  const goToStep = async (nextStep: number, sheetValues: PatchInterventionPayload = {}) => {
    setStepError(null)
    await performTransition(nextStep, sheetValues)
  }

  /** « Garder pour plus tard » : envoie tout ce qui ne l'est pas encore, quelle que soit l'étape affichée. `sheetValues` :
   * les seuls champs de la fiche modifiés à l'écran. */
  const saveAll = async (sheetValues: PatchInterventionPayload = {}): Promise<SaveResult> => {
    setStepError(null)
    let errorStep = 1
    let tasksSent = false
    // Envois partis, le dernier compris : un refus après un envoi réussi est un enregistrement en partie (saveFailure)
    let requests = 0
    const beforeTask = () => {
      tasksSent = true
      requests += 1
    }
    try {
      await syncTasks('done', beforeTask)
      errorStep = 2
      await syncTasks('planned', beforeTask)
      errorStep = 0
      if (Object.keys(sheetValues).length) {
        requests += 1
        await updateSheet({
          resource: 'garage/intervention', id: sheetId, values: sheetValues, successNotification: false, errorNotification: false,
        })
      }
      // L'envoi d'une tâche ne relit pas la fiche : rouverte hors ligne, elle montrerait l'ancien contenu
      if (tasksSent) void invalidate({ resource: 'garage/intervention', id: sheetId, invalidates: ['detail'] })
      return 'saved'
    } catch (error) {
      const cause = (error as { cause?: unknown }).cause ?? error
      const failure = saveFailure(cause, requests)
      if (failure !== 'invalid') return failure
      setStepError(extractStepError(error))
      // Fiche supprimée ailleurs : la relecture affiche « n'existe plus »
      if (errorStatus(cause) === 404) void queryResult.refetch()
      else setActiveStep(extractFieldErrors(cause).some(({ field }) => field === 'end_date') ? 3 : errorStep)
      return 'invalid'
    }
  }

  // Story 4.6 : un seul envoi à la fois (double appui, ou appui pendant l'envoi confirmé), une seule modale
  const validatingRef = useRef(false)
  const [isValidating, setIsValidating] = useState(false)
  // Stepper quitté pendant l'avertissement : la modale (globale) se ferme, rien n'est envoyé
  useEffect(() => closeMaintenanceConfirmation, [])

  const validateSheet = async (sheetValues: PatchInterventionPayload = {}) => {
    if (validatingRef.current) return
    setStepError(null)
    if (!vehicle) return
    validatingRef.current = true
    setIsValidating(true)
    try {
      // Story 4.6 : le contenu de la fiche et la validation partent ensemble, dans une seule requête ; rien n'est
      // enregistré tant qu'un avertissement attend le garagiste (« Modifier la saisie » laisse la fiche intacte).
      const validate = (confirmedConditions?: string[]) => customMutateValidate({
        url: `${apiUrl}/garage/intervention/${sheetId}/validate/`,
        method: 'post',
        values: { current_step: 4, ...sheetValues, ...(confirmedConditions && { confirmed_conditions: confirmedConditions }) },
      })
      let { data } = await validate()
      // Confirmation liée aux conditions montrées : si elles ont changé entre-temps, la modale se rouvre avec la liste à jour.
      while (isConfirmationRequest(data)) {
        if (!(await askMaintenanceConfirmation(data, vehicle.imat))) return
        ;({ data } = await validate(data.blocking_conditions.map((condition) => condition.key)))
      }
      invalidate({ resource: 'garage/intervention', invalidates: ['list', 'detail'] })
      invalidate({ resource: 'vehicle', id: vehicle.id, invalidates: ['detail'] })
      // Filet de sécurité : l'encart du formulaire prévient déjà ce cas, mais un relevé peut
      // avoir été saisi entre-temps.
      const warning = (data as ValidateInterventionResponse)?.warnings?.[0]
      if (warning) {
        showNotification({
          color: 'orange',
          title: 'Kilométrage du véhicule non mis à jour',
          message: warning.message,
          autoClose: false,
        })
      }
      go({ to: `/vehicle/${vehicle.id}` })
    } catch (error) {
      setStepError(extractStepError(error))
    } finally {
      validatingRef.current = false
      setIsValidating(false)
    }
  }

  const isLoading = queryResult.isLoading || (!sheet && !queryResult.isError) || (sheet?.status === 'open' && !ready)
  const notFound = errorStatus(queryResult.error) === 404
  const reload = () => {
    void queryResult.refetch()
    // Catalogue en échec, ou encore attendu (sans véhicule, il n'est pas lu : `refetch` passerait outre)
    if (catalogError || (vehicle && !catalogData)) void refetchCatalog()
  }
  // Serveur lent, réseau présent (décision de Simon du 2026-12-30) : la fiche attend toujours le serveur (jamais le cache,
  // voir useFreshSheet), mais au bout de 8 s « Le chargement est long » avec « Réessayer » au lieu d'un rond sans fin ;
  // relecture en échec sans réponse : tout de suite. Hors ligne, l'écran « a besoin du réseau » ou la copie en cache
  const isOnline = useOnlineStatus()
  const queryClient = useQueryClient()
  const [slowLoading, restartSlow] = useSlowAfter(isLoading && isOnline)
  const slowServer = isOnline && !notFound && (slowLoading || (!sheet && queryResult.isError && isNetworkError(queryResult.error)))

  return {
    sheet,
    vehicle,
    // Fiche ouverte : sans le catalogue, ses tâches ne sont pas encore reprises (elle paraîtrait vide)
    isLoading,
    notFound,
    // Sans réseau et sans fiche en cache : « Cette page a besoin du réseau » au lieu du chargement (story 6.2)
    waitingForNetwork: isWaitingForNetwork(queryResult),
    slowServer,
    // Couper d'abord : une lecture encore en cours et sans données ne repartirait pas (React Query 4 la rejoint)
    retrySlow: () => {
      restartSlow()
      void queryClient.cancelQueries({ type: 'active' }).then(reload)
    },
    loadFailed: (queryResult.isError && !sheet) || (sheet?.status === 'open' && !ready && catalogError),
    reload,
    isMutating,
    isSavingStep,
    isValidating,
    doneTasks,
    plannedTasks,
    suggestions,
    maintenanceSummary: maintenanceData?.data,
    suggestionsState,
    history,
    catalogById,
    activeStep,
    goToStep,
    saveAll,
    addTask,
    updateTask,
    removeTask,
    validateSheet,
    stepError,
  }
}
