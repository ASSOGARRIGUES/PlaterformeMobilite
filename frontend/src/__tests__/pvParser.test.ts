import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  applyOcrConfidence, countToCheck, fixMojibake, parsePvText,
} from '../components/garage/technicalControl/pvParser'

// Textes de PV réels ANONYMISÉS (story 4.2) : plaques, centres, n° de PV… sont fictifs
const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures', 'pv', name), 'utf8')
const TODAY = '2026-12-07'
const parse = (name: string, ocr = false) => parsePvText(fixture(name), { today: TODAY, ocr })

describe('parsePvText — PDF à couche texte', () => {
  it('lit un CT favorable avec défaillances mineures', () => {
    const r = parse('01-pdf-favorable-mineures.txt')
    expect(r.fields).toMatchObject({
      kind: 'periodic', date: '2025-04-03', result: 'favorable', expiry_date: '2027-04-02', mileage: 64450,
      report_number: '90000001',
    })
    expect(r.defects.map((d) => [d.severity, d.code])).toEqual([['minor', '1.1.14.a.1'], ['minor', '6.1.1.g.1']])
    expect(r.warnings).toEqual([])
  })

  it('deux plaques superposées : garde la dernière, à vérifier ; centre lu ailleurs que sous son intitulé, à vérifier', () => {
    const r = parse('01-pdf-favorable-mineures.txt')
    expect(r.fields.plate).toBe('DC-102-HC')
    expect(r.confidence.plate).toBe('check')
    expect(r.confidence.center).toBe('check')
  })

  it("corrige l'encodage Mac Roman des PDF WinDev et lit un CT défavorable (S)", () => {
    const r = parse('02-pdf-windev-defavorable-majeures.txt')
    expect(r.fields).toEqual({
      kind: 'periodic', date: '2024-03-05', result: 'major_defects', expiry_date: '2024-05-04', mileage: 227349,
      plate: 'DB-101-HB', center: 'C.C.T. EXEMPLE DEUX', report_number: '90000001',
    })
    expect(r.defects.filter((d) => d.severity === 'major').map((d) => d.code)).toEqual(['1.1.11.c.2', '1.4.2.a.2', '5.2.3.d.2'])
    expect(r.defects).toHaveLength(9)
    expect(r.defects[3].label).toBe('ÉTAT GÉNÉRAL DU CHÂSSIS : Corrosion (AVG,AVD,C,ARG,ARD)')
    // Raison sociale imprimée sous son intitulé (la ligne de l'intitulé porte une défaillance) : à vérifier, le reste sûr
    expect(r.confidence.center).toBe('check')
    expect(Object.entries(r.confidence).filter(([, c]) => c === 'check').map(([f]) => f)).toEqual(['center'])
  })

  it('lit une contre-visite et son CT défavorable d’origine', () => {
    const r = parse('03-pdf-contre-visite-favorable.txt')
    expect(r.fields).toMatchObject({
      kind: 'counter_visit', date: '2025-07-16', result: 'favorable', expiry_date: '2026-05-18', mileage: 134572,
      plate: 'DB-101-HB', center: 'EXEMPLE ACTIVITES AUTOCONTROLE',
    })
    expect(r.original).toEqual({ report_number: '90000002', date: '2025-05-19' })
    expect(r.defects).toEqual([{ severity: 'minor', code: '8.2.22.d.1', label: expect.stringContaining('OPACITÉ') }])
  })

  it('PV sur deux pages : défaillances sans doublon, libellés sur plusieurs lignes', () => {
    const r = parse('04-pdf-defavorable-majeures-2-pages.txt')
    expect(r.fields).toMatchObject({ date: '2026-03-23', result: 'major_defects', expiry_date: '2026-05-22', mileage: 193750, center: 'SARL EXEMPLE' })
    const codes = r.defects.map((d) => d.code)
    expect(new Set(codes).size).toBe(codes.length)
    expect(r.defects.filter((d) => d.severity === 'major')).toHaveLength(9)
    expect(r.defects.find((d) => d.code === '2.1.3.g.2')?.label)
      .toBe('ÉTAT DE LA TIMONERIE DE DIRECTION : Capuchon antipoussière manquant ou gravement détérioré G, D')
    expect(r.defects.find((d) => d.code === '3.2.1.a.1')?.label).not.toMatch(/VILLE|\d{5}/)
  })

  it("n'ajoute pas les kilométrages des contrôles précédents au kilométrage relevé", () => {
    const r = parse('05-pdf-defavorable-majeures.txt')
    expect(r.fields).toEqual({
      kind: 'periodic', date: '2026-04-24', result: 'major_defects', expiry_date: '2026-06-23', mileage: 108250,
      plate: 'DB-101-HB', center: 'SASU EXEMPLE CONTROLE TECHNIQUE', report_number: '90000001',
    })
    expect(r.defects.map((d) => d.severity)).toEqual(['major', 'major', 'minor'])
    expect(r.defects[0].label).toBe('TAMBOURS DE FREINS, DISQUES DE FREINS : Disque ou tambour usé AVG, AVD')
  })

  it('contrôle volontaire : genre non déduit, avertissement', () => {
    const r = parse('06-pdf-controle-volontaire.txt')
    expect(r.fields.kind).toBeNull()
    expect(r.confidence.kind).toBeUndefined()
    expect(r.warnings).toContain('voluntary')
  })

  it("PV poids lourd d'avant 2018 : avertissements, aucune défaillance au nouveau format", () => {
    const r = parse('07-pdf-poids-lourd-2014.txt')
    expect(r.warnings).toEqual(expect.arrayContaining(['heavy_vehicle', 'old_format']))
    expect(r.defects).toEqual([])
  })
})

