/**
 * Lecture d'un procès-verbal de contrôle technique (story 4.2) : texte → champs du formulaire.
 *
 * Fonction PURE, sans dépendance au navigateur ni à React : testée par vitest sur des textes anonymisés
 * (`__tests__/fixtures/pv/`). Le texte vient de pdf.js (couche texte, lignes reconstituées) ou de tesseract (OCR).
 *
 * Principe : les rubriques du PV ont des intitulés officiels (fac-similé UTAC : « (3) DATE DU CONTRÔLE »,
 * « (8) LIMITE DE VALIDITÉ… », « (4) KILOMÉTRAGE RELEVÉ »…) qui servent d'ancres. La mise en page est en deux
 * colonnes : une ligne reconstituée peut mêler la valeur d'une rubrique de gauche et une défaillance de droite.
 * On cherche donc chaque valeur dans les quelques lignes qui suivent son intitulé, avec un motif strict.
 *
 * Un champ non lu vaut null (jamais deviné). `confidence[champ] = 'check'` signale une valeur à vérifier.
 * Aucun texte n'est journalisé : un PV contient la plaque et le numéro de série (D3).
 */

export type PvKind = 'periodic' | 'counter_visit'
export type PvResult = 'favorable' | 'major_defects' | 'critical_defects'
export type PvSeverity = 'minor' | 'major' | 'critical'
export type PvField = 'kind' | 'date' | 'result' | 'expiry_date' | 'mileage' | 'plate' | 'center' | 'report_number'
/** Document qui n'est pas un CT périodique ou une contre-visite de véhicule léger, ou format d'avant le 20/05/2018. */
export type PvWarning = 'voluntary' | 'heavy_vehicle' | 'old_format' | 'not_a_report'

export interface PvDefect {
  severity: PvSeverity
  label: string
  code: string
}

export interface PvReading {
  fields: {
    kind: PvKind | null
    date: string | null  // ISO AAAA-MM-JJ
    result: PvResult | null
    expiry_date: string | null
    mileage: number | null
    plate: string | null
    center: string | null
    report_number: string | null
  }
  defects: PvDefect[]
  /** Contre-visite : PV et date du CT défavorable d'origine (bloc « Informations sur le contrôle technique défavorable »). */
  original: { report_number: string | null; date: string | null } | null
  confidence: Partial<Record<PvField, 'ok' | 'check'>>
  warnings: PvWarning[]
  /** Nombre de champs lus (hors défaillances) : 0 = lecture inexploitable. */
  readCount: number
}

export interface PvParseOptions {
  /** Date du jour (ISO) pour refuser une date de contrôle future. */
  today: string
  /** Texte issu d'un OCR : seuils plus prudents. */
  ocr?: boolean
}

// ── Normalisation ────────────────────────────────────────────────────────────

/**
 * Certains logiciels de centre (WinDev) produisent des PDF dont la police est décodée en Mac Roman au lieu de
 * Windows-1252 : « ContrÙle », « R…SULTAT », « N∞ ». Table inverse limitée aux caractères du français.
 */
const MAC_ROMAN_FIX: Record<string, string> = {
  '¿': 'À', '¬': 'Â', '«': 'Ç', '»': 'È', '…': 'É', '‘': 'Ô', 'Œ': 'Î', '€': 'Û',
  '‡': 'à', '‚': 'â', 'Á': 'ç', 'Ë': 'è', 'È': 'é', 'Í': 'ê', 'Î': 'ë', 'Ó': 'î', 'Ô': 'ï', 'Ù': 'ô',
  '˘': 'ù', '˚': 'û', '¸': 'ü', '∞': '°', 'í': '’',
}
const MAC_ROMAN_SIGNS = /CONTR‘LE|R…SULTAT|D…FAILLANCE|ContrÙle|N∞|pÈriodique|VALIDIT…/

export function fixMojibake(text: string): string {
  if (!MAC_ROMAN_SIGNS.test(text)) return text
  return text.replace(/[¿¬«»…‘Œ€‡‚ÁËÈÍÎÓÔÙ˘˚¸∞í]/g, (c) => MAC_ROMAN_FIX[c] ?? c)
}

/** Forme de comparaison : sans accents, en majuscules, espaces simples. */
export function norm(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[ \t\u00a0]+/g, ' ')
}

