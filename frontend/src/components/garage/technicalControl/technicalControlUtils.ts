import dayjs from 'dayjs'
import { TechnicalControl, TechnicalControlDefect, TechnicalControlRule, VehicleTechnicalControl } from '../../../types/garage'
import { CtImmobilizedReasonEnum, CtStatusEnum, DefectSeverityEnum } from '../../../types/schema.d'

/** Date au format JJ/MM/AAAA, « — » si absente. */
export const ctDate = (iso: string | null | undefined) => (iso ? dayjs(iso).format('DD/MM/YYYY') : '—')
const fullDate = ctDate

export const technicalControlRoute = (vehicleId: number, controlId: number) => `/vehicle/${vehicleId}/technical-control/${controlId}`
export const technicalControlCreateRoute = (vehicleId: number, counterVisitOf?: number) =>
  `/vehicle/${vehicleId}/technical-control/create${counterVisitOf ? `?counter_visit_of=${counterVisitOf}` : ''}`

/** « CT du 05/06/2026 » ou « Contre-visite du 04/07/2026 ». */
export const ctTitle = (control: Pick<TechnicalControl, 'kind' | 'date'>) =>
  `${control.kind === 'counter_visit' ? 'Contre-visite du' : 'CT du'} ${ctDate(control.date)}`

/** Taille d'un fichier en Ko ou Mo (virgule décimale). */
export const formatBytes = (size: number | null | undefined) =>
  size == null ? '' : size >= 1024 * 1024 ? `${(size / 1024 / 1024).toFixed(1).replace('.', ',')} Mo` : `${Math.max(1, Math.round(size / 1024))} Ko`

/** Taille maximale d'un PDF importé (le backend refuse au-delà). */
export const SCAN_PDF_MAX_BYTES = 2 * 1024 * 1024

type RuleLike = Pick<TechnicalControlRule, 'required' | 'periodicity_months'>

/** Ajoute des mois en ramenant le jour au dernier jour du mois (comme `add_months` du backend), puis retire un jour. */
function lastValidDay(dateIso: string, months: number): string {
  const [year, month, day] = dateIso.split('-').map(Number)
  const index = year * 12 + (month - 1) + months
  const targetYear = Math.floor(index / 12)
  const targetMonth = index % 12
  const daysInMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate()
  const target = new Date(Date.UTC(targetYear, targetMonth, Math.min(day, daysInMonth)))
  target.setUTCDate(target.getUTCDate() - 1)
  return target.toISOString().slice(0, 10)
}

/**
 * Date limite de validité proposée dans le formulaire : copie de `compute_ct_expiry` (garage/alerts.py), utilisée
 * **uniquement pour le pré-remplissage**. La périodicité vient de `ct_rules` (configuration), jamais en dur.
 */
/** Validité d'un CT favorable à moins de 6 mois du contrôle : impossible, le plus souvent une erreur de lecture du PV
 * (même seuil que l'API). */
export const expiryTooSoon = (expiry: string | null | undefined, date: string | null | undefined) =>
  !!expiry && !!date && dayjs(expiry).isBefore(dayjs(date).add(6, 'month'), 'day')

export function defaultCtExpiry({ kind, date, result, originalDate, rule }: {
  kind: string
  date: string | null | undefined
  result: string | null | undefined
  originalDate?: string | null
  rule: RuleLike | undefined
}): string | null {
  if (!date || !result) return null
  const base = kind === 'counter_visit' && originalDate ? originalDate : date
  if (result === 'favorable') {
    if (!rule || !rule.required || !rule.periodicity_months) return null
    return lastValidDay(base, rule.periodicity_months)
  }
  if (result === 'major_defects') return lastValidDay(base, 2)
  return date
}

const normalizePlate = (plate: string) => plate.toUpperCase().replace(/[\s-]/g, '')

/** Vrai si la plaque lue sur le PV ne correspond pas à celle du véhicule (réutilisé par la 4.2). */
export function platesDiffer(read: string | null | undefined, vehiclePlate: string): boolean {
  if (!read || !read.trim()) return false
  return normalizePlate(read) !== normalizePlate(vehiclePlate)
}

