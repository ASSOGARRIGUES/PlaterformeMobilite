import { describe, expect, it } from 'vitest'
import { buildPrefill, type CtFormField } from '../components/garage/technicalControl/pvPrefill'
import type { PvReading } from '../components/garage/technicalControl/pvParser'

const RULE = { required: true, periodicity_months: 24 }

function reading(patch: Partial<PvReading['fields']> = {}, extra: Partial<PvReading> = {}): PvReading {
  const fields = {
    kind: 'periodic', date: '2026-04-24', result: 'major_defects', expiry_date: '2026-06-23', mileage: 108250,
    plate: 'AB-123-CD', center: 'CENTRE', report_number: '26073303', ...patch,
  } as PvReading['fields']
  const confidence = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== null).map(([k]) => [k, 'ok']))
  return { fields, defects: [], original: null, confidence, warnings: [], readCount: 8, ...extra }
}
const ctx = (touched: CtFormField[] = [], origins: { id: number; date: string; report_number?: string }[] = []) =>
  ({ touched: new Set(touched), origins, rule: RULE })

describe('buildPrefill', () => {
  it('remplit les champs lus, sans rien marquer quand la lecture est sûre', () => {
    const p = buildPrefill(reading(), ctx())
    expect(p.values).toMatchObject({ kind: 'periodic', date: '2026-04-24', result: 'major_defects', mileage: 108250, plate: 'AB-123-CD', reportNumber: '26073303' })
    expect(p.toCheck).toEqual([])
    expect(p.expiryNote).toBeNull()  // S : 23/06/2026 = calcul
    expect(p.filled).toBe(7)
  })

  it("n'écrase jamais un champ déjà saisi", () => {
    const p = buildPrefill(reading(), ctx(['mileage', 'date']))
    expect(p.values.mileage).toBeUndefined()
    expect(p.values.date).toBeUndefined()
  })

  it('marque à vérifier les champs de confiance faible', () => {
    const r = reading()
    r.confidence.mileage = 'check'
    r.confidence.plate = 'check'
    expect(buildPrefill(r, ctx()).toCheck.sort()).toEqual(['mileage', 'plate'])
  })

  it('A : validité lue différente du calcul gardée, avec la note', () => {
    const p = buildPrefill(reading({ result: 'favorable', date: '2025-04-03', expiry_date: '2027-04-30' }), ctx())
    expect(p.values.manualExpiry).toBe('2027-04-30')
    expect(p.expiryNote).toEqual({ read: '2027-04-30', computed: '2027-04-02', kept: true })
  })

  it('A : validité lue à moins de 6 mois du contrôle, incohérente : calcul retenu, champ à vérifier', () => {
    const p = buildPrefill(reading({ result: 'favorable', date: '2026-04-30', expiry_date: '2026-05-18' }), ctx())
    expect(p.values.manualExpiry).toBeUndefined()
    expect(p.expiryNote).toEqual({ read: '2026-05-18', computed: '2028-04-29', kept: false })
    expect(p.toCheck).toContain('expiry_date')
  })

  it('A : validité lue égale au calcul, rien de manuel', () => {
    const p = buildPrefill(reading({ result: 'favorable', date: '2025-04-03', expiry_date: '2027-04-02' }), ctx())
    expect(p.values.manualExpiry).toBeUndefined()
    expect(p.expiryNote).toBeNull()
  })

  it('S : validité lue différente → date calculée imposée, résultat et date à vérifier', () => {
    const p = buildPrefill(reading({ expiry_date: '2026-07-01' }), ctx())
    expect(p.values.manualExpiry).toBeUndefined()
    expect(p.expiryNote).toEqual({ read: '2026-07-01', computed: '2026-06-23', kept: false })
    expect(p.toCheck).toEqual(expect.arrayContaining(['result', 'date']))
  })

  it("contre-visite : CT d'origine trouvé par son n° de PV, sinon à vérifier", () => {
    const origins = [{ id: 9, date: '2026-05-01', report_number: '111' }, { id: 4, date: '2025-05-19', report_number: '25079569' }]
    const r = reading({ kind: 'counter_visit', result: 'favorable', expiry_date: null }, { original: { report_number: '25079569', date: '2025-05-19' } })
    expect(buildPrefill(r, ctx([], origins)).values.originalId).toBe(4)
    const unknown = reading({ kind: 'counter_visit', expiry_date: null }, { original: { report_number: '000', date: null } })
    expect(buildPrefill(unknown, ctx([], origins)).toCheck).toContain('original')
  })

  it('contre-visite sans CT d’origine possible : genre à vérifier (D12)', () => {
    const p = buildPrefill(reading({ kind: 'counter_visit', expiry_date: null }), ctx([], []))
    expect(p.toCheck).toContain('kind')
  })

  it('validité comparée au résultat saisi par la personne, pas à celui lu', () => {
    // La personne a choisi S avant la fin de la lecture ; l'OCR lit « Favorable » avec une validité à 2 ans
    const r = reading({ result: 'favorable', date: '2025-04-03', expiry_date: '2027-04-30' })
    const p = buildPrefill(r, { touched: new Set(['result']), origins: [], rule: RULE, current: { result: 'major_defects' } })
    expect(p.values.manualExpiry).toBeUndefined()
    expect(p.expiryNote?.kept).toBe(false)
  })

  it('genre déjà choisi (raccourci « Enregistrer la contre-visite ») : gardé, mais à confirmer', () => {
    const p = buildPrefill(reading({ kind: 'periodic' }), ctx(['kind']))
    expect(p.values.kind).toBeUndefined()
    expect(p.toCheck).toContain('kind')
  })

  it('défaillances : signalement proposé pour les majeures et critiques seulement', () => {
    const r = reading({}, { defects: [
      { severity: 'major', label: 'Disque usé', code: '1.1.14.a.2' },
      { severity: 'minor', label: 'Feu mal orienté', code: '4.5.2.a.1' },
      { severity: 'critical', label: 'Freinage', code: '1.2.1.a.3' },
    ] })
    expect(buildPrefill(r, ctx()).values.defects?.map((d) => d.signalement)).toEqual([true, false, true])
    expect(buildPrefill(r, ctx(['defects'])).values.defects).toBeUndefined()
  })
})