const DATE_RE = /(?<!\d)(\d{2})\s?[/.-]\s?(\d{2})\s?[/.-]\s?(\d{4})(?!\d)/
// Code d'une défaillance : 1.1.14.a.2. (le dernier chiffre est la gravité : 1 mineure, 2 majeure, 3 critique)
const CODE_RE = /(?<![\d.])(\d{1,2})\s?\.\s?(\d{1,2})\s?\.\s?(\d{1,2})\s?\.?\s?([a-zA-Z])\s?\.?\s?([123])\b\.?/g
// Plaque SIV : avec tirets, elle peut être collée à une autre (ancienne et nouvelle plaque superposées)
const SIV_RE = /(?:(?<=[A-Z])|\b)([A-Z]{2})-(\d{3})-([A-Z]{2})(?![A-Z0-9])|\b([A-Z]{2}) ?(\d{3}) ?([A-Z]{2})\b/g
const FNI_RE = /\b(\d{1,4}) ?([A-Z]{2,3}) ?(\d{2}|2A|2B|97\d)\b/

function sivPlate(m: RegExpMatchArray): string {
  return m[1] ? `${m[1]}-${m[2]}-${m[3]}` : `${m[4]}-${m[5]}-${m[6]}`
}

function isoDate(match: RegExpMatchArray | null): string | null {
  if (!match) return null
  const [, d, m, y] = match
  const day = Number(d), month = Number(m), year = Number(y)
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1990 || year > 2100) return null
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCMonth() !== month - 1) return null  // 31/02 …
  return `${y}-${m}-${d}`
}

const SEVERITY_BY_DIGIT: Record<string, PvSeverity> = { '1': 'minor', '2': 'major', '3': 'critical' }

// Intitulés qui terminent le libellé d'une défaillance sur plusieurs lignes
const STOP_WORDS = [
  'LIMITE DE VALIDITE', 'NATURE DU PROCHAIN', 'IDENTIFICATION', 'KILOMETRAGES RELEVES', 'DEFAILLANCES MAJEURES',
  'DEFAILLANCES MINEURES', 'DEFAILLANCES CRITIQUES', 'DEFAILLANCE(S)', 'RAISON SOCIALE', 'COORDONNEES', 'N° D',
  'RESULTAT DU CONTROLE', 'MESURES REALISEES', 'KILOMETRAGE RELEVE', 'INFORMATION', 'SIGNATURE', 'CONTRE-VISITE',
  'CONTROLE TECHNIQUE PERIODIQUE', 'SUITE DU PROCES', 'ATTENTION CE PROCES', 'PROCES-VERBAL', 'EXEMPLAIRE',
  'LA CONNAISSANCE', 'DOCUMENT(S)',
]

/** Segments d'une ligne reconstituée : pdf.js sépare les colonnes par au moins trois espaces. */
function segments(line: string): string[] {
  return line.split(/ {3,}|\t+|\s\|\s/).map((s) => s.trim()).filter(Boolean)
}

// ── Lecture ──────────────────────────────────────────────────────────────────