export const SEVERITY_ORDER: DefectSeverityEnum[] = [DefectSeverityEnum.critical, DefectSeverityEnum.major, DefectSeverityEnum.minor]
export const SEVERITY_WORDS: Record<DefectSeverityEnum, [string, string]> = {
  [DefectSeverityEnum.critical]: ['critique', 'critiques'],
  [DefectSeverityEnum.major]: ['majeure', 'majeures'],
  [DefectSeverityEnum.minor]: ['mineure', 'mineures'],
}
export const SEVERITY_COLOR: Record<DefectSeverityEnum, string> = {
  [DefectSeverityEnum.critical]: 'red',
  [DefectSeverityEnum.major]: 'orange',
  [DefectSeverityEnum.minor]: 'gray',
}

/** « 1 critique · 2 majeures · 3 mineures », ou « Aucune défaillance ». */
export function defectCountsLabel(counts: Record<'critical' | 'major' | 'minor', number>): string {
  const parts = SEVERITY_ORDER.filter((s) => counts[s] > 0).map((s) => `${counts[s]} ${SEVERITY_WORDS[s][counts[s] > 1 ? 1 : 0]}`)
  return parts.length ? parts.join(' · ') : 'Aucune défaillance'
}

export function sortDefectsBySeverity<T extends Pick<TechnicalControlDefect, 'severity'>>(defects: T[]): T[] {
  return [...defects].sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity))
}

type HistoryItem = Pick<TechnicalControl, 'id' | 'date'> & { original: Pick<TechnicalControl, 'id'> | null }

/**
 * Historique groupé : chaque contre-visite juste sous son CT d'origine (dans l'ordre chronologique), les groupes du plus
 * récent au plus ancien d'après leur dernier contrôle. Une contre-visite dont l'origine n'est pas chargée reste seule.
 */
export function groupCounterVisits<T extends HistoryItem>(controls: T[]): T[] {
  const byLatest = (a: T, b: T) => b.date.localeCompare(a.date) || b.id - a.id
  const loaded = new Set(controls.map((c) => c.id))
  const children = new Map<number, T[]>()
  for (const control of controls) {
    if (control.original && loaded.has(control.original.id)) {
      children.set(control.original.id, [...(children.get(control.original.id) ?? []), control])
    }
  }
  const groups = controls
    .filter((c) => !(c.original && loaded.has(c.original.id)))
    .map((head) => {
      const followers = (children.get(head.id) ?? []).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)
      return { latest: [head, ...followers].sort(byLatest)[0], items: [head, ...followers] }
    })
  return groups.sort((a, b) => byLatest(a.latest, b.latest)).flatMap((g) => g.items)
}

export type CtIconKey = 'certificate' | 'certificateOff' | 'alarm' | 'counterVisit' | 'immobilized'

export type CtStatusDisplay = {
  /** Couleur Mantine de la carte de statut et des badges. */
  color: 'teal' | 'orange' | 'red' | 'gray'
  icon: CtIconKey
  /** Valeur de la ligne « Contrôle technique : » des Informations. */
  info: string
  /** Orange ou rouge : valeur colorée, avec icône. */
  alert: boolean
  /** Titre et sous-titre de la carte de statut de l'onglet. */
  title: string
  sub: string
  /** Badge court de l'en-tête mobile (orange ou rouge seulement). */
  headerBadge: string | null
  /** Badge de la carte « Véhicule » du panneau d'intervention (rien si aucun CT ou non requis). */
  side: string | null
  /** Action proposée par la carte de statut. */
  cta: 'counter_visit' | 'add' | null
}

const shortDate = (iso: string | null | undefined) => (iso ? dayjs(iso).format('DD/MM') : '—')

/**
 * Explication courte du statut (info-bulle, revue epic 4) : le CT de référence, puis la date qui en découle.
 * Ex. « Dernier contrôle : contre-visite favorable du 30/04/2026 (CT d'origine du 24/04/2026). Valable jusqu'au 23/04/2028. »
 */
export function ctStatusExplanation(summary: VehicleTechnicalControl | null | undefined): string | null {
  if (!summary?.date || !summary.result) return null
  const what = summary.kind === 'counter_visit' ? 'contre-visite' : 'CT'
  const verdict = summary.result === 'favorable' ? 'favorable'
    : summary.result === 'major_defects' ? 'défavorable (défaillances majeures)' : 'défavorable (défaillances critiques)'
  const origin = summary.original_date ? ` (CT d'origine du ${fullDate(summary.original_date)})` : ''
  const first = `Dernier contrôle : ${what} ${verdict} du ${fullDate(summary.date)}${origin}.`
  if (summary.result !== 'favorable') {
    // Le délai de 2 mois part du CT d'origine pour une contre-visite défavorable (revue de code)
    const base = summary.original_date ? "le CT d'origine" : 'le contrôle'
    if (summary.immobilized_reason === 'counter_visit_overdue') {
      return `${first} Délai de contre-visite dépassé (limite le ${fullDate(summary.counter_visit_deadline)}, 2 mois après ${base}) : un nouveau CT complet est nécessaire.`
    }
    return `${first} Contre-visite à faire au plus tard le ${fullDate(summary.counter_visit_deadline)} (2 mois après ${base}).`
  }
  if (!summary.expiry_date) return first
  const source = summary.expiry_date_read ? 'date lue sur le PV' : 'calculée'
  return `${first} Valable jusqu'au ${fullDate(summary.expiry_date)} (${source}).`
}