describe('parsePvText — OCR', () => {
  it('photo nette : lit les valeurs sans les intitulés, chiffres et plaque à vérifier', () => {
    const r = parse('08-ocr-photo-defavorable-majeures.txt', true)
    expect(r.fields).toMatchObject({
      kind: 'periodic', date: '2026-04-24', result: 'major_defects', expiry_date: '2026-06-23', mileage: 108250,
      plate: 'DB-101-HB',
    })
    expect(r.confidence).toMatchObject({ mileage: 'check', plate: 'check' })
    expect(r.defects.map((d) => d.code)).toEqual(['1.1.14.a.2', '5.2.3.d.2', '4.5.2.a.1'])
  })

  it('photo nette de contre-visite', () => {
    const r = parse('09-ocr-photo-contre-visite.txt', true)
    expect(r.fields).toMatchObject({ kind: 'counter_visit', date: '2025-07-16', result: 'favorable', expiry_date: '2026-05-18', mileage: 134572 })
  })

  it("page scannée : ne devine pas un champ que l'OCR n'a pas lu", () => {
    const r = parse('10-ocr-scan-favorable.txt', true)
    expect(r.fields).toMatchObject({ kind: 'periodic', date: '2022-06-10', expiry_date: '2024-06-09', result: null })
    expect(r.confidence.result).toBeUndefined()
    expect(r.defects.map((d) => d.code)).toEqual(['2.1.1.e.1', '5.2.3.e.1', '5.3.3.a.1', '6.1.1.c.1'])
  })

  it('couche texte OCR d’un copieur', () => {
    const r = parse('11-copieur-scan-favorable.txt', true)
    expect(r.fields).toMatchObject({ kind: 'periodic', date: '2022-06-10', result: 'favorable', expiry_date: '2024-06-09', mileage: 88824 })
  })

  it("page scannée d'avant 2018 : old_format", () => {
    expect(parse('12-ocr-scan-ancien-format.txt', true).warnings).toContain('old_format')
  })
})

