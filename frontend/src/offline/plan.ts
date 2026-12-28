/**
 * Prochaine requête d'une fiche gardée sur l'appareil (story 6.1) : on compare « ce que je veux » (`wanted`) à « ce que
 * le serveur a confirmé » (`synced`). Pas de journal de requêtes : corriger un kilométrage refusé revient à changer la
 * valeur, et deux modifications d'un même champ partent en une seule. Fonctions pures, sans React ni réseau.
 */
import { InspectionDraft, OfflineItem, OfflinePhoto, OfflineSheet, PlannedRequest, RequestKind, SheetState, SyncOp } from './types'

/** Champs de la fiche et leur nom côté API (l'heure de saisie est rangée sous ce nom). */
export const API_FIELDS: Record<Exclude<keyof InspectionDraft, 'wear'>, string> = {
  startMileage: 'start_mileage',
  oil: 'oil_ok',
  coolant: 'coolant_ok',
  washer: 'washer_ok',
  lightsOk: 'lights_ok',
  lightsNotes: 'lights_notes',
  roadTestDone: 'road_test_done',
  roadTestNotes: 'road_test_notes',
}
export const WEAR_FIELD = 'wear_measurements'
export const STEP_FIELD = 'current_step'

/** Clé de `writtenAt` pour le texte d'un dégât ou d'une opération. */
export const itemWrittenKey = (kind: RequestKind, localId: string) => `${kind}:${localId}`

function sameWear(a: Record<number, number>, b: Record<number, number>): boolean {
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((key) => a[Number(key)] === b[Number(key)])
}

export function wearPayload(wear: Record<number, number>) {
  return Object.keys(wear)
    .map(Number)
    .sort((a, b) => a - b)
    .map((catalogTask) => ({ catalog_task: catalogTask, level: wear[catalogTask] }))
}

/** Champs de la fiche qui diffèrent, au format de l'API. Un kilométrage effacé ne part pas (l'API le refuserait). */
export function fieldsPatch(wanted: SheetState, synced: SheetState): Record<string, unknown> {
  const patch: Record<string, unknown> = {}
  ;(Object.keys(API_FIELDS) as (keyof typeof API_FIELDS)[]).forEach((key) => {
    const value = wanted.fields[key]
    if (value === synced.fields[key]) return
    if (key === 'startMileage' && value == null) return
    patch[API_FIELDS[key]] = value
  })
  if (!sameWear(wanted.fields.wear, synced.fields.wear)) patch[WEAR_FIELD] = wearPayload(wanted.fields.wear)
  if (Object.keys(patch).length || wanted.currentStep !== synced.currentStep) patch[STEP_FIELD] = wanted.currentStep
  return patch
}

/** Dégâts voulus : aucun si « Aucun dégât ». */
const wantedItems = (state: SheetState, kind: RequestKind) =>
  kind === 'damage' ? (state.damageChoice === 'none' ? [] : state.damages) : state.tasks
const syncedItems = (state: SheetState, kind: RequestKind) => (kind === 'damage' ? state.damages : state.tasks)

/** Photo déjà reçue par le serveur : son identifiant, ou sa clé, est dans la version confirmée. */
const photoOnServer = (photo: OfflinePhoto, synced: OfflineItem) =>
  synced.photos.some((known) => (photo.id != null && known.id === photo.id) || known.key === photo.key)

/** Texte qui peut partir : une description vide serait refusée (dégât) ; elle attend sur l'appareil. */
const textReady = (kind: RequestKind, item: OfflineItem) => kind === 'task' || item.description.trim() !== ''

