/**
 * Pré-remplissage du formulaire du CT à partir d'une lecture du PV (story 4.2). Fonction PURE (testée par vitest).
 *
 * Règles : un champ déjà saisi par la personne (`touched`) n'est jamais écrasé (D6) ; un champ non lu reste tel quel ;
 * la date de validité suit la règle de la 4.1 après revue (D11) : lue et gardée pour un A si elle diffère du calcul,
 * toujours calculée pour S et R (l'écart est alors un signal de lecture à vérifier).
 */
import type { PvField, PvReading } from './pvParser'
import { defaultCtExpiry, expiryTooSoon } from './technicalControlUtils'

/** Champs du formulaire que la lecture peut remplir et marquer « à vérifier ». */
export type CtFormField = 'kind' | 'original' | 'date' | 'mileage' | 'result' | 'expiry_date' | 'plate' | 'center' | 'report_number' | 'defects'

export interface PrefillContext {
  touched: ReadonlySet<CtFormField>
  /** CT périodiques défavorables du véhicule (origines possibles d'une contre-visite), le plus récent d'abord. */
  origins: { id: number; date: string; report_number?: string | null }[]
  rule: { required?: boolean; periodicity_months?: number | null } | undefined
  /** Valeurs déjà dans le formulaire : elles priment sur le PV pour les champs que la personne a touchés. */
  current?: { kind?: string | null; date?: string | null; result?: string | null }
}

export interface PrefillDefect { severity: 'minor' | 'major' | 'critical'; label: string; code: string; signalement: boolean }

export interface Prefill {
  values: Partial<{
    kind: 'periodic' | 'counter_visit'
    originalId: number
    date: string
    mileage: number
    result: 'favorable' | 'major_defects' | 'critical_defects'
    manualExpiry: string
    plate: string
    center: string
    reportNumber: string
    defects: PrefillDefect[]
  }>
  /** Champs remplis par la lecture à faire vérifier. */
  toCheck: CtFormField[]
  /** Validité lue qui diffère du calcul : pour S et R, la date calculée s'impose et la date lue est signalée. */
  expiryNote: { read: string; computed: string | null; kept: boolean } | null
  /** Nombre de champs remplis par la lecture. */
  filled: number
}

const FIELD_OF: Partial<Record<PvField, CtFormField>> = {
  kind: 'kind', date: 'date', result: 'result', expiry_date: 'expiry_date', mileage: 'mileage', plate: 'plate',
  center: 'center', report_number: 'report_number',
}

export function buildPrefill(reading: PvReading, ctx: PrefillContext): Prefill {
  const { fields, confidence } = reading
  const values: Prefill['values'] = {}
  const toCheck = new Set<CtFormField>()
  const free = (field: CtFormField) => !ctx.touched.has(field)
  const mark = (pvField: PvField) => {
    const field = FIELD_OF[pvField]
    if (field && confidence[pvField] === 'check') toCheck.add(field)
  }

  if (fields.kind && free('kind')) { values.kind = fields.kind; mark('kind') }
  else if (fields.kind && ctx.touched.has('kind')) toCheck.add('kind')  // genre choisi avant la lecture : à confirmer
  if (fields.date && free('date')) { values.date = fields.date; mark('date') }
  if (fields.mileage !== null && free('mileage')) { values.mileage = fields.mileage; mark('mileage') }
  if (fields.result && free('result')) { values.result = fields.result; mark('result') }
  if (fields.plate && free('plate')) { values.plate = fields.plate; mark('plate') }
  if (fields.center && free('center')) { values.center = fields.center; mark('center') }
  if (fields.report_number && free('report_number')) { values.reportNumber = fields.report_number; mark('report_number') }

  // Valeurs effectives : celles de la personne pour un champ touché, sinon celles du PV
  const effective = (field: 'kind' | 'date' | 'result', read: string | null) =>
    (free(field) ? read : ctx.current?.[field] ?? read) ?? null

  // Contre-visite : CT d'origine désigné par le PV (n° ou date du CT défavorable), sinon le plus récent (4.1)
  const kind = effective('kind', fields.kind)
  if (kind === 'counter_visit' && free('original')) {
    if (!ctx.origins.length) {
      toCheck.add('kind')  // D12 : aucun CT d'origine possible, le genre lu est à confirmer
    } else {
      const match = reading.original && ctx.origins.find((o) =>
        (reading.original?.report_number && o.report_number === reading.original.report_number) || (reading.original?.date && o.date === reading.original.date))
      if (match) values.originalId = match.id
      else toCheck.add('original')
    }
  }

  // Date limite de validité (D11)
  let expiryNote: Prefill['expiryNote'] = null
  const result = effective('result', fields.result)
  const date = effective('date', fields.date)
  if (fields.expiry_date && free('expiry_date') && result && date) {
    const originalDate = ctx.origins.find((o) => o.id === values.originalId)?.date ?? (kind === 'counter_visit' ? ctx.origins[0]?.date : undefined)
    const computed = defaultCtExpiry({ kind: kind ?? 'periodic', date, result, originalDate, rule: ctx.rule })
    if (fields.expiry_date !== computed) {
      if (result === 'favorable' && expiryTooSoon(fields.expiry_date, date)) {
        // Incohérente pour un A : la date calculée est retenue, et le champ est à vérifier
        expiryNote = { read: fields.expiry_date, computed, kept: false }
        toCheck.add('expiry_date')
      } else if (result === 'favorable') {
        values.manualExpiry = fields.expiry_date
        expiryNote = { read: fields.expiry_date, computed, kept: true }
        mark('expiry_date')
      } else {
        expiryNote = { read: fields.expiry_date, computed, kept: false }
        toCheck.add('result')
        toCheck.add('date')
      }
    }
  }

  if (reading.defects.length && free('defects')) {
    values.defects = reading.defects.map((d) => ({ ...d, signalement: d.severity !== 'minor' }))
  }

  const filled = Object.entries(values).filter(([key]) => key !== 'defects' && key !== 'originalId').length
  return { values, toCheck: [...toCheck], expiryNote, filled }
}