describe('parsePvText — règles', () => {
  const pv = (lines: string[]) => parsePvText(lines.join('\n'), { today: TODAY })

  it('texte vide : aucun champ', () => {
    const r = parsePvText('', { today: TODAY })
    expect(r.readCount).toBe(0)
    expect(r.defects).toEqual([])
    expect(r.warnings).toContain('not_a_report')
  })

  it('date de contrôle future et validité antérieure au contrôle : à vérifier', () => {
    const r = pv([
      'PROCÈS-VERBAL DE CONTRÔLE TECHNIQUE',
      'NATURE DU CONTRÔLE   (3) DATE DU CONTRÔLE   N° DU PROCÈS-VERBAL',
      'Contrôle technique périodique   12/01/2027   12345678',
      '(8) LIMITE DE VALIDITÉ DU CONTRÔLE RÉALISÉ',
      '11/01/2025',
    ])
    expect(r.fields.date).toBe('2027-01-12')
    expect(r.confidence).toMatchObject({ date: 'check', expiry_date: 'check' })
  })

  it('résultat R et gravité critique par le dernier chiffre du code', () => {
    const r = pv([
      'PROCÈS-VERBAL DE CONTRÔLE TECHNIQUE',
      '(7) RÉSULTAT DU CONTRÔLE',
      'Défavorable pour défaillances critiques',
      'Défaillances critiques :',
      '1.2.1.a.3. EFFICACITÉ DU FREIN DE SERVICE : Efficacité inférieure au minimum',
    ])
    expect(r.fields.result).toBe('critical_defects')
    expect(r.defects).toEqual([{ severity: 'critical', code: '1.2.1.a.3', label: 'EFFICACITÉ DU FREIN DE SERVICE : Efficacité inférieure au minimum' }])
    expect(r.confidence.result).toBe('ok')
  })

  it('résultat favorable avec une défaillance majeure lue : à vérifier', () => {
    const r = pv(['PROCÈS-VERBAL', '(7) RÉSULTAT DU CONTRÔLE', 'Favorable', '5.2.3.d.2. PNEUMATIQUES : Pneumatique gravement endommagé'])
    expect(r.confidence.result).toBe('check')
  })

  it('une date impossible (31/02) n’est pas lue', () => {
    expect(pv(['PROCÈS-VERBAL', '(3) DATE DU CONTRÔLE', '31/02/2026']).fields.date).toBeNull()
  })

  it('code en majuscules ; même code avec deux libellés : deux défaillances', () => {
    const r = pv([
      'PROCÈS-VERBAL',
      '5.2.3.D.2. PNEUMATIQUES : Pneumatique entaillé ARD',
      '5.2.3.d.2. PNEUMATIQUES : Pneumatique entaillé AVG',
      '5.2.3.d.2. PNEUMATIQUES : Pneumatique entaillé AVG',
    ])
    expect(r.defects.map((d) => d.code)).toEqual(['5.2.3.d.2', '5.2.3.d.2'])
  })

  it("PV d'avant 2018 : genre lu mais à vérifier ; « volontaire » cité hors de l'en-tête : ignoré", () => {
    const old = pv(['PROCÈS-VERBAL', '(3) DATE DU CONTRÔLE', 'Visite technique périodique   22/07/2013   13010169'])
    expect(old.fields.kind).toBe('periodic')
    expect(old.confidence.kind).toBe('check')
    const footer = Array(20).fill('...').concat(['Le contrôle volontaire ne remplace pas le contrôle technique'])
    const r = pv(['PROCÈS-VERBAL', '(3) DATE DU CONTRÔLE', 'Contrôle technique périodique   24/04/2026   12345678', ...footer])
    expect(r.warnings).not.toContain('voluntary')
    expect(r.fields.kind).toBe('periodic')
  })

  it('kilométrage hors bornes : gardé mais à vérifier', () => {
    const r = pv(['PROCÈS-VERBAL', '(4) KILOMÉTRAGE RELEVÉ', '5'])
    expect(r.fields.mileage).toBe(5)
    expect(r.confidence.mileage).toBe('check')
  })

  it('fixMojibake ne touche pas un texte correct', () => {
    expect(fixMojibake('Contrôle technique — RÉSULTAT')).toBe('Contrôle technique — RÉSULTAT')
    expect(fixMojibake('ContrÙle technique pÈriodique')).toBe('Contrôle technique périodique')
  })
})

describe('applyOcrConfidence', () => {
  it("un jeton court de la plaque ne s'accroche pas à un mot sans rapport", () => {
    const r = parse('05-pdf-defavorable-majeures.txt')
    expect(applyOcrConfidence(r, [{ text: 'VALABLE', confidence: 20 }, { text: 'HBX', confidence: 30 }]).confidence.plate).toBe('ok')
  })

  it('marque à vérifier un champ dont un mot a une confiance faible', () => {
    const r = parse('05-pdf-defavorable-majeures.txt')
    const marked = applyOcrConfidence(r, [
      { text: '24/04/2026', confidence: 95 },
      { text: '108250', confidence: 42 },
      { text: 'SASU', confidence: 91 },
    ])
    expect(marked.confidence.mileage).toBe('check')
    expect(marked.confidence.date).toBe('ok')
    expect(countToCheck(marked)).toBe(1)
  })
})
