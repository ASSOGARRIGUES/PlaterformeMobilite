import {
  InspectionDamage,
  InspectionSheet,
  InspectionTask,
  LocalDamage,
  LocalTask,
  MaintenanceSummary,
  PatchInspectionPayload,
} from '../../types/garage'
import { TaskCatalogItem, newLocalId } from '../../components/garage/taskCardUtils'
import { catalogPeriodicityLabel } from '../../components/garage/periodicityUtils'

/** Les 7 étapes fixes du contrôle (index 0-based dans tout le code ; `current_step` côté API est 1-based). */
export const INSPECTION_STEP_LABELS = ['Kilométrage', 'Niveaux', 'Usure', 'Éclairage', 'Dégâts', 'Essai', 'À prévoir']
export const INSPECTION_STEP_COUNT = INSPECTION_STEP_LABELS.length
export const WEAR_STEP = 2

/**
 * Pagination de l'étape Usure : autant de cartes que possible par page sans défilement (spec UX, AC 14 de la 3.2).
 * `heights` = hauteur réelle de chaque carte (mesurée dans son état courant), `available` = hauteur utile de la zone,
 * `gap` = espace entre deux cartes. Rend le nombre de cartes de chaque page ; au moins une carte par page.
 * Aucune hauteur n'est supposée ici : si la carte change demain, la mesure change et la pagination suit.
 */
export function packWearPages(heights: number[], available: number, gap: number): number[] {
  const sizes: number[] = []
  let count = 0
  let used = 0
  for (const height of heights) {
    const needed = count === 0 ? height : used + gap + height
    if (count > 0 && needed > available) {
      sizes.push(count)
      count = 0
      used = 0
    }
    used = count === 0 ? height : used + gap + height
    count += 1
  }
  if (count > 0) sizes.push(count)
  return sizes
}

/** Réponse à l'étape Dégâts : « Aucun » n'est pas enregistré côté serveur (seule la liste des dégâts l'est). */
export type DamageChoice = 'none' | 'report' | null

/** Réponses des étapes « l'un ou l'autre » (Éclairage, Dégâts, Essai routier) : `null` tant qu'aucun choix n'est fait. */
export type RequiredAnswers = { lightsOk: boolean | null; damageChoice: DamageChoice; roadTestDone: boolean | null }

/**
 * Première étape à réponse obligatoire restée sans réponse avant `target` (exclue ; le récapitulatif vaut
 * INSPECTION_STEP_COUNT), ou null. Les Niveaux gardent « Non vérifié » ; l'Usure a sa propre règle (toutes mesurées).
 */
export function firstUnansweredStep(answers: RequiredAnswers, target: number): number | null {
  const missing: [number, boolean][] = [
    [3, answers.lightsOk === null],
    [4, answers.damageChoice === null],
    [5, answers.roadTestDone === null],
  ]
  return missing.find(([step, isMissing]) => step < target && isMissing)?.[0] ?? null
}

/** Saisies du garagiste sur les champs de la fiche elle-même (dégâts et « à prévoir » passent par des sous-ressources). */
export type InspectionDraft = {
  startMileage: number | null
  oil: boolean | null
  coolant: boolean | null
  washer: boolean | null
  /** id de tâche catalogue -> niveau 0-10 ; une tâche non mesurée est absente. */
  wear: Record<number, number>
  lightsOk: boolean | null
  lightsNotes: string
  roadTestDone: boolean | null
  roadTestNotes: string
}

export function emptyDraft(): InspectionDraft {
  return {
    startMileage: null,
    oil: null,
    coolant: null,
    washer: null,
    wear: {},
    lightsOk: null,
    lightsNotes: '',
    roadTestDone: null,
    roadTestNotes: '',
  }
}

export function draftFromSheet(sheet: InspectionSheet): InspectionDraft {
  return {
    startMileage: sheet.start_mileage ?? null,
    oil: sheet.oil_ok ?? null,
    coolant: sheet.coolant_ok ?? null,
    washer: sheet.washer_ok ?? null,
    wear: Object.fromEntries(sheet.wear_measurements.map((measurement) => [measurement.catalog_task, measurement.level])),
    lightsOk: sheet.lights_ok ?? null,
    lightsNotes: sheet.lights_notes ?? '',
    roadTestDone: sheet.road_test_done ?? null,
    roadTestNotes: sheet.road_test_notes ?? '',
  }
}