function itemRequest(sheet: OfflineSheet, kind: RequestKind): PlannedRequest | null {
  const base = `garage/inspection/${sheet.id}/${kind === 'damage' ? 'damages' : 'tasks'}/`
  const wanted = wantedItems(sheet.wanted, kind)
  const synced = syncedItems(sheet.synced, kind)
  const written = (item: OfflineItem) => sheet.writtenAt[itemWrittenKey(kind, item.localId)] ?? sheet.updatedAt
  const textField = kind === 'damage' ? 'description' : 'description'

  // Supprimés
  const removed = synced.find((item) => item.serverId != null && !wanted.some((w) => w.localId === item.localId))
  if (removed) {
    return { method: 'DELETE', path: `${base}${removed.serverId}/`, op: { type: 'delete', kind, localId: removed.localId } }
  }
  // Créés (texte seulement ; les photos suivent une par une)
  const created = wanted.find((item) => !synced.some((s) => s.localId === item.localId) && textReady(kind, item))
  if (created) {
    const body: Record<string, unknown> =
      kind === 'damage'
        ? { description: created.description }
        : created.catalogTaskId
          ? { catalog_task: created.catalogTaskId, ...(created.description ? { description: created.description } : {}) }
          : { name: created.name ?? '', ...(created.description ? { description: created.description } : {}) }
    body.written_at = { description: written(created), name: written(created) }
    return { method: 'POST', path: base, body, op: { type: 'create', kind, localId: created.localId } }
  }
  for (const item of wanted) {
    const known = synced.find((s) => s.localId === item.localId)
    if (!known || known.serverId == null) continue
    const path = `${base}${known.serverId}/`
    // Textes
    const fields: Record<string, unknown> = {}
    if (textReady(kind, item) && item.description !== known.description) fields[textField] = item.description
    if (kind === 'task' && !item.catalogTaskId && (item.name ?? '') !== (known.name ?? '') && (item.name ?? '').trim()) fields.name = item.name
    if (Object.keys(fields).length) {
      const at = written(item)
      return {
        method: 'PATCH', path,
        body: { ...fields, written_at: Object.fromEntries(Object.keys(fields).map((field) => [field, at])) },
        op: { type: 'update', kind, localId: item.localId, fields: Object.keys(fields) },
      }
    }
    // Photos retirées (en une fois), puis ajoutées (une par requête : petites requêtes en réseau faible, loin de la
    // limite de nginx ; l'identifiant de la nouvelle photo est celui de la réponse qui n'était pas connu)
    const gone = known.photos.filter((photo) => !item.photos.some((p) => (p.id != null && p.id === photo.id) || p.key === photo.key))
    const goneIds = gone.map((photo) => photo.id).filter((id): id is number => id != null)
    if (goneIds.length) {
      return { method: 'PATCH', path, body: { remove_photo_ids: goneIds }, op: { type: 'removePhotos', kind, localId: item.localId, ids: goneIds } }
    }
    const added = item.photos.find((photo) => !photoOnServer(photo, known) && photo.src)
    if (added) {
      return {
        method: 'PATCH', path, body: { add_photos: [added.src] }, photo: true,
        op: { type: 'addPhoto', kind, localId: item.localId, key: added.key, knownIds: known.photos.map((p) => p.id).filter((id): id is number => id != null) },
      }
    }
  }
  return null
}

/** Prochaine requête de la fiche, ou null quand tout est envoyé. Ordre : champs ; dégâts ; opérations. */
export function nextRequest(sheet: OfflineSheet): PlannedRequest | null {
  const patch = fieldsPatch(sheet.wanted, sheet.synced)
  if (Object.keys(patch).length) {
    const written = Object.fromEntries(Object.keys(patch).map((field) => [field, sheet.writtenAt[field] ?? sheet.updatedAt]))
    return {
      method: 'PATCH',
      path: `garage/inspection/${sheet.id}/`,
      body: { ...patch, written_at: written },
      op: { type: 'fields', fields: Object.keys(patch) },
    }
  }
  const item = itemRequest(sheet, 'damage') ?? itemRequest(sheet, 'task')
  if (item) return item
  // Contrôle terminé (PR 2) : la validation part en dernier, avec la maintenance confirmée s'il y a lieu (D8)
  if (sheet.finishedAt) {
    return {
      method: 'POST',
      path: `garage/inspection/${sheet.id}/validate/`,
      body: sheet.confirmedConditions ? { confirmed_conditions: sheet.confirmedConditions } : {},
      op: { type: 'validate' },
    }
  }
  return null
}

/** Rien à envoyer, rien en vol, aucun refus : « Enregistré ». */
export function isDrained(sheet: OfflineSheet): boolean {
  return !sheet.inflight && !sheet.failure && nextRequest(sheet) === null
}

const samePhotos = (a: OfflinePhoto[], b: OfflinePhoto[]) =>
  a.length === b.length && a.every((photo) => b.some((other) => (photo.id != null && other.id === photo.id) || other.key === photo.key))

const sameItems = (a: OfflineItem[], b: OfflineItem[]) =>
  a.length === b.length && a.every((item) => {
    const other = b.find((candidate) => candidate.localId === item.localId)
    return !!other && other.description === item.description && (other.catalogTaskId ?? null) === (item.catalogTaskId ?? null)
      && (other.name ?? '') === (item.name ?? '') && samePhotos(item.photos, other.photos)
  })

/**
 * L'écran gardé (`draft`) diffère de ce que le serveur a confirmé : frappe pas encore validée par « Suivant », ou dégât
 * sans description (jamais envoyé). La copie du téléphone doit alors gagner à la réouverture (AC 4). L'étape et la
 * réponse « Aucun dégât » ne comptent pas : sinon toute copie gagnerait.
 */
export function draftDiffers(sheet: OfflineSheet): boolean {
  const { draft, synced } = sheet
  const fields = (Object.keys(API_FIELDS) as (keyof typeof API_FIELDS)[]).some((key) => draft.fields[key] !== synced.fields[key])
  if (fields || !sameWear(draft.fields.wear, synced.fields.wear)) return true
  if (draft.damageChoice !== 'none' && !sameItems(draft.damages, synced.damages)) return true
  return !sameItems(draft.tasks, synced.tasks)
}

