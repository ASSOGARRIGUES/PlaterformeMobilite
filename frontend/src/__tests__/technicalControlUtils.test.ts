import { describe, expect, it } from 'vitest'
import {
  ctStatusExplanation,
  ctStatusDisplay,
  defaultCtExpiry,
  defectCountsLabel,
  groupCounterVisits,
  platesDiffer,
  sortDefectsBySeverity,
} from '../components/garage/technicalControl/technicalControlUtils'
import { VehicleTechnicalControl } from '../types/garage'
import { CtImmobilizedReasonEnum, CtStatusEnum, DefectSeverityEnum } from '../types/schema.d'

const CAR = { vehicle_type: 'voiture', required: true, periodicity_months: 24 }

describe('defaultCtExpiry (copie de compute_ct_expiry, pré-remplissage seulement)', () => {
  it('favorable : la veille de la date + périodicité (service-public)', () => {
    expect(defaultCtExpiry({ kind: 'periodic', date: '2025-05-14', result: 'favorable', rule: CAR })).toBe('2027-05-13')
    expect(defaultCtExpiry({ kind: 'periodic', date: '2025-05-14', result: 'favorable', rule: { ...CAR, periodicity_months: 36 } })).toBe('2028-05-13')
  })
  it('défaillances majeures : 2 mois moins un jour ; critiques : le jour du contrôle', () => {
    expect(defaultCtExpiry({ kind: 'periodic', date: '2026-05-14', result: 'major_defects', rule: CAR })).toBe('2026-07-13')
    expect(defaultCtExpiry({ kind: 'periodic', date: '2026-05-14', result: 'critical_defects', rule: CAR })).toBe('2026-05-14')
  })
  it('contre-visite : à partir de la date du CT d’origine', () => {
    expect(defaultCtExpiry({ kind: 'counter_visit', date: '2026-07-04', result: 'favorable', originalDate: '2026-06-05', rule: CAR })).toBe('2028-06-04')
    expect(defaultCtExpiry({ kind: 'counter_visit', date: '2026-07-01', result: 'major_defects', originalDate: '2026-06-05', rule: CAR })).toBe('2026-08-04')
  })
  it('fin de mois et 29 février : le jour est ramené au dernier jour du mois', () => {
    expect(defaultCtExpiry({ kind: 'periodic', date: '2024-02-29', result: 'favorable', rule: CAR })).toBe('2026-02-27')
    expect(defaultCtExpiry({ kind: 'periodic', date: '2026-12-31', result: 'major_defects', rule: CAR })).toBe('2027-02-27')
  })
  it('pas de pré-remplissage sans règle, CT non requis, date ou résultat', () => {
    expect(defaultCtExpiry({ kind: 'periodic', date: '2025-05-14', result: 'favorable', rule: undefined })).toBeNull()
    expect(defaultCtExpiry({ kind: 'periodic', date: '2025-05-14', result: 'favorable', rule: { ...CAR, required: false } })).toBeNull()
    expect(defaultCtExpiry({ kind: 'periodic', date: null, result: 'favorable', rule: CAR })).toBeNull()
    expect(defaultCtExpiry({ kind: 'periodic', date: '2025-05-14', result: null, rule: CAR })).toBeNull()
  })
})

describe('platesDiffer', () => {
  it('compare sans espaces, tirets ni casse', () => {
    expect(platesDiffer('ab 123-cd', 'AB-123-CD')).toBe(false)
    expect(platesDiffer('XX-123-YY', 'AB-123-CD')).toBe(true)
  })
  it('une plaque lue vide ne diffère pas', () => {
    expect(platesDiffer('', 'AB-123-CD')).toBe(false)
    expect(platesDiffer(undefined, 'AB-123-CD')).toBe(false)
  })
})

describe('defectCountsLabel et tri', () => {
  it('libellé par gravité, du plus grave au moins grave', () => {
    expect(defectCountsLabel({ critical: 1, major: 2, minor: 3 })).toBe('1 critique · 2 majeures · 3 mineures')
    expect(defectCountsLabel({ critical: 0, major: 1, minor: 0 })).toBe('1 majeure')
    expect(defectCountsLabel({ critical: 0, major: 0, minor: 0 })).toBe('Aucune défaillance')
  })
  it('trie les défaillances par gravité', () => {
    const defects = [
      { id: 1, severity: DefectSeverityEnum.minor, label: 'a', code: '' },
      { id: 2, severity: DefectSeverityEnum.critical, label: 'b', code: '' },
      { id: 3, severity: DefectSeverityEnum.major, label: 'c', code: '' },
    ]
    expect(sortDefectsBySeverity(defects).map((d) => d.id)).toEqual([2, 3, 1])
  })
})

const summary = (status: CtStatusEnum, extra: Partial<VehicleTechnicalControl> = {}): VehicleTechnicalControl => ({
  id: 1, date: '2026-06-05', kind: null, result: null, expiry_date: '2027-03-12', status,
  immobilized_reason: null, counter_visit_deadline: null, ...extra,
} as VehicleTechnicalControl)