function sameWear(a: Record<number, number>, b: Record<number, number>): boolean {
  const keysA = Object.keys(a)
  return keysA.length === Object.keys(b).length && keysA.every((key) => a[Number(key)] === b[Number(key)])
}

/** Champs écrits quand on quitte chaque étape (index 0-based) ; les autres champs ne sont jamais renvoyés. */
function changedFields(step: number, draft: InspectionDraft, saved: InspectionDraft): PatchInspectionPayload {
  const patch: PatchInspectionPayload = {}
  if (step === 0 && draft.startMileage !== saved.startMileage && draft.startMileage != null) {
    patch.start_mileage = draft.startMileage
  }
  if (step === 1) {
    if (draft.oil !== saved.oil) patch.oil_ok = draft.oil
    if (draft.coolant !== saved.coolant) patch.coolant_ok = draft.coolant
    if (draft.washer !== saved.washer) patch.washer_ok = draft.washer
  }
  if (step === WEAR_STEP && !sameWear(draft.wear, saved.wear)) {
    // Remplacement complet côté API : toujours toute la liste mesurée, jamais la seule page affichée.
    patch.wear_measurements = Object.keys(draft.wear)
      .map(Number)
      .sort((a, b) => a - b)
      .map((catalogTask) => ({ catalog_task: catalogTask, level: draft.wear[catalogTask] }))
  }
  if (step === 3) {
    if (draft.lightsOk !== saved.lightsOk) patch.lights_ok = draft.lightsOk
    if (draft.lightsNotes !== saved.lightsNotes) patch.lights_notes = draft.lightsNotes
  }
  if (step === 5) {
    if (draft.roadTestDone !== saved.roadTestDone) patch.road_test_done = draft.roadTestDone
    if (draft.roadTestNotes !== saved.roadTestNotes) patch.road_test_notes = draft.roadTestNotes
  }
  return patch
}

/** PATCH minimal à l'envoi d'une étape : champs modifiés de l'étape quittée + `current_step` de l'étape cible. */
export function buildStepPatch(
  leavingStep: number,
  targetStep: number,
  draft: InspectionDraft,
  saved: InspectionDraft,
): PatchInspectionPayload {
  return { ...changedFields(leavingStep, draft, saved), current_step: targetStep + 1 }
}

/** Champs modifiés de toutes les étapes (« Garder pour plus tard ») ; vide si tout est enregistré. */
export function unsavedFields(draft: InspectionDraft, saved: InspectionDraft): PatchInspectionPayload {
  return Object.assign({}, ...INSPECTION_STEP_LABELS.map((_, step) => changedFields(step, draft, saved)))
}

/** Copie dans `saved` les champs de l'étape quittée une fois le PATCH accepté. */
export function markStepSaved(step: number, draft: InspectionDraft, saved: InspectionDraft): InspectionDraft {
  const fieldsByStep: Record<number, (keyof InspectionDraft)[]> = {
    0: ['startMileage'],
    1: ['oil', 'coolant', 'washer'],
    [WEAR_STEP]: ['wear'],
    3: ['lightsOk', 'lightsNotes'],
    5: ['roadTestDone', 'roadTestNotes'],
  }
  const next = { ...saved }
  const target = next as Record<string, unknown>
  ;(fieldsByStep[step] ?? []).forEach((key) => {
    target[key] = draft[key]
  })
  return next
}

/**
 * Découpe les tâches mesurables selon `pageSizes` (issu de `packWearPages`) ; aucune page pour 0 tâche.
 * Tant que la pagination n'est pas mesurée (ou ne couvre pas toutes les tâches), une tâche par page : jamais de défilement.
 */
export function chunkWearTasks<T>(tasks: T[], pageSizes: number[]): T[][] {
  const pages: T[][] = []
  let index = 0
  for (const size of pageSizes) {
    if (index >= tasks.length) break
    pages.push(tasks.slice(index, index + size))
    index += size
  }
  for (; index < tasks.length; index += 1) pages.push([tasks[index]])
  return pages
}

const FIELD_STEPS: Record<string, { step: number; label: string }> = {
  start_mileage: { step: 0, label: 'Kilométrage' },
  start_date: { step: 0, label: 'Date' },
  oil_ok: { step: 1, label: 'Huile' },
  coolant_ok: { step: 1, label: 'Refroidissement' },
  washer_ok: { step: 1, label: 'Lave-glace' },
  wear_measurements: { step: WEAR_STEP, label: 'Usure' },
  lights_ok: { step: 3, label: 'Éclairage' },
  lights_notes: { step: 3, label: 'Éclairage' },
  road_test_done: { step: 5, label: 'Essai routier' },
  road_test_notes: { step: 5, label: 'Essai routier' },
}

