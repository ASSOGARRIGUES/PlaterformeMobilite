/**
 * Orchestration de la lecture d'un PV (story 4.2) : PDF → couche texte, sinon OCR ; photo → OCR avec orientation.
 *
 * Le moteur (pdf.js, tesseract.js) est injecté : ce module ne charge aucune bibliothèque lourde et se teste sans
 * navigateur. Le moteur réel est `pvReaderEngine.ts`, chargé par `import()` dynamique (jamais dans le bundle principal).
 * Rien ne quitte l'appareil, et aucun texte de PV n'est journalisé (D3).
 */
import { applyOcrConfidence, parsePvText, PvReading } from './pvParser'
import {
  MAX_OCR_PAGES, MAX_PDF_PAGES, MIN_FIELDS_BEFORE_ROTATION, MIN_FIELDS_TEXT_LAYER, OCR_ORIENTATION_OK, OCR_WORD_CONFIDENCE,
  PV_OCR_ENABLED,
} from './pvReaderConfig'

export type PvReadStep = 'loading' | 'text' | 'ocr'
export type PvSource = 'pdf-text' | 'pdf-scan-text' | 'pdf-ocr' | 'photo'

export interface OcrResult {
  text: string
  confidence: number
  words: { text: string; confidence: number }[]
}

/** Image à lire : le fichier d'origine (photo) ou une page PDF rendue. */
export type OcrImage = Blob | HTMLCanvasElement

export interface PvEngine {
  /** Texte des premières pages (lignes reconstituées) et présence d'images (PDF scanné). */
  pdfText(file: File, maxPages: number): Promise<{ pages: string[]; hasImages: boolean; pageCount: number }>
  /** Rendu d'une page PDF (1 = première) pour l'OCR. */
  renderPdfPage(file: File, page: number): Promise<HTMLCanvasElement>
  /** OCR d'une image tournée de `rotation` degrés. `onProgress` : 0 à 1. */
  ocr(image: OcrImage, rotation: 0 | 90 | 180 | 270, onProgress: (p: number) => void): Promise<OcrResult>
  /** Libère la mémoire d'une image produite par le moteur (canvas). */
  release(image: OcrImage): void
  /** Libère le worker tesseract (mémoire du téléphone). */
  dispose(): Promise<void>
}

export interface ReadPvOptions {
  today: string
  signal?: AbortSignal
  onStep?: (step: PvReadStep, progress: number) => void
  ocrEnabled?: boolean
}

export interface PvReadOutcome {
  reading: PvReading
  source: PvSource
}

export class PvReadAborted extends Error {
  constructor() { super('Lecture interrompue') }
}

/** Le meilleur de deux lectures : plus de champs lus, puis moins de champs à vérifier. */
function better(a: PvReading | null, b: PvReading | null): PvReading | null {
  if (!a) return b
  if (!b) return a
  if (a.readCount !== b.readCount) return a.readCount > b.readCount ? a : b
  const check = (r: PvReading) => Object.values(r.confidence).filter((c) => c === 'check').length
  return check(b) < check(a) ? b : a
}

/**
 * Lit un PV. Renvoie null quand le document ne peut pas être lu dans cette configuration (photo sans OCR).
 * Lève PvReadAborted si `signal` est annulé ; toute autre erreur remonte (l'appelant affiche l'échec).
 */
export async function readPv(file: File, engine: PvEngine, options: ReadPvOptions): Promise<PvReadOutcome | null> {
  const { today, signal, onStep = () => undefined } = options
  const ocrEnabled = options.ocrEnabled ?? PV_OCR_ENABLED
  const check = () => { if (signal?.aborted) throw new PvReadAborted() }
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name)

  /**
   * OCR avec repli d'orientation : 0°, puis 180°, 90°, 270° tant que la lecture est pauvre. Si la première passe a
   * une bonne confiance, l'orientation est juste : inutile de tourner (le document n'est simplement pas lisible).
   */
  const ocrBest = async (image: OcrImage): Promise<{ reading: PvReading | null; rotation: 0 | 90 | 180 | 270 }> => {
    let best: PvReading | null = null
    let bestRotation: 0 | 90 | 180 | 270 = 0
    const rotations = [0, 180, 90, 270] as const
    for (let i = 0; i < rotations.length; i++) {
      check()
      // Chaque essai d'orientation a sa propre progression (rare : la plupart des PV se lisent du premier coup)
      const result = await engine.ocr(image, rotations[i], (p) => onStep('ocr', p))
      check()
      const reading = applyOcrConfidence(parsePvText(result.text, { today, ocr: true }), result.words, OCR_WORD_CONFIDENCE)
      if (better(best, reading) === reading) { best = reading; bestRotation = rotations[i] }
      if ((best && best.readCount >= MIN_FIELDS_BEFORE_ROTATION) || (i === 0 && result.confidence >= OCR_ORIENTATION_OK)) break
    }
    return { reading: best, rotation: bestRotation }
  }

  try {
    onStep('loading', 0)
    if (isPdf) {
      check()
      onStep('text', 0)
      const { pages, hasImages, pageCount } = await engine.pdfText(file, MAX_PDF_PAGES)
      check()
      // Une page scannée porte une couche texte issue de l'OCR du copieur : chiffres et plaque à vérifier
      const textReading = parsePvText(pages.join('\n'), { today, ocr: hasImages })
      if (textReading.readCount >= MIN_FIELDS_TEXT_LAYER || !ocrEnabled) {
        return { reading: textReading, source: hasImages ? 'pdf-scan-text' : 'pdf-text' }
      }
      onStep('ocr', 0)
      const canvas = await engine.renderPdfPage(file, 1)
      let ocrReading: PvReading | null
      let rotation: 0 | 90 | 180 | 270
      try {
        ({ reading: ocrReading, rotation } = await ocrBest(canvas))
      } finally {
        engine.release(canvas)
      }
      // Page 2 d'un PV scanné : la suite des défaillances (on n'en garde que les défaillances, page 1 fait foi)
      if (ocrReading && pageCount >= 2 && MAX_OCR_PAGES >= 2) {
        check()
        const page2 = await engine.renderPdfPage(file, 2)
        try {
          const result = await engine.ocr(page2, rotation, (p) => onStep('ocr', p))
          check()
          const more = parsePvText(result.text, { today, ocr: true }).defects
          const known = new Set(ocrReading.defects.map((d) => `${d.code}|${d.label}`))
          ocrReading = { ...ocrReading, defects: [...ocrReading.defects, ...more.filter((d) => !known.has(`${d.code}|${d.label}`))] }
        } finally {
          engine.release(page2)
        }
      }
      const best = better(textReading, ocrReading) as PvReading
      return { reading: best, source: best === textReading ? (hasImages ? 'pdf-scan-text' : 'pdf-text') : 'pdf-ocr' }
    }
    if (!ocrEnabled) return null
    onStep('ocr', 0)
    const { reading } = await ocrBest(file)
    return reading ? { reading, source: 'photo' } : null
  } finally {
    await engine.dispose()
  }
}