/** Quelque chose sur le téléphone n'est pas sur le serveur : envoi en attente, refus, ou saisie pas encore partie. */
export const hasLocalChanges = (sheet: OfflineSheet) => !isDrained(sheet) || draftDiffers(sheet)

// ── Réponses ───────────────────────────────────────────────────────────────

type ApiPhoto = { id: number }
type ApiItem = { id: number; description?: string; name?: string; photos?: ApiPhoto[]; ignored_fields?: string[] }
type ApiSheet = Record<string, unknown> & { ignored_fields?: string[] }

/** Valeur de l'API (fiche complète) pour un champ ignoré (D5), au format de `InspectionDraft`. */
function draftValue(api: ApiSheet, field: string): [keyof InspectionDraft, unknown] | null {
  if (field === WEAR_FIELD) {
    const list = (api.wear_measurements as { catalog_task: number; level: number }[] | undefined) ?? []
    return ['wear', Object.fromEntries(list.map((m) => [m.catalog_task, m.level]))]
  }
  const key = (Object.keys(API_FIELDS) as (keyof typeof API_FIELDS)[]).find((k) => API_FIELDS[k] === field)
  if (!key) return null
  const value = api[field]
  return [key, key === 'lightsNotes' || key === 'roadTestNotes' ? (value ?? '') : (value ?? null)]
}

const mapItems = (state: SheetState, kind: RequestKind, fn: (items: OfflineItem[]) => OfflineItem[]): SheetState =>
  kind === 'damage' ? { ...state, damages: fn(state.damages) } : { ...state, tasks: fn(state.tasks) }
const mapItem = (state: SheetState, kind: RequestKind, localId: string, fn: (item: OfflineItem) => OfflineItem) =>
  mapItems(state, kind, (items) => items.map((item) => (item.localId === localId ? fn(item) : item)))

/** Champ retouché depuis l'envoi : la valeur du serveur ne le remplace pas. */
const retouchedSince = (sheet: OfflineSheet, key: string, sentAt: string | undefined) =>
  sentAt !== undefined && sheet.writtenAt[key] !== undefined && sheet.writtenAt[key] > sentAt

/**
 * Reporte une réponse réussie dans `synced`, et les identifiants (et les valeurs gardées par le serveur, D5) dans
 * `wanted` et `draft`, par `localId`, sans remplacer les textes tapés pendant l'envoi.
 */