/**
 * Statut du CT (calculé par le backend) → couleur, icône et libellés. Aucune comparaison de date ici :
 * le statut, la raison et les dates viennent de `vehicle.technical_control`.
 */
export function ctStatusDisplay(summary: VehicleTechnicalControl | null | undefined): CtStatusDisplay {
  const base = { headerBadge: null, side: null, cta: null, alert: false }
  if (!summary) {
    return { ...base, color: 'gray', icon: 'certificateOff', info: 'non renseigné', title: 'Aucun contrôle technique enregistré', sub: '' }
  }
  const expiry = summary.expiry_date
  const deadline = summary.counter_visit_deadline
  switch (summary.status) {
    case CtStatusEnum.valid:
      return {
        ...base, color: 'teal', icon: 'certificate', info: `valide jusqu'au ${fullDate(expiry)}`,
        title: `CT valide jusqu'au ${fullDate(expiry)}`, sub: 'Statut calculé à partir du dernier contrôle enregistré.',
        side: `Valide · ${fullDate(expiry)}`,
      }
    case CtStatusEnum.expiring_soon:
      return {
        ...base, color: 'orange', icon: 'alarm', alert: true, info: `expire le ${fullDate(expiry)}`,
        title: `Le CT expire le ${fullDate(expiry)}`, sub: 'Prenez rendez-vous au centre de contrôle.',
        headerBadge: `CT expire le ${shortDate(expiry)}`, side: `Expire le ${fullDate(expiry)}`,
      }
    case CtStatusEnum.counter_visit_pending:
      return {
        ...base, color: 'orange', icon: 'counterVisit', alert: true, info: `contre-visite avant le ${fullDate(deadline)}`,
        title: `Contre-visite avant le ${fullDate(deadline)}`,
        sub: `CT du ${fullDate(summary.date)} défavorable. Le véhicule ne repart pas en exploitation avant la contre-visite.`,
        headerBadge: `Contre-visite avant le ${shortDate(deadline)}`, side: `Contre-visite avant le ${fullDate(deadline)}`,
        cta: 'counter_visit',
      }
    case CtStatusEnum.not_required:
      return {
        ...base, color: 'gray', icon: 'certificateOff', info: 'non requis', title: 'CT non requis pour ce type de véhicule',
        sub: "Réglage modifiable dans l'administration (règles de contrôle technique).",
      }
    case CtStatusEnum.immobilized:
    default: {
      const reasons: Record<CtImmobilizedReasonEnum, { detail: string; sub: string; cta: 'counter_visit' | 'add' }> = {
        [CtImmobilizedReasonEnum.expired]: {
          detail: `CT expiré le ${fullDate(expiry)}`,
          sub: 'Le véhicule ne doit plus circuler. Un nouveau contrôle complet est nécessaire.', cta: 'add',
        },
        [CtImmobilizedReasonEnum.critical_defects]: {
          detail: `défaillances critiques (CT du ${fullDate(summary.date)})`,
          sub: `Interdit de circuler depuis le lendemain du contrôle. Contre-visite avant le ${fullDate(deadline)}.`, cta: 'counter_visit',
        },
        [CtImmobilizedReasonEnum.counter_visit_overdue]: {
          detail: `contre-visite non faite (limite le ${fullDate(deadline)})`,
          sub: 'Le délai de 2 mois est dépassé : un nouveau contrôle complet est nécessaire.', cta: 'add',
        },
      }
      const reason = reasons[summary.immobilized_reason ?? CtImmobilizedReasonEnum.expired]
      return {
        color: 'red', icon: 'immobilized', alert: true, info: `immobilisé — ${reason.detail}`,
        title: `Immobilisé — ${reason.detail}`, sub: reason.sub, headerBadge: 'CT · immobilisé', side: 'Immobilisé', cta: reason.cta,
      }
    }
  }
}
