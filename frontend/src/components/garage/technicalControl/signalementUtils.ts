import { DefectSeverityEnum } from '../../../types/schema.d'

/** Signalement déjà enregistré d'une défaillance : il ne change plus (on l'écarte depuis l'onglet Entretien). */
export interface SavedSignalement {
  id: number
  catalogTaskId: number | null
  name: string
  dismissedAt?: string | null
}

/** Partie « signalements » d'une défaillance dans le formulaire de CT (story 4.2). */
export interface SignalementDefect {
  key: number
  severity: DefectSeverityEnum
  label: string
  code?: string
  /** Case « Créer des signalements » : cochée par défaut pour une majeure ou une critique nouvelle. */
  signalement: boolean
  /** Nouvelles tâches du catalogue (un signalement par tâche). */
  taskIds: number[]
  /** Signalement libre : choix explicite, avec le nom de la tâche à saisir. */
  free: boolean
  freeName: string
  saved: SavedSignalement[]
  /** Date du CT d'origine quand la défaillance y est déjà signalée et encore ouverte (contre-visite). */
  alreadySignaledOn?: string | null
}

export const NEW_SIGNALEMENT = { signalement: false, taskIds: [] as number[], free: false, freeName: '', saved: [] as SavedSignalement[] }

const eligible = (d: SignalementDefect) => d.severity !== DefectSeverityEnum.minor

/** Défaillance cochée sans tâche ni signalement libre nommé : l'enregistrement est refusé. */
export function signalementError(d: SignalementDefect): string | null {
  if (!eligible(d) || !d.signalement) return null
  if (d.free && !d.freeName.trim()) return 'Nommez la tâche du signalement libre.'
  if (d.taskIds.length === 0 && !d.free && d.saved.length === 0) {
    return 'Choisissez au moins une tâche du catalogue, ou ajoutez un signalement libre.'
  }
  return null
}

/** Signalements envoyés à l'API : les enregistrés (par id), puis les nouveaux. */
export function signalementsPayload(d: SignalementDefect): { id?: number; catalog_task?: number; name?: string }[] {
  const kept = d.saved.map((s) => ({ id: s.id }))
  if (!eligible(d) || !d.signalement) return kept
  const tasks = d.taskIds.map((id) => ({ catalog_task: id }))
  const free = d.free && d.freeName.trim() ? [{ name: d.freeName.trim() }] : []
  return [...kept, ...tasks, ...free]
}

/** Clé de rapprochement d'une défaillance entre un CT et sa contre-visite : le code, sinon le libellé. */
export const defectMatchKey = (d: { code?: string | null; label: string }) =>
  (d.code?.trim() || d.label).trim().toLowerCase().replace(/\s+/g, ' ')