export function applySuccess(sheet: OfflineSheet, request: PlannedRequest, status: number, data: unknown): OfflineSheet {
  const op: SyncOp = request.op
  // La validation se traite dans l'envoi (copie effacée, ou confirmation demandée)
  if (op.type === 'validate') return sheet
  const body = request.body ?? {}
  const sentAt = body.written_at as Record<string, string> | undefined
  let { synced, wanted, draft } = sheet
  if (op.type === 'fields') {
    const api = (data ?? {}) as ApiSheet
    const ignored = new Set(api.ignored_fields ?? [])
    const fields = { ...synced.fields }
    let wantedFields = wanted.fields
    let draftFields = draft.fields
    for (const field of op.fields) {
      if (field === STEP_FIELD) continue
      const sent = field === WEAR_FIELD ? ['wear', wanted.fields.wear] as const : null
      if (ignored.has(field)) {
        const server = draftValue(api, field)
        if (!server) continue
        const [key, value] = server
        ;(fields as Record<string, unknown>)[key] = value
        if (!retouchedSince(sheet, field, sentAt?.[field])) {
          wantedFields = { ...wantedFields, [key]: value }
          draftFields = { ...draftFields, [key]: value }
        }
        continue
      }
      if (sent) {
        const list = body[WEAR_FIELD] as { catalog_task: number; level: number }[]
        fields.wear = Object.fromEntries(list.map((m) => [m.catalog_task, m.level]))
        continue
      }
      const key = (Object.keys(API_FIELDS) as (keyof typeof API_FIELDS)[]).find((k) => API_FIELDS[k] === field)
      if (key) (fields as Record<string, unknown>)[key] = body[field]
    }
    synced = { ...synced, fields, currentStep: typeof body[STEP_FIELD] === 'number' ? (body[STEP_FIELD] as number) : synced.currentStep }
    wanted = { ...wanted, fields: wantedFields }
    draft = { ...draft, fields: draftFields }
    return { ...sheet, synced, wanted, draft }
  }
  const item = (data ?? {}) as ApiItem
  if (op.type === 'delete') {
    synced = mapItems(synced, op.kind, (items) => items.filter((i) => i.localId !== op.localId))
    return { ...sheet, synced }
  }
  if (op.type === 'create') {
    const source = wantedItems(wanted, op.kind).find((i) => i.localId === op.localId) ?? draftItem(sheet, op.kind, op.localId)
    const created: OfflineItem = {
      localId: op.localId,
      serverId: item.id,
      description: (body.description as string | undefined) ?? '',
      photos: [],
      ...(op.kind === 'task' ? { catalogTaskId: (body.catalog_task as number | undefined) ?? source?.catalogTaskId ?? null, name: (body.name as string | undefined) ?? source?.name } : {}),
    }
    // Toujours dans `synced`, même si l'utilisateur l'a retiré entre-temps : la différence suivante le supprimera
    synced = mapItems(synced, op.kind, (items) => [...items.filter((i) => i.localId !== op.localId), created])
    // Photos sans données (déjà sur le serveur) d'un objet recréé : elles sont parties avec l'ancien, jamais renvoyables.
    // Les garder laisserait la fiche « en attente » sans fin (revue de code).
    const withId = (i: OfflineItem) => ({ ...i, serverId: item.id, photos: i.photos.filter((p) => p.src) })
    return { ...sheet, synced, wanted: mapItem(wanted, op.kind, op.localId, withId), draft: mapItem(draft, op.kind, op.localId, withId) }
  }
  if (op.type === 'update') {
    const ignored = new Set(item.ignored_fields ?? [])
    const serverText: Partial<OfflineItem> = {}
    const sentText: Partial<OfflineItem> = {}
    for (const field of op.fields) {
      const value = (ignored.has(field) ? item[field as 'description' | 'name'] : body[field]) as string | undefined
      if (ignored.has(field)) serverText[field as 'description'] = value ?? ''
      else sentText[field as 'description'] = value ?? ''
    }
    synced = mapItem(synced, op.kind, op.localId, (i) => ({ ...i, ...sentText, ...serverText }))
    const key = itemWrittenKey(op.kind, op.localId)
    if (Object.keys(serverText).length && !retouchedSince(sheet, key, sentAt?.description ?? sentAt?.name)) {
      wanted = mapItem(wanted, op.kind, op.localId, (i) => ({ ...i, ...serverText }))
      draft = mapItem(draft, op.kind, op.localId, (i) => ({ ...i, ...serverText }))
    }
    return { ...sheet, synced, wanted, draft }
  }
  if (op.type === 'removePhotos') {
    synced = mapItem(synced, op.kind, op.localId, (i) => ({ ...i, photos: i.photos.filter((p) => p.id == null || !op.ids.includes(p.id)) }))
    return { ...sheet, synced }
  }
  // addPhoto : l'identifiant nouveau est celui qui n'était pas connu
  const ids = (item.photos ?? []).map((p) => p.id)
  const newId = ids.find((id) => !op.knownIds.includes(id)) ?? null
  const confirmed: OfflinePhoto = { id: newId, key: op.key, src: null }
  synced = mapItem(synced, op.kind, op.localId, (i) => ({ ...i, photos: [...i.photos.filter((p) => p.key !== op.key), confirmed] }))
  // Les données de la photo quittent la base : elle est sur le serveur
  const settle = (i: OfflineItem) => ({ ...i, photos: i.photos.map((p) => (p.key === op.key ? { ...p, id: newId, src: null } : p)) })
  return { ...sheet, synced, wanted: mapItem(wanted, op.kind, op.localId, settle), draft: mapItem(draft, op.kind, op.localId, settle) }
}

function draftItem(sheet: OfflineSheet, kind: RequestKind, localId: string) {
  return (kind === 'damage' ? sheet.draft.damages : sheet.draft.tasks).find((i) => i.localId === localId)
}

/** 404 sur un dégât ou une opération déjà supprimés : la suppression est faite. */
export function applyItemGone(sheet: OfflineSheet, request: PlannedRequest): OfflineSheet {
  const op = request.op
  if (op.type === 'fields' || op.type === 'validate') return sheet
  return { ...sheet, synced: mapItems(sheet.synced, op.kind, (items) => items.filter((i) => i.localId !== op.localId)) }
}

// ── Empreinte des photos ───────────────────────────────────────────────────

const keys = new Map<string, string>()

/** Clé stable d'une photo prise ici (FNV-1a sur les données) ; mise en cache, les données font plusieurs centaines de Ko. */
export function photoKey(src: string): string {
  const cached = keys.get(src)
  if (cached) return cached
  let hash = 0x811c9dc5
  for (let i = 0; i < src.length; i += 1) {
    hash ^= src.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  const key = `h:${src.length}:${(hash >>> 0).toString(16)}`
  if (keys.size > 200) keys.clear()
  keys.set(src, key)
  return key
}

export const serverPhotoKey = (id: number) => `id:${id}`
