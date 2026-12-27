import { IconClipboardCheck, IconTool } from '@tabler/icons-react'
import dayjs from 'dayjs'
import relativeTime from 'dayjs/plugin/relativeTime'
import 'dayjs/locale/fr'
import { INSPECTION_STEP_LABELS } from '../../../hooks/garage/inspectionStepperUtils'
import { humanizeFirstName } from '../../../constants'
import { PermissionType } from '../../../types/PermissionType'

dayjs.extend(relativeTime)

/** Les deux fiches que l'on démarre par le + (story 9.1). Pictogrammes alignés partout (D9). */
export type SheetKind = 'inspection' | 'intervention'

export const SHEET_KINDS = {
  inspection: {
    label: 'Contrôle',
    title: 'Nouveau contrôle',
    start: 'Commencer le contrôle',
    started: 'Contrôle commencé',
    kept: 'Contrôle gardé',
    keptHint: 'Reprenez-le avec le + ou depuis la fiche du véhicule.',
    alreadyStarted: 'Contrôle déjà commencé',
    the: 'le contrôle',
    deleted: 'Contrôle supprimé',
    gone: "Ce contrôle n'existe plus.",
    goneHint: 'Il a été supprimé.',
    validatedMeanwhile: 'Ce contrôle vient d\'être validé : il ne peut plus être supprimé.',
    of: 'de contrôle',
    offline: 'Hors ligne : un nouveau contrôle ne peut pas être créé tant que la connexion n\'est pas revenue.',
    Icon: IconClipboardCheck,
    color: 'var(--mantine-color-cyan-9)',
    mantineColor: 'cyan.9',
    tint: 'cyan.0',
    resource: 'garage/inspection',
    route: '/garage/inspection',
    permKey: 'garage.manage_inspection',
  },
  intervention: {
    label: 'Intervention',
    title: 'Nouvelle intervention',
    start: "Commencer l'intervention",
    started: 'Intervention commencée',
    kept: 'Intervention gardée',
    keptHint: 'Reprenez-la avec le + ou depuis la fiche du véhicule.',
    alreadyStarted: 'Intervention déjà commencée',
    the: "l'intervention",
    deleted: 'Intervention supprimée',
    gone: "Cette intervention n'existe plus.",
    goneHint: 'Elle a été supprimée.',
    validatedMeanwhile: 'Cette intervention vient d\'être validée : elle ne peut plus être supprimée.',
    of: "d'intervention",
    offline: 'Hors ligne : une nouvelle intervention ne peut pas être créée tant que la connexion n\'est pas revenue.',
    Icon: IconTool,
    color: '#a33b06',
    mantineColor: '#a33b06',
    tint: 'orange.0',
    resource: 'garage/intervention',
    route: '/garage/intervention',
    permKey: 'garage.manage_intervention',
  },
} as const satisfies Record<SheetKind, { permKey: PermissionType } & Record<string, unknown>>

/** Tuiles de la feuille du + : une par droit (R2, R3) ; aucune, pas de +. */
export const availableKinds = (isAuthorized: (perm: PermissionType) => boolean | undefined): SheetKind[] =>
  (['inspection', 'intervention'] as const).filter((kind) => !!isAuthorized(SHEET_KINDS[kind].permKey))

/** « étape 4 · Éclairage » */
export const inspectionStepLabel = (currentStep: number | undefined) => {
  const step = Math.min(Math.max(currentStep ?? 1, 1), INSPECTION_STEP_LABELS.length)
  return `étape ${step} · ${INSPECTION_STEP_LABELS[step - 1]}`
}

type OpenSheet = { created_at: string; current_step?: number; created_by?: { id?: number; first_name?: string } }

/** « Contrôle déjà commencé par Paul il y a 2 heures · étape 4 · Éclairage » (R8, R9) ; « par » seulement pour un collègue. */
export function alreadyStartedLabel(kind: SheetKind, sheet: OpenSheet, meId: number | undefined, now: dayjs.ConfigType = undefined) {
  const author = sheet.created_by && meId !== undefined && sheet.created_by.id !== meId ? ` par ${humanizeFirstName(sheet.created_by.first_name)}` : ''
  // Horloge du téléphone en retard : jamais « dans quelques secondes »
  const reference = dayjs(now)
  const created = dayjs(sheet.created_at)
  const since = (created.isAfter(reference) ? reference : created).locale('fr').from(reference)
  const step = kind === 'inspection' ? ` · ${inspectionStepLabel(sheet.current_step)}` : ''
  return `${SHEET_KINDS[kind].alreadyStarted}${author} ${since}${step}`
}
