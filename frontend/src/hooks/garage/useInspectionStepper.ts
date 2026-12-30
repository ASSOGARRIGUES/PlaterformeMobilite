import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useApiUrl, useCustom, useCustomMutation, useGo, useInvalidate, useList, useOne, useShow } from '@refinedev/core'
import { showNotification } from '@mantine/notifications'
import dayjs from 'dayjs'
import {
  InspectionSheet,
  LocalDamage,
  LocalTask,
  MaintenanceSummary,
  MeasurableTask,
  MaintenanceConfirmation,
  MileageEntry,
  ValidateInspectionResponse,
} from '../../types/garage'

type Vehicle = InspectionSheet['vehicle']
import { TaskCatalogItem, newLocalId } from '../../components/garage/taskCardUtils'
import { SaveState } from '../../components/garage/inspection/SaveStatus'
import { StepErrorState } from '../../components/garage/inspection/SaveErrorAlert'
import { useGarageConfig } from './useGarageConfig'
import { useOnlineStatus } from './useOnlineStatus'
import { useStepperView } from './useStepperView'
import { SaveResult, useFreshSheet } from './sheetSave'
import { askMaintenanceConfirmation, closeMaintenanceConfirmation, isConfirmationRequest } from './useBlockingPanel'
import { errorStatus, extractFieldErrors, extractStepError, isRetryableError } from './interventionStepperUtils'
import {
  INSPECTION_STEP_COUNT,
  InspectionDraft,
  WEAR_STEP,
  chunkWearTasks,
  draftFromSheet,
  emptyDraft,
  firstUnansweredStep,
  groupFieldErrors,
  lastWearByTask,
} from './inspectionStepperUtils'
import type { DamageChoice } from './inspectionStepperUtils'
import { isWaitingForNetwork } from '../../components/network/NeedsNetwork'
import { API_FIELDS, STEP_FIELD, WEAR_FIELD, hasLocalChanges, itemWrittenKey, photoKey } from '../../offline/plan'
import { onSheetChanged } from '../../offline/events'
import { offlineStore } from '../../offline/store'
import { SESSION_ENDED_META, withSyncLock } from '../../offline/sync'
import { OfflineSheet, SheetState, SyncFailure } from '../../offline/types'
import {
  OFFLINE_PHOTO_SRC, askNotificationPermission, registerBackgroundSync, askPersistentStorage, damageToItem, itemToDamage, itemToTask, photoUrls, refsFromServer, requestSync, stateFromServer,
  taskToItem, tokenUserId, useSyncActivity,
} from './offlineInspection'

const RESOURCE = 'garage/inspection'
const FINISHED_POLL_MS = 3000
const DAMAGES_STEP = 4
const PLANNED_STEP = INSPECTION_STEP_COUNT - 1
/** En ligne, « Suivant » attend l'envoi au plus ce temps, puis avance ; l'envoi continue derrière (AC 2). */
export const NEXT_WAIT_MS = 4000
/** La frappe est écrite sur l'appareil après ce délai sans saisie, et quand la page se cache. */
export const DRAFT_WRITE_MS = 500
/** Fiche gardée sans rien en attente : on attend le serveur au plus ce temps, puis on rouvre la copie. */
const SERVER_WAIT_MS = 3000

export const STORAGE_ERROR_MESSAGE =
  "Impossible d'enregistrer sur ce téléphone (stockage plein ou bloqué). Libérez de la place, puis touchez « Suivant »."

export type { DamageChoice }

/** Refus définitif : il ne reste qu'à relire ou supprimer ses saisies (E6). */
export const DEFINITIVE_FAILURES: SyncFailure['code'][] = ['sheet_validated', 'sheet_expired', 'sheet_deleted']

/** Erreur « métier » levée localement (pas une réponse HTTP) : dégât sans description. */
class LocalValidationError extends Error {
  constructor(public readonly state: StepErrorState, public readonly damageIndex: number) {
    super(state.message)
  }
}

type View = { draft: InspectionDraft; damages: LocalDamage[]; damageChoice: DamageChoice; planned: LocalTask[]; step: number }

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Erreurs de champ d'un refus 400 gardé sur l'appareil, au format de l'alerte du stepper. */
export function failureFields(failure: SyncFailure | null) {
  if (!failure || failure.code !== 'invalid' || !failure.fields) return []
  return groupFieldErrors(extractFieldErrors({ response: { status: 400, data: failure.fields } }))
}

/**
 * Stepper de la fiche de contrôle (story 6.1). Les saisies vivent en état local, initialisé une seule fois, et sont
 * écrites sur l'appareil (`offline/`) **avant** de changer d'étape ; l'envoi part ensuite, en ligne comme hors ligne, et
 * compare ce qui est voulu à ce que le serveur a confirmé. Un seul chemin : plus d'envoi direct des étapes.
 * `enabled: false` pendant la suppression de la fiche : la relire répondrait 404.
 */