export function parsePvText(rawText: string, options: PvParseOptions): PvReading {
  const text = fixMojibake(rawText ?? '')
  const lines = text.split(/\r?\n/).map((l) => l.replace(/\s+$/, ''))
  const N = lines.map(norm)
  const all = N.join('\n')
  const confidence: PvReading['confidence'] = {}
  const warnings: PvWarning[] = []
  const ocr = !!options.ocr

  const find = (re: RegExp, from = 0) => N.findIndex((l, i) => i >= from && re.test(l))
  /** Premier motif trouvé dans les `span` lignes qui suivent l'intitulé (et sur la ligne de l'intitulé si `same`). */
  const after = (anchor: number, re: RegExp, span = 4, same = false): { match: RegExpMatchArray; line: number } | null => {
    if (anchor < 0) return null
    for (let i = same ? anchor : anchor + 1; i <= Math.min(anchor + span, lines.length - 1); i++) {
      const m = N[i].match(re)
      if (m) return { match: m, line: i }
    }
    return null
  }

  if (!/PROCES[- ]?VERBAL|CONTROLE TECHNIQUE/.test(all)) warnings.push('not_a_report')
  // En-tête seulement : les mentions légales (verso, bas de page) peuvent citer le contrôle volontaire
  const head = N.slice(0, 15).join('\n')
  if (/VOLONTAIRE/.test(head)) warnings.push('voluntary')
  if (/POIDS LOURD/.test(head)) warnings.push('heavy_vehicle')

  // Date du contrôle et numéro de PV : ligne de valeurs sous « NATURE DU CONTRÔLE | (3) DATE DU CONTRÔLE | N° DU PV »
  const header = find(/(\(3\) ?)?DATE DU CONTROLE/)
  let dateHit = after(header, DATE_RE, 3)
  // OCR : les intitulés sur fond grisé disparaissent ; la ligne « nature · date · n° de PV » reste reconnaissable
  const tripleRe = new RegExp(DATE_RE.source + String.raw`[\s|]{1,6}\d{5,12}\b`)
  if (!dateHit) {
    const i = N.findIndex((l) => tripleRe.test(l) && !/KILOMETRAGE|KM\b|\/\//.test(l))
    if (i >= 0) dateHit = { match: N[i].match(DATE_RE) as RegExpMatchArray, line: i }
  }
  let date = isoDate(dateHit ? dateHit.match : null)
  if (date && date > options.today) confidence.date = 'check'
  if (!date) {
    // OCR : intitulé illisible ; la première date du document est presque toujours celle du contrôle
    const first = all.match(DATE_RE)
    date = isoDate(first)
    if (date) confidence.date = 'check'
  }

  // Format des défaillances (mineure / majeure / critique) en vigueur depuis le 20/05/2018
  if (date && date < '2018-05-20') warnings.push('old_format')

  let reportNumber: string | null = null
  if (dateHit) {
    // Le n° suit la date dans la même ligne de valeurs (séparé par des espaces, parfois une lettre parasite de l'OCR)
    const m = N[dateHit.line].match(new RegExp(DATE_RE.source + String.raw`[\s|]{1,8}(?:[A-Z] )?(\d{5,12})\b`))
    reportNumber = m ? m[4] : null
  }
  if (!reportNumber) {
    const m = all.match(/N° ?DU PROCES[- ]?VERBAL\s*:?\s*(\d{5,12})\b/)
    if (m) { reportNumber = m[1]; confidence.report_number = 'check' }
  }

  // Genre : valeur de « NATURE DU CONTRÔLE » (jamais « NATURE DU PROCHAIN CONTRÔLE »)
  let kind: PvKind | null = null
  const natureLine = dateHit ? N[dateHit.line] : (header >= 0 ? N[header + 1] ?? '' : '')
  if (/CONTRE[- ]?VISITE|\bCV\b|COMPLEMENTAIRE/.test(natureLine)) kind = 'counter_visit'
  else if (/PERIODIQUE/.test(natureLine)) kind = 'periodic'
  if (warnings.includes('voluntary')) { kind = null; confidence.kind = 'check' }

  // Résultat
  const resultAnchor = find(/RESULTAT DU CONTROLE/)
  const resultZone = resultAnchor >= 0 ? N.slice(resultAnchor, resultAnchor + 5).join('\n') : all
  let result: PvResult | null = null
  if (/DEFAVORABLE POUR DEFAILLANCES? CRITIQUES?/.test(resultZone)) result = 'critical_defects'
  else if (/DEFAVORABLE POUR DEFAILLANCES? MAJEURES?/.test(resultZone)) result = 'major_defects'
  else if (/(^|[^A-Z])FAVORABLE\b/.test(resultZone.replace(/DEFAVORABLE/g, ''))) result = 'favorable'
  if (resultAnchor < 0 && result) confidence.result = 'check'

  // Date limite de validité
  const expiryAnchor = find(/LIMITE DE VALIDITE/)
  const expiryHit = after(expiryAnchor, DATE_RE, 4, true)
  let expiry = isoDate(expiryHit ? expiryHit.match : null)
  if (!expiry && date) {
    for (let i = (dateHit ? dateHit.line + 1 : 0); i < N.length && !expiry; i++) {
      if (/KILOMETRAGE|\bKM\b|AU PLUS TARD|IMMATRICULATION/.test(N[i])) continue
      const m = N[i].match(new RegExp(String.raw`^\W{0,3}` + DATE_RE.source))
      const d = m ? isoDate([m[0], m[1], m[2], m[3]] as unknown as RegExpMatchArray) : null
      if (d && d >= date) { expiry = d; confidence.expiry_date = 'check' }
    }
  }
  if (expiry && date && expiry < date) confidence.expiry_date = 'check'

  // Kilométrage relevé
  const kmAnchor = find(/\bKILOMETRAGE ?REL/)  // intitulé parfois tronqué par l'OCR
  let mileage: number | null = null
  const kmHit = after(kmAnchor, /^\W{0,3}(\d{1,3}(?: ?\d{3})+|\d{1,7})(?!\s?[/.]\d)(?!\d)/, 3)
  if (kmHit) mileage = Number(kmHit.match[1].replace(/ /g, ''))
  if (mileage === null) {
    // OCR : intitulé illisible, la valeur précède souvent « AVANT ARRIÈRE » du tableau des mesures
    const i = N.findIndex((l) => /AVANT\s+ARR/.test(l))
    for (const j of [i, i + 1, i - 1]) {
      if (i < 0 || mileage !== null || !N[j]) continue
      const m = N[j].match(/^\W{0,3}(\d{1,3}(?: \d{3})+|\d{3,7})(?![\d/.])/)
      if (m) { mileage = Number(m[1].replace(/ /g, '')); confidence.mileage = 'check' }
    }
  }
  if (mileage !== null && (mileage < 10 || mileage > 2_000_000)) confidence.mileage = 'check'  // hors bornes : à vérifier

  // Immatriculation
  const plateAnchor = find(/IMMATRICULATION ET PAYS|^\W*\(2\)/)
  let plate: string | null = null
  if (plateAnchor >= 0) {
    for (let i = plateAnchor + 1; i <= Math.min(plateAnchor + 3, N.length - 1) && !plate; i++) {
      const sivs = [...N[i].matchAll(SIV_RE)].filter((m) => !/^\d/.test(m[0]))
      if (sivs.length) {
        const m = sivs[sivs.length - 1]  // deux plaques collées (ancienne + nouvelle) : la dernière
        plate = sivPlate(m)
        if (sivs.length > 1 || /[A-Z]-?\d{3}-[A-Z]{2}[A-Z]{2}-\d{3}/.test(N[i])) confidence.plate = 'check'
      } else {
        const f = N[i].match(FNI_RE)
        if (f && !DATE_RE.test(N[i].slice(0, f.index))) plate = `${f[1]} ${f[2]} ${f[3]}`
      }
    }
  }
  if (!plate) {
    const i = N.findIndex((l) => new RegExp('(?:' + SIV_RE.source + ')' + String.raw`\W{0,6}` + DATE_RE.source).test(l))
    if (i >= 0) {
      const m = [...N[i].matchAll(SIV_RE)][0]
      plate = sivPlate(m)
      confidence.plate = 'check'
    }
  }
  if (!plate) {
    // Talon du PV ou vignette : la plaque y est seule sur sa ligne
    const m = all.match(/(?:^|\n)\W{0,3}([A-Z]{2})-(\d{3})-([A-Z]{2})\W{0,3}(?:\n|$)/)
    if (m) { plate = `${m[1]}-${m[2]}-${m[3]}`; confidence.plate = 'check' }
  }

  // Centre (raison sociale)
  const centerAnchor = find(/RAISON SOCIALE?/)
  let center: string | null = null
  if (centerAnchor >= 0) {
    const sameLine = lines[centerAnchor].replace(/^.*?RAISON\s+SOCIALE?\s*:?\s*/i, '')
    let value: string | undefined = segments(sameLine)[0]?.replace(/^[^\p{L}\d]+/u, '')
    // OCR : colonnes collées par une seule espace ; la raison sociale est en capitales, la colonne voisine non
    const caps = value?.match(/^([\p{Lu}\d.&'’-]+(?: [\p{Lu}\d.&'’-]+)*)(?= \p{Ll})/u)
    if (caps) { value = caps[1]; confidence.center = 'check' }
    if (value && /^(DEFAILLANCE|DEFAUT|NATURE|INSTALLATION)/.test(norm(value))) value = undefined  // titre de colonne
    if (value && !CODE_RE.test(value)) center = value
    CODE_RE.lastIndex = 0
    if (!center) {
      const next = segments(lines[centerAnchor + 1] ?? '')[0]
      if (next && !/[:]/.test(next) && !/\d{5}/.test(next)) { center = next; confidence.center = 'check' }
    }
  }

  // Défaillances
  const defects: PvDefect[] = []
  const seen = new Set<string>()
  for (let i = 0; i < lines.length; i++) {
    CODE_RE.lastIndex = 0
    const line = lines[i]
    const m = CODE_RE.exec(line)
    if (!m) continue
    const code = `${m[1]}.${m[2]}.${m[3]}.${m[4].toLowerCase()}.${m[5]}`
    let label = line.slice(m.index + m[0].length).replace(/^[\s.\-–:]+/, '').trim()
    // Libellé sur plusieurs lignes : on ajoute la colonne de droite des lignes suivantes, jusqu'à un intitulé
    for (let j = i + 1; j <= i + 2 && j < lines.length; j++) {
      CODE_RE.lastIndex = 0
      if (CODE_RE.test(lines[j])) break
      if (STOP_WORDS.some((w) => N[j].includes(w))) break
      const segs = segments(lines[j])
      if (!segs.length) break
      const tail = segs[segs.length - 1]
      if (DATE_RE.test(tail) || /^\d{4,}/.test(tail)) break  // date, code postal ou kilométrage de la colonne de gauche
      label = `${label} ${tail}`
    }
    CODE_RE.lastIndex = 0
    // Même code, autre libellé : deux défaillances distinctes (même point, éléments différents)
    const identity = `${code}|${norm(label).replace(/\s+/g, ' ').slice(0, 60)}`
    if (seen.has(identity) || !label) continue
    seen.add(identity)
    defects.push({ severity: SEVERITY_BY_DIGIT[m[5]], label: label.replace(/\s+/g, ' ').slice(0, 500), code })
  }
  if (/DEFAUTS OU ANOMALIES CONSTATES/.test(all) && !/NIVEAUX DE GRAVITE/.test(all) && !warnings.includes('old_format')) {
    warnings.push('old_format')
  }

  // Contre-visite : CT défavorable d'origine
  let original: PvReading['original'] = null
  const origAnchor = find(/INFORMATIONS? SUR LE CONTROLE TECHNIQUE DEFAVORABLE/)
  if (origAnchor >= 0) {
    const zone = N.slice(origAnchor, origAnchor + 4).join('\n')
    const pv = zone.match(/PROCES[- ]?VERBAL N° ?:?\s*(\d{5,12})/)
    const d = zone.match(new RegExp(String.raw`DATE ?:?\s*` + DATE_RE.source))
    const origDate = d ? isoDate([d[0], d[1], d[2], d[3]] as unknown as RegExpMatchArray) : null
    if (pv || origDate) original = { report_number: pv ? pv[1] : null, date: origDate }
  }
  if (original && !kind) { kind = 'counter_visit'; confidence.kind = 'check' }
  // D5 : PV de poids lourd ou d'avant le 20/05/2018 : ce n'est pas un CT de véhicule léger au format actuel
  if (kind && (warnings.includes('heavy_vehicle') || warnings.includes('old_format'))) confidence.kind = 'check'

  // Cohérence : le résultat dit « défavorable » mais aucune défaillance majeure / critique lue, ou l'inverse
  if (result === 'favorable' && defects.some((d) => d.severity !== 'minor')) confidence.result = 'check'
  if (result === 'critical_defects' && defects.length && !defects.some((d) => d.severity === 'critical')) confidence.result = 'check'

  const fields: PvReading['fields'] = {
    kind, date, result, expiry_date: expiry, mileage, plate, center, report_number: reportNumber,
  }
  // OCR : chiffres et plaque toujours à vérifier (confusions 0/O, 1/I, 8/B fréquentes)
  if (ocr) {
    for (const f of ['mileage', 'plate', 'report_number'] as PvField[]) if (fields[f] !== null) confidence[f] = 'check'
  }
  for (const f of Object.keys(fields) as PvField[]) {
    if (fields[f] !== null && !confidence[f]) confidence[f] = 'ok'
    if (fields[f] === null) delete confidence[f]
  }
  const readCount = Object.values(fields).filter((v) => v !== null).length
  return { fields, defects, original, confidence, warnings, readCount }
}