/** Étape (0-based) à rouvrir pour corriger un champ refusé par l'API ; null si le champ n'a pas d'étape propre. */
export function fieldErrorStep(field: string): number | null {
  return FIELD_STEPS[field]?.step ?? null
}

export type GroupedFieldError = { field: string; label: string | null; message: string; step: number | null }

export function groupFieldErrors(errors: { field: string; message: string }[]): GroupedFieldError[] {
  return errors.map(({ field, message }) => ({
    field,
    label: FIELD_STEPS[field]?.label ?? null,
    message,
    step: fieldErrorStep(field),
  }))
}

// ── Dégâts (étape 5) ─────────────────────────────────────────────────────────

export function localDamageFromApi(damage: InspectionDamage): LocalDamage {
  return {
    localId: newLocalId(),
    serverId: damage.id,
    description: damage.description,
    photos: damage.photos.map((photo) => photo.url),
    photoIds: damage.photos.map((photo) => photo.id),
  }
}

export function damageToCreatePayload(damage: LocalDamage): { description: string; photos: string[] } {
  return { description: damage.description, photos: damage.photos.filter((photo) => photo.startsWith('data:')) }
}

/** Diff minimal d'un dégât déjà enregistré : description, photos ajoutées (base64), photos retirées (par id). */
export function damageToUpdatePayload(
  current: LocalDamage,
  previous: LocalDamage,
): { description?: string; add_photos?: string[]; remove_photo_ids?: number[] } {
  const payload: { description?: string; add_photos?: string[]; remove_photo_ids?: number[] } = {}
  if (current.description !== previous.description) payload.description = current.description
  const addPhotos = current.photos.filter((photo) => photo.startsWith('data:') && !previous.photos.includes(photo))
  if (addPhotos.length) payload.add_photos = addPhotos
  const removeIds: number[] = []
  previous.photos.forEach((url, index) => {
    const id = previous.photoIds?.[index]
    if (!current.photos.includes(url) && id != null) removeIds.push(id)
  })
  if (removeIds.length) payload.remove_photo_ids = removeIds
  return payload
}

// ── Opérations à prévoir (étape 7) ───────────────────────────────────────────

/** Tâche « à prévoir » d'une fiche de contrôle : ni pièces, ni prix, ni usure (description et photos seulement). */
export function localPlannedTaskFromApi(task: InspectionTask, catalogById: Map<number, TaskCatalogItem>): LocalTask {
  const catalogItem = task.catalog_task != null ? catalogById.get(task.catalog_task) : undefined
  return {
    localId: newLocalId(),
    serverId: task.id,
    sheetId: task.sheet,
    catalogTaskId: task.catalog_task ?? undefined,
    // Tâche absente du catalogue chargé (archivée, autre type de véhicule) : nom renvoyé par l'API s'il existe
    name: task.catalog_task != null ? (catalogItem?.name || task.catalog_task_name || task.name || 'Tâche') : (task.name ?? ''),
    type: 'planned',
    periodicityLabel: catalogItem ? catalogPeriodicityLabel(catalogItem) : undefined,
    icon: catalogItem?.icon,
    isWearTask: false,
    description: task.description ?? '',
    parts: [],
    photos: task.photos.map((photo) => photo.url),
    photoIds: task.photos.map((photo) => photo.id),
  }
}

// ── Dernier relevé d'usure (carte « aérée » d'une tâche unique) ──────────────

/**
 * Dernière mesure par tâche : la mesure d'un contrôle quand elle prévaut (booléen `measure_prevails` de l'API,
 * la règle n'est pas recalculée), sinon l'état de la pièce posée à la dernière réalisation.
 */
export function lastWearByTask(summary: MaintenanceSummary | undefined): Record<number, { level: number; date: string | null }> {
  const result: Record<number, { level: number; date: string | null }> = {}
  summary?.tasks.forEach((task) => {
    const { last_measurement: measurement, last_realization: realization } = task
    if (task.measure_prevails && measurement) {
      result[task.catalog_task_id] = { level: measurement.level, date: measurement.date }
    } else if (realization?.wear_level != null) {
      result[task.catalog_task_id] = { level: realization.wear_level, date: realization.date }
    }
  })
  return result
}