export function useInspectionStepper(sheetId: number, wearPageSizes: number[], { enabled = true } = {}) {
  const apiUrl = useApiUrl()
  const go = useGo()
  const invalidate = useInvalidate()
  const isOnline = useOnlineStatus()
  const { syncing } = useSyncActivity()
  const store = offlineStore()
  const [userId] = useState(tokenUserId)

  const { queryResult } = useShow<InspectionSheet>({
    resource: RESOURCE, id: sheetId, queryOptions: { enabled }, errorNotification: false,
  })
  const sheet = useFreshSheet(queryResult)
  const { config: servedConfig, isError: configError, refetch: refetchConfig } = useGarageConfig()

  // ── Copie gardée sur l'appareil ─────────────────────────────────────────
  const [record, setRecord] = useState<OfflineSheet | null | undefined>(undefined)
  const [sessionEnded, setSessionEnded] = useState(false)
  const readRecord = useCallback(async () => {
    if (userId === null) return null
    try {
      return (await store.getSheet(userId, sheetId)) ?? null
    } catch {
      return null
    }
  }, [store, userId, sheetId])
  /** Copie effacée par l'envoi après la validation ; une lecture en échec n'en est pas une (PR 2). */
  const validatedByQueue = useCallback(async () => {
    if (userId === null) return false
    try {
      return (await store.getSheet(userId, sheetId)) === undefined
    } catch {
      return false
    }
  }, [store, userId, sheetId])
  const markValidated = () => {
    setIsDone(true)
    setRecord(null)
    invalidate({ resource: RESOURCE, id: sheetId, invalidates: ['list', 'detail'] })
    // Comme « Valider » en ligne : kilométrage et maintenance du véhicule ont pu changer
    const vehicleId = vehicleIdRef.current
    if (vehicleId != null) {
      invalidate({ resource: 'vehicle', id: vehicleId, invalidates: ['detail'] })
      invalidate({ resource: 'garage/maintenance', id: vehicleId, invalidates: ['detail'] })
    }
  }

  const vehicle: Vehicle | undefined = sheet?.vehicle ?? (record?.refs.vehicle as unknown as Vehicle | undefined)
  const vehicleIdRef = useRef<number | undefined>(undefined)
  vehicleIdRef.current = vehicle?.id
  // Relancée sans réseau, l'appli n'a pas toujours la configuration : celle gardée avec la fiche
  const config = servedConfig ?? record?.refs.config
  useEffect(() => {
    if (!servedConfig || !record || userId === null) return
    const kept = record.refs.config
    if (kept?.wear_alert_threshold === servedConfig.wear_alert_threshold && kept?.wear_critical_threshold === servedConfig.wear_critical_threshold) return
    void store.updateSheet(userId, sheetId, (current) => current && { ...current, refs: { ...current.refs, config: servedConfig } })
      .then((saved) => saved && setRecord(saved)).catch(() => undefined)
  }, [servedConfig, record, store, userId, sheetId])

  const { data: measurableData, isInitialLoading: measurableLoading, isError: measurableError } = useCustom<MeasurableTask[]>({
    url: `${apiUrl}/garage/inspection/measurable-tasks/`,
    method: 'get',
    config: { query: { vehicle: vehicle?.id } },
    queryOptions: { enabled: !!sheet?.vehicle && sheet?.status === 'open' },
  })
  const measurableTasks = useMemo(
    () => measurableData?.data ?? (record?.refs.measurableTasks as MeasurableTask[] | undefined) ?? [],
    [measurableData, record],
  )

  const { data: catalogData, isError: catalogError, refetch: refetchCatalog } = useList<TaskCatalogItem>({
    resource: 'garage/task-catalog',
    filters: vehicle ? [{ field: 'vehicle_types', operator: 'eq', value: vehicle.type }] : [],
    pagination: { mode: 'off' },
    queryOptions: { enabled: !!vehicle },
  })
  const catalog = useMemo(
    () => catalogData?.data ?? (record?.refs.catalog as unknown as TaskCatalogItem[] | undefined) ?? [],
    [catalogData, record],
  )
  const catalogById = useMemo(() => new Map(catalog.map((item) => [item.id, item])), [catalog])

  // Dernier relevé d'usure : seulement pour la ligne de la carte « aérée » (une seule tâche) ; 403 ou erreur -> ligne omise.
  const { data: maintenanceData } = useOne<MaintenanceSummary>({
    resource: 'garage/maintenance',
    id: vehicle?.id,
    queryOptions: { enabled: !!vehicle && measurableTasks.length === 1, retry: false },
  })
  const lastWear = useMemo(() => lastWearByTask(maintenanceData?.data), [maintenanceData])

  // Relevé plus récent que la date du contrôle : le relevé de la fiche ne mettra pas le véhicule à jour. Hors ligne : omis.
  const { data: latestMileageData } = useList<MileageEntry>({
    resource: `garage/mileage/${vehicle?.id}`,
    pagination: { pageSize: 1 },
    queryOptions: { enabled: !!vehicle },
  })
  const latestMileageEntry = latestMileageData?.data[0]
  const moreRecentEntry =
    latestMileageEntry && sheet?.start_date && dayjs(latestMileageEntry.date).isAfter(sheet.start_date, 'day') ? latestMileageEntry : null

  const [draft, setDraft] = useState<InspectionDraft>(emptyDraft)
  const [damages, setDamagesState] = useState<LocalDamage[]>([])
  const [damageChoice, setDamageChoice] = useState<DamageChoice>(null)
  const [invalidDamageIndex, setInvalidDamageIndex] = useState<number | null>(null)
  const [plannedTasks, setPlannedTasks] = useState<LocalTask[]>([])
  const [activeStep, setActiveStep] = useState(0)
  const [wearPage, setWearPage] = useState(0)
  const [resumedFromStep, setResumedFromStep] = useState<number | null>(null)
  const [stepError, setStepError] = useState<StepErrorState | null>(null)
  const [expiredAfterError, setExpiredAfterError] = useState(false)
  const [isDone, setIsDone] = useState(false)
  const [isBusy, setIsBusy] = useState(false)
  const [ready, setReady] = useState(false)
  const [serverWaitOver, setServerWaitOver] = useState(false)
  const initializedRef = useRef(false)
  const busyRef = useRef(false)
  const lastMoveRef = useRef<'next' | 'back'>('next')
  // Dernier état écrit sur l'appareil par la page, et heures de saisie pas encore écrites (D5)
  const writtenRef = useRef<SheetState | null>(null)
  const stampsRef = useRef<Record<string, string>>({})
  const viewRef = useRef<View>({ draft, damages, damageChoice, planned: plannedTasks, step: activeStep })
  viewRef.current = { draft, damages, damageChoice, planned: plannedTasks, step: activeStep }

  const { viewStep, recapView, setRecapView } = useStepperView(activeStep, PLANNED_STEP)
  const pageCount = chunkWearTasks(measurableTasks, wearPageSizes).length
  // La pagination varie avec la place disponible (clavier, rotation, alerte) : la page courante est bornée à chaque rendu.
  const currentWearPage = Math.min(wearPage, Math.max(pageCount - 1, 0))

  useEffect(() => {
    let alive = true
    // Dernière copie lue ici, pas celle du rendu : deux envois peuvent se suivre avant que la page ne se redessine
    let finishedClean = false
    const seen = (found: OfflineSheet | null) => { finishedClean = !!found?.finishedAt && !found.failure }
    void readRecord().then((found) => {
      if (!alive) return
      seen(found)
      setRecord(found)
    })
    const stop = onSheetChanged((change) => {
      if (change.userId !== userId || change.id !== sheetId) return
      void readRecord().then(async (found) => {
        if (!alive) return
        // Terminé puis validé par l'envoi : la copie est effacée, la fiche est enregistrée (PR 2)
        if (!found && (finishedClean || finishedRef.current) && (await validatedByQueue())) {
          markValidated()
          return
        }
        seen(found)
        setRecord(found)
        if (found && initializedRef.current) mergeEngineChanges(found)
      })
    })
    if (userId !== null) void store.getMeta<boolean>(SESSION_ENDED_META).then((ended) => alive && setSessionEnded(!!ended)).catch(() => undefined)
    return () => {
      alive = false
      stop()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readRecord, sheetId, userId])

  useEffect(() => {
    const timer = setTimeout(() => setServerWaitOver(true), SERVER_WAIT_MS)
    return () => clearTimeout(timer)
  }, [])

  /** État de l'écran -> état gardé (sans URL, photos par identifiant ou empreinte). */
  const toState = (view: View): SheetState => ({
    fields: view.draft,
    currentStep: view.step + 1,
    damageChoice: view.damageChoice,
    damages: view.damages.map(damageToItem),
    tasks: view.planned.map(taskToItem),
  })

  const applyState = (state: SheetState, urls: Map<number, string>) => {
    setDraft(state.fields)
    setDamagesState(state.damages.map((item) => itemToDamage(item, urls)))
    setDamageChoice(state.damageChoice)
    setPlannedTasks(state.tasks.map((item) => itemToTask(item, catalogById, urls, sheetId)))
  }

  /**
   * L'envoi a reporté des identifiants, ou une valeur gardée par le serveur (D5, saisie plus récente ailleurs) : on les
   * reprend à l'écran, sans toucher à ce que l'utilisateur a retouché depuis la dernière écriture.
   */
  const mergeEngineChanges = (found: OfflineSheet) => {
    const written = writtenRef.current
    if (!written) return
    const engine = found.draft
    const fieldKeys = Object.keys(engine.fields) as (keyof InspectionDraft)[]
    const changed = fieldKeys.filter((key) => JSON.stringify(engine.fields[key]) !== JSON.stringify(written.fields[key]))
    if (changed.length) {
      setDraft((current) => {
        const next = { ...current }
        changed.forEach((key) => {
          if (JSON.stringify(current[key]) === JSON.stringify(written.fields[key])) (next as Record<string, unknown>)[key] = engine.fields[key]
        })
        return next
      })
    }
    const ids = (items: { localId: string; serverId: number | null; photos: { id: number | null; key: string }[]; description: string }[]) =>
      new Map(items.map((item) => [item.localId, item]))
    const engineDamages = ids(engine.damages)
    const engineTasks = ids(engine.tasks)
    const settle = <T extends { localId: string; serverId?: number; photos: string[]; photoIds?: (number | null)[]; description?: string }>(
      item: T, source: Map<string, { serverId: number | null; photos: { id: number | null; key: string }[]; description: string }>,
      before: Map<string, { description: string }>,
    ): T => {
      const engineItem = source.get(item.localId)
      if (!engineItem) return item
      const converted = item.photos.map((src, index) => ({ src, id: item.photoIds?.[index] ?? null }))
      const photoIds = converted.map(({ src, id }) => {
        if (id != null) return id
        return engineItem.photos.find((photo) => photo.key === photoKey(src))?.id ?? null
      })
      const serverText = before.get(item.localId)?.description
      const description = serverText !== undefined && engineItem.description !== serverText && item.description === serverText
        ? engineItem.description : item.description
      // Photo du serveur que l'envoi a oubliée (objet recréé : elle est partie avec l'ancien) : retirée de l'écran aussi,
      // sinon le prochain « Suivant » la remettrait, jamais renvoyable (revue de code)
      const kept = photoIds.map((id, index) => ({ id, src: item.photos[index] }))
        .filter(({ id }) => id == null || engineItem.photos.some((photo) => photo.id === id))
      return { ...item, serverId: engineItem.serverId ?? item.serverId, photos: kept.map(({ src }) => src), photoIds: kept.map(({ id }) => id), description }
    }
    const before = (list: { localId: string; description: string }[]) => new Map(list.map((item) => [item.localId, item]))
    setDamagesState((current) => current.map((item) => settle(item, engineDamages, before(written.damages))))
    setPlannedTasks((current) => current.map((item) => settle(item, engineTasks, before(written.tasks))))
    writtenRef.current = engine
  }

  // Initialisation unique : la copie de l'appareil fait foi si elle attend quelque chose (envoi, refus) ; sinon la
  // version du serveur, si elle est joignable ; sinon la copie (rouverte sans réseau).
  useEffect(() => {
    if (initializedRef.current || record === undefined) return
    // Saisie pas encore partie (frappe, dégât sans description) ou envoi en attente : la copie du téléphone gagne (AC 4)
    const waiting = record && hasLocalChanges(record)
    const serverReady = !!sheet && catalogData !== undefined && (sheet.status !== 'open' || measurableData !== undefined)
    const serverUnreachable = queryResult.fetchStatus === 'paused' || queryResult.isError || serverWaitOver
    let state: SheetState | null = null
    let urls = new Map<number, string>()
    if (record && (waiting || (!serverReady && serverUnreachable))) {
      state = record.draft
      urls = photoUrls(sheet)
    } else if (serverReady && sheet) {
      urls = photoUrls(sheet)
      const fromServer = stateFromServer(sheet, draftFromSheet(sheet))
      // « Aucun dégât » n'existe pas côté serveur : la réponse donnée ici est gardée
      if (record?.draft.damageChoice === 'none' && !sheet.damages.length) fromServer.damageChoice = 'none'
      state = fromServer
      if (userId !== null && sheet.status === 'open' && !sheet.is_expired) {
        const now = new Date().toISOString()
        const fresh: OfflineSheet = {
          id: sheet.id, userId, createdAt: sheet.created_at, expiresAt: sheet.expires_at ?? null,
          refs: refsFromServer(sheet, catalogData?.data ?? [], measurableData?.data ?? []),
          draft: fromServer, wanted: fromServer, synced: fromServer, writtenAt: {}, finishedAt: null,
          confirmedConditions: null, inflight: null, failure: null, updatedAt: now,
        }
        // Toute fiche ouverte en ligne a sa copie tout de suite : elle se reprend sans réseau
        // Relu dans la base : une saisie écrite entre-temps (autre onglet) n'est jamais écrasée
        void store.updateSheet(userId, sheet.id, (current) => (current && hasLocalChanges(current) ? undefined : fresh)).then((saved) => {
          setRecord(saved ?? null)
          askPersistentStorage()
        }).catch(() => undefined)
      } else if (userId !== null && record) {
        // Validée, expirée sans rien en attente : la copie n'a plus de raison d'être (AC 20)
        void store.updateSheet(userId, sheetId, () => null).catch(() => undefined)
      }
    }
    if (!state) return
    initializedRef.current = true
    writtenRef.current = state
    applyState(state, urls)
    const savedStep = Math.min(Math.max(state.currentStep ?? 1, 1), INSPECTION_STEP_COUNT) - 1
    // Refus d'une valeur : on arrive directement à l'étape à corriger (E5)
    const fixStep = failureFields(record?.failure ?? null).find((field) => field.step != null)?.step ?? null
    const step = fixStep ?? firstUnansweredStep(
      { lightsOk: state.fields.lightsOk, damageChoice: state.damageChoice, roadTestDone: state.fields.roadTestDone }, savedStep,
    ) ?? savedStep
    setActiveStep(step)
    if (step > 0 && fixStep == null) setResumedFromStep(step + 1)
    setReady(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [record, sheet, catalogData, measurableData, queryResult.fetchStatus, queryResult.isError, serverWaitOver])

  // ── Écriture sur l'appareil ─────────────────────────────────────────────

  /** Heures de saisie des champs changés depuis la dernière écriture (D5). */
  const stampChanges = (state: SheetState) => {
    const before = writtenRef.current
    if (!before) return
    const now = new Date().toISOString()
    ;(Object.keys(API_FIELDS) as (keyof typeof API_FIELDS)[]).forEach((key) => {
      if (state.fields[key] !== before.fields[key]) stampsRef.current[API_FIELDS[key]] = now
    })
    if (JSON.stringify(state.fields.wear) !== JSON.stringify(before.fields.wear)) stampsRef.current[WEAR_FIELD] = now
    if (state.currentStep !== before.currentStep) stampsRef.current[STEP_FIELD] = now
    const items = (kind: 'damage' | 'task', list: SheetState['damages'], previous: SheetState['damages']) =>
      list.forEach((item) => {
        const old = previous.find((p) => p.localId === item.localId)
        if (!old || old.description !== item.description || old.name !== item.name) stampsRef.current[itemWrittenKey(kind, item.localId)] = now
      })
    items('damage', state.damages, before.damages)
    items('task', state.tasks, before.tasks)
  }

  /**
   * Écrit l'écran sur l'appareil : `draft` seul pendant la frappe, `draft` et `wanted` (ce qui part) quand `commit`.
   * Corriger efface le refus corrigeable. Renvoie false si l'écriture est impossible : jamais « Non synchronisé » pour
   * une saisie qui n'est pas écrite (AC 3).
   */
  const persist = async (commit: boolean, view: View = viewRef.current): Promise<boolean> => {
    if (userId === null || !initializedRef.current) return false
    const state = toState(view)
    stampChanges(state)
    const stamps = { ...stampsRef.current }
    try {
      const saved = await store.updateSheet(userId, sheetId, (current) => {
        if (!current) return undefined
        return {
          ...current,
          draft: state,
          writtenAt: { ...current.writtenAt, ...stamps },
          ...(commit ? { wanted: state, failure: current.failure?.code === 'invalid' ? null : current.failure } : {}),
          updatedAt: new Date().toISOString(),
        }
      })
      if (!saved) return false
      writtenRef.current = state
      stampsRef.current = {}
      setRecord(saved)
      return true
    } catch {
      return false
    }
  }

  // Frappe en cours : écrite 500 ms après la dernière saisie, et quand la page se cache (AC 4)
  useEffect(() => {
    if (!ready) return
    const timer = setTimeout(() => void persist(false), DRAFT_WRITE_MS)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, damages, damageChoice, plannedTasks, ready])
  useEffect(() => {
    const hide = () => {
      if (document.visibilityState === 'hidden' && initializedRef.current) void persist(false)
    }
    document.addEventListener('visibilitychange', hide)
    return () => document.removeEventListener('visibilitychange', hide)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Supprimée ailleurs sans rien en attente : la copie n'a plus de raison d'être
  // Validée ailleurs (ou réponse de la validation perdue) : idem, sinon elle se rouvrirait hors ligne, modifiable
  const goneOnServer = errorStatus(queryResult.error) === 404 || sheet?.status === 'validated'
  useEffect(() => {
    if (goneOnServer && record && !hasLocalChanges(record) && userId !== null) {
      void store.updateSheet(userId, sheetId, (current) => (current && !hasLocalChanges(current) ? null : undefined)).catch(() => undefined)
    }
  }, [goneOnServer, record, store, userId, sheetId])

  // Copie rouverte avant l'arrivée de la fiche : les vignettes neutres prennent l'adresse des photos du serveur
  useEffect(() => {
    if (!sheet || !ready) return
    const urls = photoUrls(sheet)
    const fill = <T extends { photos: string[]; photoIds?: (number | null)[] }>(item: T): T => {
      if (!item.photos.includes(OFFLINE_PHOTO_SRC)) return item
      return { ...item, photos: item.photos.map((src, index) => (src === OFFLINE_PHOTO_SRC ? urls.get(item.photoIds?.[index] ?? -1) ?? src : src)) }
    }
    setDamagesState((current) => current.map(fill))
    setPlannedTasks((current) => current.map(fill))
  }, [sheet, ready])

  // Session refusée pendant un envoi : relue après chaque envoi, pas seulement à l'ouverture
  useEffect(() => {
    if (syncing || userId === null) return
    void store.getMeta<boolean>(SESSION_ENDED_META).then((ended) => setSessionEnded(!!ended)).catch(() => undefined)
  }, [syncing, store, userId])

  const failure = record?.failure ?? null
  const finishedAt = record?.finishedAt ?? null
  // Terminé à temps : jamais « expiré », même si le serveur le voit expiré après 24 h (D3)
  const finishedInTime = !!finishedAt && (!record?.expiresAt || !dayjs(finishedAt).isAfter(record.expiresAt))
  const localExpired = !finishedInTime && !!record?.expiresAt && dayjs(record.expiresAt).isBefore(dayjs())
  const pendingSend = !!record && hasLocalChanges(record)
  // Expirée avec des saisies pas envoyées : c'est le refus « Contrôle expiré » (E6-B), pas l'écran sans saisies
  // Validée ou supprimée ailleurs, vue à la relecture avant même que l'envoi ne le dise
  const definitiveFailure: SyncFailure | null =
    failure && DEFINITIVE_FAILURES.includes(failure.code) ? failure
      : pendingSend && sheet?.status === 'validated' ? { code: 'sheet_validated', message: '' }
        : pendingSend && errorStatus(queryResult.error) === 404 ? { code: 'sheet_deleted', message: '' }
          : localExpired && pendingSend ? { code: 'sheet_expired', message: '' } : null
  const isExpired = !definitiveFailure && !finishedInTime && (!!sheet?.is_expired || expiredAfterError || (localExpired && !pendingSend && !sheet))
  const hasLocal = !!record
  // Échec du chargement initial (fiche, catalogue, seuils) ou des tâches mesurables, sans copie sur l'appareil.
  const loadFailed = !ready && !record && ((queryResult.isError && errorStatus(queryResult.error) !== 404) || catalogError || configError || (measurableError && !measurableData))
  const reload = () => {
    void queryResult.refetch()
    void refetchCatalog()
    void refetchConfig()
  }
  const saveState: SaveState = failure ? 'error' : pendingSend ? (syncing && isOnline ? 'sending' : 'pending') : 'saved'

  /** Toute 400 de la validation : la fiche a peut-être expiré en cours de saisie (le message générique ne le dit pas). */
  const checkExpiry = async (error: unknown) => {
    if (errorStatus(error) !== 400) return
    try {
      const refreshed = await queryResult.refetch()
      if (refreshed.data?.data.is_expired) setExpiredAfterError(true)
    } catch {
      // Relecture impossible (réseau) : le message de l'erreur d'origine reste affiché.
    }
  }

  const handleError = async (error: unknown) => {
    if (error instanceof LocalValidationError) {
      setStepError(error.state)
      setInvalidDamageIndex(error.damageIndex)
      return
    }
    setStepError({ message: extractStepError(error), retryable: isRetryableError(error), fields: groupFieldErrors(extractFieldErrors(error)) })
    await checkExpiry(error)
  }

  const missingDescription = (view: View = viewRef.current) => {
    if (view.damageChoice === 'none') return null
    const missing = view.damages.findIndex((damage) => !damage.description.trim())
    if (missing < 0) return null
    return new LocalValidationError(
      { message: `Dégât ${missing + 1} : description manquante`, retryable: false, fields: [{ field: 'damages', label: `Dégât ${missing + 1}`, message: 'description manquante', step: DAMAGES_STEP }] },
      missing,
    )
  }

  // ── Dégâts ────────────────────────────────────────────────────────────────

  const setDamages = (items: LocalDamage[]) => {
    setInvalidDamageIndex(null)
    setDamagesState(items)
  }

  // ── Opérations à prévoir : sur l'appareil tout de suite, envoyées ensuite (marche hors ligne) ────────────

  const commitNow = async (view: View) => {
    if (!(await persist(true, view))) {
      setStepError({ message: STORAGE_ERROR_MESSAGE, retryable: false, fields: [] })
      return false
    }
    void requestSync()
    return true
  }

  const addPlanned = async (picked: LocalTask) => {
    if (busyRef.current) return
    setStepError(null)
    const task: LocalTask = { ...picked, localId: newLocalId(), serverId: undefined, sheetId, photos: [], photoIds: [] }
    const planned = [task, ...viewRef.current.planned]
    setPlannedTasks(planned)
    await commitNow({ ...viewRef.current, planned })
  }

  const updatePlanned = (task: LocalTask) => setPlannedTasks((prev) => prev.map((item) => (item.localId === task.localId ? task : item)))

  const removePlanned = async (localId: string) => {
    if (busyRef.current) return
    setStepError(null)
    const planned = viewRef.current.planned.filter((item) => item.localId !== localId)
    setPlannedTasks(planned)
    await commitNow({ ...viewRef.current, planned })
  }

  // ── Navigation ────────────────────────────────────────────────────────────

  /**
   * Écrit l'écran sur l'appareil, puis déplace le curseur. En ligne, attend l'envoi au plus 4 s : un refus d'une valeur
   * reçu entre-temps garde sur l'étape ; une coupure ou une erreur du serveur ne bloque plus (AC 1, 2).
   */
  const transition = async (target: number, onSuccess: () => void, checkDamages = true) => {
    if (busyRef.current) return
    setStepError(null)
    setInvalidDamageIndex(null)
    if (checkDamages && activeStep === DAMAGES_STEP) {
      const missing = missingDescription()
      if (missing) {
        await handleError(missing)
        return
      }
    }
    busyRef.current = true
    setIsBusy(true)
    try {
      if (!(await persist(true, { ...viewRef.current, step: target }))) {
        setStepError({ message: STORAGE_ERROR_MESSAGE, retryable: false, fields: [] })
        return
      }
      const sending = requestSync()
      if (navigator.onLine) await Promise.race([sending, sleep(NEXT_WAIT_MS)])
      const after = await readRecord()
      if (after) setRecord(after)
      const fields = failureFields(after?.failure ?? null)
      if (fields.length) {
        setStepError({ message: after!.failure!.message, retryable: false, fields })
        return
      }
      onSuccess()
    } finally {
      busyRef.current = false
      setIsBusy(false)
    }
  }

  /** Étape « l'un ou l'autre » sans réponse avant `target` (story 5.7) : aucun chemin ne la contourne. */
  const unansweredBefore = (target: number) =>
    firstUnansweredStep({ lightsOk: draft.lightsOk, damageChoice, roadTestDone: draft.roadTestDone }, target)

  const goNext = async () => {
    lastMoveRef.current = 'next'
    if (unansweredBefore(activeStep + 1) !== null) return
    if (activeStep === WEAR_STEP && currentWearPage < pageCount - 1) {
      setWearPage(currentWearPage + 1)
      return
    }
    // Toutes les usures du type de véhicule doivent être mesurées pour continuer (l'API le refuse aussi à la validation).
    if (activeStep === WEAR_STEP) {
      const missing = measurableTasks.filter((task) => draft.wear[task.id] == null)
      if (missing.length) {
        const first = chunkWearTasks(measurableTasks, wearPageSizes).findIndex((page) => page.some((task) => task.id === missing[0].id))
        setWearPage(Math.max(first, 0))
        setStepError({
          message: `Mesurez toutes les usures avant de continuer. Manquantes : ${missing.map((task) => task.name).join(', ')}.`,
          retryable: false,
          fields: [],
        })
        return
      }
    }
    if (activeStep === PLANNED_STEP) {
      await transition(PLANNED_STEP, () => setRecapView(true))
      return
    }
    await transition(activeStep + 1, () => {
      setActiveStep(activeStep + 1)
      setWearPage(0)
    })
  }

  const goBack = async () => {
    lastMoveRef.current = 'back'
    if (recapView) {
      setRecapView(false)
      return
    }
    if (activeStep === WEAR_STEP && currentWearPage > 0) {
      setWearPage(currentWearPage - 1)
      return
    }
    if (activeStep === 0) return
    const target = activeStep - 1
    // « Retour » ne contrôle pas les descriptions : un dégât incomplet attend sur l'appareil, il ne part pas
    await transition(target, () => {
      setActiveStep(target)
      setWearPage(target === WEAR_STEP ? Math.max(0, pageCount - 1) : 0)
    }, false)
  }

  /** « Réessayer » rejoue le dernier déplacement tenté, avant ou arrière. */
  const retry = () => (lastMoveRef.current === 'back' ? goBack() : goNext())

  /** Saut vers une étape à corriger (lien « Corriger › » de l'alerte d'erreur) : sans écriture, l'erreur est levée. */
  const jumpToStep = (step: number) => {
    setStepError(null)
    setInvalidDamageIndex(null)
    setRecapView(false)
    setActiveStep(unansweredBefore(step) ?? step)
    setWearPage(0)
  }

  /** Refus à décider (403, 413…) : « Réessayer » repart avec une nouvelle clé. */
  const retrySend = async () => {
    if (userId === null) return
    await store.updateSheet(userId, sheetId, (current) => current && { ...current, failure: null }).catch(() => undefined)
    setRecord(await readRecord())
    void requestSync()
  }

  /** « Supprimer mes saisies » d'une fiche validée, expirée ou supprimée : effacement sur l'appareil seulement. */
  const dropLocal = async () => {
    if (userId === null) return
    await withSyncLock(() => store.updateSheet(userId, sheetId, () => null))
    go({ to: '/garage', type: 'replace' })
  }

  /** Après la suppression de la fiche (204 ou 404) : la copie de l'appareil part aussi. */
  const forgetLocal = async () => {
    if (userId === null) return
    await store.updateSheet(userId, sheetId, () => null).catch(() => undefined)
  }

  // ── Validation ────────────────────────────────────────────────────────────

  // Stepper quitté pendant l'avertissement (retour Android) : la modale (globale) se ferme, rien n'est envoyé
  // `mountedRef` passe à faux juste avant : la fenêtre fermée par le démontage n'est pas « Modifier la saisie »
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      closeMaintenanceConfirmation()
    }
  }, [])

  const { mutateAsync: customMutate } = useCustomMutation()
  const request = (url: string, values: Record<string, unknown> = {}) =>
    customMutate({ url: `${apiUrl}/${RESOURCE}/${sheetId}/${url}`, method: 'post', values, successNotification: false, errorNotification: false })

  // PR 1 : « Valider » demande le réseau et que tout soit parti (la validation sans réseau arrive avec la PR 2)
  // « Valider » direct parti sans réponse alors que le téléphone se croit en ligne : « Terminer » prend le relais (la file
  // a une clé ; si la première validation était passée, son 409 « déjà validée » vaut succès, src/offline/sync.ts)
  const [directLost, setDirectLost] = useState(false)
  const canValidate = isOnline && !pendingSend && !failure && !directLost

  /** `confirmedConditions` : renvoi après « Confirmer et valider », avec les clés des conditions montrées dans
   * l'avertissement de maintenance (story 4.6). */
  const validateSheet = async (confirmedConditions?: string[]) => {
    if (busyRef.current || !canValidate) return
    busyRef.current = true
    setIsBusy(true)
    setStepError(null)
    let confirmation: MaintenanceConfirmation | null = null
    try {
      const { data } = await request('validate/', confirmedConditions ? { confirmed_conditions: confirmedConditions } : {})
      // Rien n'a été enregistré : la fiche reste ouverte, la saisie intacte, jusqu'à la réponse du garagiste.
      if (isConfirmationRequest(data)) {
        confirmation = data
      } else {
        const result = data as ValidateInspectionResponse
        // Validée : la copie de l'appareil est effacée (AC 20)
        await forgetLocal()
        invalidate({ resource: RESOURCE, id: sheetId, invalidates: ['list', 'detail'] })
        if (vehicle) {
          invalidate({ resource: 'vehicle', id: vehicle.id, invalidates: ['detail'] })
          invalidate({ resource: 'garage/maintenance', id: vehicle.id, invalidates: ['detail'] })
        }
        const warning = result?.warnings?.[0]
        if (warning) {
          showNotification({ color: 'orange', title: 'Kilométrage du véhicule non mis à jour', message: warning.message, autoClose: false })
        }
        setIsDone(true)
      }
    } catch (error) {
      await handleError(error)
      // Réponse perdue : la fiche est peut-être validée, on la relit
      if (errorStatus(error) === undefined) {
        setDirectLost(true)
        void queryResult.refetch()
      }
    } finally {
      busyRef.current = false
      setIsBusy(false)
    }
    if (confirmation && (await askMaintenanceConfirmation(confirmation, vehicle?.imat ?? ''))) {
      await validateSheet(confirmation.blocking_conditions.map((condition) => condition.key))
    }
  }

  // ── Terminer sans réseau (PR 2) ─────────────────────────────────────────

  // Terminé à temps mais 24 h passées : « Modifier » ne peut plus être proposé, il faudrait terminer de nouveau (D3)
  const finishedTooLateToEdit = !!finishedAt && !!record?.expiresAt && dayjs(record.expiresAt).isBefore(dayjs())
  const finishedRef = useRef(false)
  finishedRef.current = !!finishedAt && !failure

  // Validation partie sans réponse connue (clé de `inflight`) : « Modifier » attend la réponse ou, en ligne, la relecture
  // de la fiche ; sinon une validation peut-être faite partirait avec les anciennes valeurs (décision de Simon du 2026-12-30)
  const [sentValidation, setSentValidation] = useState<string | null>(null)
  // Clé de la validation dont la relecture a montré la fiche encore ouverte sur le serveur
  const [stillOpenFor, setStillOpenFor] = useState<string | null>(null)
  const [checkTick, setCheckTick] = useState(0)
  const validationKeyOf = (found: OfflineSheet | null | undefined) => (found?.inflight?.op.type === 'validate' ? found.inflight.key : null)
  useEffect(() => {
    setSentValidation(validationKeyOf(record))
  }, [record])

  // Terminé : la validation peut partir du service worker, dont l'avis (BroadcastChannel) n'arrive pas toujours à la
  // page (vu sur Android). Relire la copie suffit : effacée, la fiche est validée.
  useEffect(() => {
    if (!finishedAt || failure || userId === null) return
    const timer = setInterval(() => {
      void (async () => {
        if (await validatedByQueue()) {
          markValidated()
          return
        }
        // Refus ou maintenance à confirmer écrits par le service worker
        const found = await readRecord()
        if (found?.failure) setRecord(found)
        // Validation partie, ou sa réponse arrivée : l'envoi ne prévient pas la page ; relecture du serveur à refaire
        setSentValidation(validationKeyOf(found))
        setCheckTick((tick) => tick + 1)
      })()
    }, FINISHED_POLL_MS)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finishedAt, failure, userId, readRecord, validatedByQueue])

  // Relue encore ouverte puis hors ligne : la validation repartira avec la même clé, sa réponse peut de nouveau se perdre
  useEffect(() => {
    if (!isOnline) setStillOpenFor(null)
  }, [isOnline])

  /** En ligne : la validation partie est-elle passée ? L'envoi en cours d'abord (la fiche relue pendant son traitement
   * serait encore ouverte), puis la fiche du serveur. `status` absent : on ne sait pas (lecture en échec). */
  const checkSentValidation = async (): Promise<{ key: string | null; status?: string }> => {
    await withSyncLock(async () => undefined)
    const key = validationKeyOf(await readRecord())
    if (!key) return { key }
    const refreshed = await queryResult.refetch().catch(() => undefined)
    // En échec, React Query rend l'ancienne fiche du cache (« ouverte ») : elle ne dit rien
    return { key, status: refreshed && !refreshed.isError ? refreshed.data?.data.status : undefined }
  }
  const forgetValidated = async () => {
    if (userId === null) return
    await withSyncLock(() => store.updateSheet(userId, sheetId, () => null)).catch(() => undefined)
    markValidated()
  }

  // En ligne, la fiche du serveur dit si la validation est passée : validée, c'est fini ; encore ouverte, « Modifier »
  // revient ; lecture en échec, on réessaie au prochain tour du relevé (3 s)
  const checkingRef = useRef(false)
  useEffect(() => {
    if (!sentValidation || !isOnline || stillOpenFor === sentValidation || userId === null || checkingRef.current) return
    checkingRef.current = true
    void checkSentValidation().then(async ({ key, status }) => {
      if (!mountedRef.current) return
      if (status === 'validated') await forgetValidated()
      else if (status === 'open' && key) setStillOpenFor(key)
    }).catch(() => undefined).finally(() => {
      checkingRef.current = false
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sentValidation, isOnline, userId, checkTick])
  const validationUnknown = !!sentValidation && stillOpenFor !== sentValidation

  /**
   * « Terminer » : l'heure du clic est gardée, la validation part seule au retour du réseau, même application fermée
   * (Android). L'autorisation des notifications est demandée ici (geste obligatoire), sans attendre la réponse (AC 16).
   */
  const finishSheet = async () => {
    if (busyRef.current || userId === null || localExpired) return
    // 24 h passées pendant que le récapitulatif était affiché : jugé au clic, pas au dernier rendu
    if (!finishedAt && record?.expiresAt && dayjs(record.expiresAt).isBefore(dayjs())) {
      setRecord((current) => (current ? { ...current } : current))
      return
    }
    // Un dégât sans description ne partirait pas : la validation se ferait sans lui
    const noDescription = missingDescription()
    if (noDescription) {
      await handleError(noDescription)
      return
    }
    // Mêmes contrôles qu'en ligne, faits ici puisque le serveur ne répondra que plus tard
    const missing = measurableTasks.filter((task) => draft.wear[task.id] == null)
    if (draft.startMileage == null || missing.length) {
      const field = draft.startMileage == null ? 'start_mileage' : 'wear_measurements'
      const message = draft.startMileage == null ? 'Le kilométrage est requis avant de terminer le contrôle.'
        : `Mesurez toutes les usures avant de terminer. Manquantes : ${missing.map((task) => task.name).join(', ')}.`
      setStepError({ message, retryable: false, fields: failureFields({ code: 'invalid', message, fields: { [field]: [message] } }) })
      return
    }
    askNotificationPermission()
    busyRef.current = true
    setIsBusy(true)
    setStepError(null)
    try {
      if (!(await persist(true))) {
        setStepError({ message: STORAGE_ERROR_MESSAGE, retryable: false, fields: [] })
        return
      }
      const clickedAt = new Date().toISOString()
      const saved = await store.updateSheet(userId, sheetId, (current) =>
        current && { ...current, finishedAt: clickedAt, confirmedConditions: null, updatedAt: clickedAt })
      if (saved) setRecord(saved)
      // Armé tout de suite : l'application peut être fermée pendant l'envoi
      registerBackgroundSync()
      void requestSync()
    } catch {
      setStepError({ message: STORAGE_ERROR_MESSAGE, retryable: false, fields: [] })
    } finally {
      busyRef.current = false
      setIsBusy(false)
    }
  }

  /** « Modifier » : annule la fin, il faudra terminer de nouveau (AC 11). Aussi « Modifier la saisie » à la maintenance. */
  const reopenFinished = async () => {
    if (userId === null || busyRef.current) return
    busyRef.current = true
    setIsBusy(true)
    try {
      // Validation partie sans réponse : peut-être faite. Hors ligne, on ne peut pas savoir : « Modifier » attend (grisé) ;
      // en ligne, la fiche du serveur le dit avant d'annuler la fin, et une lecture en échec ne dit rien
      const key = validationKeyOf(await readRecord())
      if (key && !isOnline) {
        setSentValidation(key)
        return
      }
      if (key) {
        const checked = await checkSentValidation()
        if (checked.status === 'validated') {
          await forgetValidated()
          return
        }
        if (checked.key && checked.status !== 'open') {
          setSentValidation(checked.key)
          return
        }
      }
      const saved = await withSyncLock(() => store.updateSheet(userId, sheetId, (found) => found && {
        ...found, finishedAt: null, confirmedConditions: null,
        // Une validation déjà prête à partir (gardée faute de réseau) partirait avec les anciennes valeurs
        inflight: found.inflight?.op.type === 'validate' ? null : found.inflight,
        failure: found.failure?.code === 'maintenance' ? null : found.failure, updatedAt: new Date().toISOString(),
      })).catch(() => undefined)
      if (!saved) {
        // Copie effacée entre-temps : validée par l'envoi
        if (await validatedByQueue()) markValidated()
        return
      }
      setRecord(saved)
      setRecapView(true)
    } finally {
      busyRef.current = false
      setIsBusy(false)
    }
  }

  // Maintenance demandée à l'arrivée (D8) : la même fenêtre qu'en ligne (4.6) ; confirmer valide à l'heure du premier clic
  const askingRef = useRef(false)
  // Sortie posée par la page (`useSheetExit`) : retire l'entrée du bouton retour et remplace la fiche dans l'historique,
  // sinon le retour depuis l'accueil rouvrirait la fiche et sa fenêtre, sans fin (vu sur l'émulateur le 2026-12-30)
  const leaveHomeRef = useRef<(() => void) | null>(null)
  const leaveHome = () => (leaveHomeRef.current ?? goHome)()
  const confirmation = failure?.code === 'maintenance' ? failure.confirmation : undefined
  useEffect(() => {
    if (!confirmation || askingRef.current || !ready || userId === null) return
    askingRef.current = true
    void askMaintenanceConfirmation(confirmation as unknown as MaintenanceConfirmation, vehicle?.imat ?? '').then(async (confirmed) => {
      askingRef.current = false
      // Page quittée pendant la fenêtre (retour Android, notification) : rien n'est changé, elle se rouvrira
      if (!mountedRef.current) return
      // Retour du téléphone : « plus tard ». Seul « Modifier la saisie » annule « Terminer » ; l'heure du premier clic reste,
      // la fenêtre se rouvrira à la prochaine ouverture de la fiche (décision de Simon du 2026-12-30)
      if (confirmed === null) {
        leaveHome()
        return
      }
      if (!confirmed) {
        // Après 24 h, annuler la fin rendrait le contrôle impossible à envoyer : il reste terminé, en attente
        if (finishedTooLateToEdit) leaveHome()
        else await reopenFinished()
        return
      }
      const keys = confirmation.blocking_conditions.map((condition) => condition.key)
      const saved = await store.updateSheet(userId, sheetId, (current) =>
        current && { ...current, confirmedConditions: keys, failure: null, updatedAt: new Date().toISOString() }).catch(() => undefined)
      if (saved) setRecord(saved)
      void requestSync()
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [confirmation, ready])

  function goHome() {
    go({ to: '/garage' })
  }

  /** « Garder pour plus tard » : tout est écrit sur l'appareil, puis part ; réussit donc aussi hors ligne (5.6). */
  const saveAll = async (): Promise<SaveResult> => {
    if (busyRef.current) return 'failed'
    setStepError(null)
    setInvalidDamageIndex(null)
    const missing = missingDescription()
    if (missing) {
      await handleError(missing)
      setRecapView(false)
      setActiveStep(DAMAGES_STEP)
      return 'invalid'
    }
    if (!(await commitNow(viewRef.current))) return 'invalid'
    return 'saved'
  }

  // Fiche jamais ouverte ici, ou validée : l'écran de la 6.2 (« a besoin du réseau ») ; sinon la copie suffit
  const worksOffline = hasLocal && record?.refs != null

  return {
    sheet,
    vehicle,
    createdAt: sheet?.created_at ?? record?.createdAt,
    isLoading: (!ready || !config || (measurableLoading && !record)) && !loadFailed,
    loadFailed,
    notFound: errorStatus(queryResult.error) === 404 && !definitiveFailure && !(record && hasLocalChanges(record)),
    // Sans réseau et sans fiche ni copie : « Cette page a besoin du réseau » au lieu du chargement (story 6.2)
    waitingForNetwork: !record && isWaitingForNetwork(queryResult),
    worksOffline,
    reload,
    isExpired,
    isDone,
    config,
    measurableTasks,
    catalog,
    lastWear,
    moreRecentEntry,
    draft,
    setDraft,
    damages,
    setDamages,
    damageChoice,
    setDamageChoice,
    invalidDamageIndex,
    plannedTasks,
    addPlanned,
    updatePlanned,
    removePlanned,
    activeStep,
    viewStep,
    recapView,
    wearPage: currentWearPage,
    pageCount,
    resumedFromStep,
    saveState,
    stepError,
    failure,
    definitiveFailure,
    sessionEnded: sessionEnded && pendingSend,
    pendingSend,
    canValidate,
    isBusy,
    isOnline,
    missingAnswer: !recapView && unansweredBefore(activeStep + 1) !== null,
    goNext,
    goBack,
    retry,
    retrySend,
    dropLocal,
    forgetLocal,
    jumpToStep,
    validateSheet,
    finishSheet,
    reopenFinished,
    validationUnknown,
    finishedTooLateToEdit,
    finishedAt,
    localExpired,
    goHome,
    leaveHomeRef,
    saveAll,
  }
}
