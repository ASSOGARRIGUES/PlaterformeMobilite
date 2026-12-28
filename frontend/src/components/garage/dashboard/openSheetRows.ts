import dayjs from 'dayjs'
import relativeTime from 'dayjs/plugin/relativeTime'
import 'dayjs/locale/fr'
import { hasLocalChanges } from '../../../offline/plan'
import { OfflineSheet, SyncFailure } from '../../../offline/types'
import { INSPECTION_STEP_COUNT } from '../../../hooks/garage/inspectionStepperUtils'

dayjs.extend(relativeTime)

export type OpenSheetRow = {
  key: string
  kind: 'inspection' | 'intervention'
  id: number
  imat: string
  text: string
  tone: 'attention' | 'waiting' | 'normal'
  /** Ordre de l'accueil (story 6.1, AC 10) : attention requise, terminé en attente, commencé ; interventions ensuite. */
  rank: number
  since: string
}

type ServerSheet = { id: number; created_at: string; current_step?: number | null; vehicle: { imat: string } }

/** Pourquoi la fiche attend : jamais « Refusé » seul. */
const FAILURE_TEXT: Record<SyncFailure['code'], string> = {
  invalid: 'une valeur à corriger',
  refused: "envoi refusé, à voir",
  sheet_validated: 'déjà validé sur un autre appareil',
  sheet_expired: 'expiré, saisies sur le téléphone',
  sheet_deleted: 'supprimé par un collègue',
  maintenance: 'maintenance à confirmer',
}

const stepText = (step: number | null | undefined) =>
  `étape ${Math.min(Math.max(step ?? 1, 1), INSPECTION_STEP_COUNT)} sur ${INSPECTION_STEP_COUNT}`

/**
 * Lignes du bloc « Fiches en cours » : contrôles gardés sur le téléphone et ouverts sur le serveur, interventions ouvertes.
 * Une fiche présente aux deux endroits n'apparaît qu'une fois (la copie du téléphone en dit plus). Une copie sans rien en
 * attente, absente de la liste du serveur une fois celle-ci lue, est une fiche validée ou supprimée ailleurs : masquée.
 */
export function openSheetRows(
  local: OfflineSheet[],
  inspections: ServerSheet[] | undefined,
  interventions: ServerSheet[] | undefined,
): OpenSheetRow[] {
  const rows: OpenSheetRow[] = []
  const serverIds = inspections ? new Set(inspections.map((sheet) => sheet.id)) : null
  const localIds = new Set<number>()
  local.forEach((sheet) => {
    const drained = !hasLocalChanges(sheet)
    if (drained && !sheet.finishedAt && serverIds && !serverIds.has(sheet.id)) return
    localIds.add(sheet.id)
    const base = { key: `inspection-${sheet.id}`, kind: 'inspection' as const, id: sheet.id, imat: sheet.refs.vehicle.imat, since: sheet.createdAt }
    if (sheet.failure) rows.push({ ...base, text: `Contrôle · ${FAILURE_TEXT[sheet.failure.code]}`, tone: 'attention', rank: 0 })
    else if (sheet.finishedAt) rows.push({ ...base, text: 'Contrôle terminé · attend le réseau', tone: 'waiting', rank: 1 })
    else rows.push({
      ...base,
      text: `Contrôle commencé · ${stepText(sheet.draft.currentStep)}${drained ? '' : ' · pas encore envoyé'}`,
      tone: drained ? 'normal' : 'waiting',
      rank: 2,
    })
  })
  inspections?.forEach((sheet) => {
    if (localIds.has(sheet.id)) return
    rows.push({
      key: `inspection-${sheet.id}`, kind: 'inspection', id: sheet.id, imat: sheet.vehicle.imat, since: sheet.created_at,
      text: `Contrôle commencé · ${stepText(sheet.current_step)}`, tone: 'normal', rank: 2,
    })
  })
  interventions?.forEach((sheet) => {
    rows.push({
      key: `intervention-${sheet.id}`, kind: 'intervention', id: sheet.id, imat: sheet.vehicle.imat, since: sheet.created_at,
      text: `Intervention · ouverte ${dayjs(sheet.created_at).locale('fr').fromNow()}`, tone: 'normal', rank: 3,
    })
  })
  // Même rang : la plus récente d'abord
  return rows.sort((a, b) => a.rank - b.rank || b.since.localeCompare(a.since))
}
