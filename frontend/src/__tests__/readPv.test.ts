import { describe, expect, it, vi } from 'vitest'
import { PvReadAborted, readPv, type PvEngine } from '../components/garage/technicalControl/readPv'

const GOOD = [
  'PROCÈS-VERBAL DE CONTRÔLE TECHNIQUE',
  'NATURE DU CONTRÔLE   (3) DATE DU CONTRÔLE   N° DU PROCÈS-VERBAL',
  'Contrôle technique périodique   24/04/2026   12345678',
  '(7) RÉSULTAT DU CONTRÔLE',
  'Favorable',
  '(8) LIMITE DE VALIDITÉ DU CONTRÔLE RÉALISÉ',
  '23/04/2028',
  '(4) KILOMÉTRAGE RELEVÉ',
  '108250',
].join('\n')

function engine(over: Partial<PvEngine> = {}) {
  const e: PvEngine = {
    pdfText: vi.fn(async () => ({ pages: [GOOD], hasImages: false, pageCount: 1 })),
    renderPdfPage: vi.fn(async () => ({}) as HTMLCanvasElement),
    ocr: vi.fn(async () => ({ text: GOOD, confidence: 90, words: [] })),
    release: vi.fn(),
    dispose: vi.fn(async () => undefined),
    ...over,
  }
  return e
}
const pdf = new File(['%PDF'], 'pv.pdf', { type: 'application/pdf' })
const photo = new File(['x'], 'pv.jpg', { type: 'image/jpeg' })
const opts = { today: '2026-12-07', ocrEnabled: true }

describe('readPv', () => {
  it('PDF à couche texte : lu sans OCR', async () => {
    const e = engine()
    const out = await readPv(pdf, e, opts)
    expect(out?.source).toBe('pdf-text')
    expect(out?.reading.fields).toMatchObject({ date: '2026-04-24', result: 'favorable', mileage: 108250 })
    expect(e.ocr).not.toHaveBeenCalled()
    expect(e.dispose).toHaveBeenCalled()
  })

  it('PDF scanné (images) : couche texte gardée si suffisante, chiffres à vérifier', async () => {
    const e = engine({ pdfText: vi.fn(async () => ({ pages: [GOOD], hasImages: true, pageCount: 1 })) })
    const out = await readPv(pdf, e, opts)
    expect(out?.source).toBe('pdf-scan-text')
    expect(out?.reading.confidence.mileage).toBe('check')
  })

  it('PDF sans texte exploitable : OCR de la première page', async () => {
    const e = engine({ pdfText: vi.fn(async () => ({ pages: ['%%%'], hasImages: true, pageCount: 1 })) })
    const out = await readPv(pdf, e, opts)
    expect(e.renderPdfPage).toHaveBeenCalledWith(pdf, 1)
    expect(out?.source).toBe('pdf-ocr')
  })

  it("photo : OCR sur le fichier d'origine, autres orientations seulement si la lecture est pauvre", async () => {
    const ocr = vi.fn()
      .mockResolvedValueOnce({ text: 'illisible', confidence: 30, words: [] })
      .mockResolvedValueOnce({ text: GOOD, confidence: 85, words: [] })
    const e = engine({ ocr })
    const out = await readPv(photo, e, opts)
    expect(ocr.mock.calls.map((c) => [c[0], c[1]])).toEqual([[photo, 0], [photo, 180]])
    expect(out?.source).toBe('photo')
    expect(out?.reading.readCount).toBeGreaterThan(3)
  })

  it('PDF scanné de deux pages : défaillances de la page 2 ajoutées, canvas libérés', async () => {
    const page2 = 'Suite du procès-verbal\n5.2.3.d.2. PNEUMATIQUES : Pneumatique entaillé ARD'
    const ocr = vi.fn()
      .mockResolvedValueOnce({ text: GOOD + '\n1.1.14.a.2. TAMBOURS DE FREINS : Disque usé', confidence: 85, words: [] })
      .mockResolvedValueOnce({ text: page2, confidence: 85, words: [] })
    const e = engine({ ocr, pdfText: vi.fn(async () => ({ pages: ['%%%', '%%%'], hasImages: true, pageCount: 2 })) })
    const out = await readPv(pdf, e, opts)
    expect(e.renderPdfPage).toHaveBeenCalledWith(pdf, 2)
    expect(out?.reading.defects.map((d) => d.code)).toEqual(['1.1.14.a.2', '5.2.3.d.2'])
    expect(e.release).toHaveBeenCalledTimes(2)
  })

  it('première passe OCR de bonne confiance mais pauvre : pas de rotation (document illisible)', async () => {
    const ocr = vi.fn().mockResolvedValue({ text: 'rien d’utile', confidence: 88, words: [] })
    const e = engine({ ocr })
    const out = await readPv(photo, e, opts)
    expect(ocr).toHaveBeenCalledTimes(1)
    expect(out?.reading.readCount).toBe(0)
  })

  it('OCR désactivé (décision B) : une photo n’est pas lue, tesseract jamais appelé', async () => {
    const e = engine()
    expect(await readPv(photo, e, { ...opts, ocrEnabled: false })).toBeNull()
    expect(e.ocr).not.toHaveBeenCalled()
  })

  it('annulation : PvReadAborted, moteur libéré', async () => {
    const controller = new AbortController()
    const e = engine({ pdfText: vi.fn(async () => { controller.abort(); return { pages: [GOOD], hasImages: false, pageCount: 1 } }) })
    await expect(readPv(pdf, e, { ...opts, signal: controller.signal })).rejects.toBeInstanceOf(PvReadAborted)
    expect(e.dispose).toHaveBeenCalled()
  })

  it('erreur du moteur : remonte, moteur libéré', async () => {
    const e = engine({ pdfText: vi.fn(async () => { throw new Error('PDF corrompu') }) })
    await expect(readPv(pdf, e, opts)).rejects.toThrow('PDF corrompu')
    expect(e.dispose).toHaveBeenCalled()
  })
})