// ── Confiance de l'OCR ───────────────────────────────────────────────────────

export interface OcrWord { text: string; confidence: number }

/**
 * Marque « à vérifier » les champs dont un mot reconnu par l'OCR a une confiance inférieure au seuil.
 * `words` : mots de tesseract (`data.words`, confiance 0–100).
 */
export function applyOcrConfidence(reading: PvReading, words: OcrWord[], threshold = 75): PvReading {
  const confidence = { ...reading.confidence }
  const index = words.map((w) => ({ t: norm(w.text).replace(/[^A-Z0-9]/g, ''), c: w.confidence }))
  for (const [field, value] of Object.entries(reading.fields) as [PvField, unknown][]) {
    if (value === null || value === undefined) continue
    const raw = field.endsWith('date') && typeof value === 'string'
      ? value.split('-').reverse().join('')  // 2026-04-24 → 24042026, comme écrit sur le PV
      : String(value)
    const tokens = norm(raw).split(/[^A-Z0-9]+/).filter((t) => t.length >= 2)
    // Un jeton court (« AB ») ne vaut que pour un mot identique : sinon il trouverait des mots sans rapport
    const matches = (word: string, token: string) =>
      word === token || (token.length >= 3 && word.length >= 3 && (word.includes(token) || token.includes(word)))
    const hits = index.filter((w) => w.t && tokens.some((t) => matches(w.t, t)))
    if (hits.length && Math.min(...hits.map((h) => h.c)) < threshold) confidence[field] = 'check'
  }
  return { ...reading, confidence }
}

/** Nombre de champs à vérifier (pour le libellé du bouton « Enregistrer »). */
export function countToCheck(reading: PvReading): number {
  return Object.values(reading.confidence).filter((c) => c === 'check').length
}