describe('ctStatusDisplay (aucune comparaison de date)', () => {
  it('aucun CT', () => {
    const d = ctStatusDisplay(null)
    expect(d.info).toBe('non renseigné')
    expect(d.alert).toBe(false)
    expect(d.side).toBeNull()
  })
  it('valide', () => {
    const d = ctStatusDisplay(summary(CtStatusEnum.valid))
    expect(d.info).toBe("valide jusqu'au 12/03/2027")
    expect(d.alert).toBe(false)
    expect(d.side).toBe('Valide · 12/03/2027')
    expect(d.headerBadge).toBeNull()
  })
  it('expire bientôt', () => {
    const d = ctStatusDisplay(summary(CtStatusEnum.expiring_soon))
    expect(d.info).toBe('expire le 12/03/2027')
    expect(d.color).toBe('orange')
    expect(d.headerBadge).toBe('CT expire le 12/03')
  })
  it('contre-visite en attente', () => {
    const d = ctStatusDisplay(summary(CtStatusEnum.counter_visit_pending, { counter_visit_deadline: '2026-08-04' }))
    expect(d.info).toBe('contre-visite avant le 04/08/2026')
    expect(d.cta).toBe('counter_visit')
    expect(d.headerBadge).toBe('Contre-visite avant le 04/08')
  })
  it('immobilisé, selon la raison', () => {
    const expired = ctStatusDisplay(summary(CtStatusEnum.immobilized, { immobilized_reason: CtImmobilizedReasonEnum.expired }))
    expect(expired.info).toBe('immobilisé — CT expiré le 12/03/2027')
    expect(expired.color).toBe('red')
    expect(expired.cta).toBe('add')
    const critical = ctStatusDisplay(summary(CtStatusEnum.immobilized, {
      immobilized_reason: CtImmobilizedReasonEnum.critical_defects, counter_visit_deadline: '2026-08-04',
    }))
    expect(critical.info).toBe('immobilisé — défaillances critiques (CT du 05/06/2026)')
    expect(critical.cta).toBe('counter_visit')
    const overdue = ctStatusDisplay(summary(CtStatusEnum.immobilized, {
      immobilized_reason: CtImmobilizedReasonEnum.counter_visit_overdue, counter_visit_deadline: '2026-08-04',
    }))
    expect(overdue.info).toBe('immobilisé — contre-visite non faite (limite le 04/08/2026)')
    expect(overdue.cta).toBe('add')
    expect(overdue.headerBadge).toBe('CT · immobilisé')
    expect(overdue.side).toBe('Immobilisé')
  })
  it('non requis', () => {
    const d = ctStatusDisplay(summary(CtStatusEnum.not_required))
    expect(d.info).toBe('non requis')
    expect(d.side).toBeNull()
  })
})

describe('groupCounterVisits (historique : contre-visite sous son CT d\'origine)', () => {
  const item = (id: number, date: string, original: number | null = null) => ({ id, date, original: original ? { id: original } : null })

  it('chaque contre-visite suit son CT d\'origine, groupes triés par leur dernier contrôle', () => {
    const controls = [item(4, '2026-12-06', 3), item(5, '2026-12-01'), item(3, '2026-11-20'), item(2, '2024-12-15')]
    expect(groupCounterVisits(controls).map((c) => c.id)).toEqual([3, 4, 5, 2])
  })
  it('plusieurs contre-visites : ordre chronologique sous l\'origine', () => {
    const controls = [item(3, '2026-07-01', 1), item(2, '2026-06-20', 1), item(1, '2026-06-05')]
    expect(groupCounterVisits(controls).map((c) => c.id)).toEqual([1, 2, 3])
  })
  it('origine non chargée : la contre-visite reste à sa place', () => {
    const controls = [item(9, '2026-07-01', 1), item(8, '2026-06-01')]
    expect(groupCounterVisits(controls).map((c) => c.id)).toEqual([9, 8])
  })
})

describe('ctStatusExplanation', () => {
  const summary = {
    id: 15, date: '2026-04-30', kind: 'counter_visit', result: 'favorable', expiry_date: '2028-04-23', status: 'valid',
    immobilized_reason: null, counter_visit_deadline: '2026-06-23', original_date: '2026-04-24', expiry_date_read: false,
  } as unknown as Parameters<typeof ctStatusExplanation>[0]
  it("explique une contre-visite favorable par son CT d'origine", () => {
    expect(ctStatusExplanation(summary)).toBe(
      "Dernier contrôle : contre-visite favorable du 30/04/2026 (CT d'origine du 24/04/2026). Valable jusqu'au 23/04/2028 (calculée).",
    )
  })
  it("contre-visite défavorable : délai compté depuis le CT d'origine, dépassement signalé", () => {
    const unfavorable = { ...summary, result: 'major_defects', expiry_date: null, status: 'counter_visit_pending' } as typeof summary
    expect(ctStatusExplanation(unfavorable)).toContain("au plus tard le 23/06/2026 (2 mois après le CT d'origine)")
    const overdue = { ...unfavorable, status: 'immobilized', immobilized_reason: 'counter_visit_overdue' } as typeof summary
    expect(ctStatusExplanation(overdue)).toContain('Délai de contre-visite dépassé (limite le 23/06/2026')
    expect(ctStatusExplanation(overdue)).toContain('un nouveau CT complet est nécessaire')
  })
  it('rien sans CT', () => {
    expect(ctStatusExplanation(null)).toBeNull()
  })
})
