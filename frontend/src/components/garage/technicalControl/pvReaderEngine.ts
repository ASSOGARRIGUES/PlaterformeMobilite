/**
 * Moteur de lecture du PV dans le navigateur (story 4.2) : pdf.js et tesseract.js.
 *
 * Ce module n'est JAMAIS importé statiquement : `usePvReader` le charge par `import()` dynamique, ce qui le place
 * dans un chunk à part (`pvreader-*`, pdf.js), mis en cache par la PWA à la première utilisation (vite.config.ts).
 * tesseract.js est lui-même chargé à la demande (chunk `ocr-*`), seulement à la première OCR : rien n'est
 * téléchargé pour un PDF à couche texte, ni quand l'OCR est désactivée (PV_OCR_ENABLED).
 * Build « legacy » de pdf.js : compatible avec les navigateurs plus anciens des téléphones d'entrée de gamme.
 */
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import type { Worker } from 'tesseract.js'
import { OCR_MAX_SIDE, OCR_PATHS, PDF_OCR_SCALE, SCAN_IMAGE_MIN_PX } from './pvReaderConfig'
import { PvReadAborted, type OcrImage, type OcrResult, type PvEngine } from './readPv'

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl
/** Décodeurs WebAssembly de pdf.js (images JBIG2, CCITT… des PDF scannés), copiés par scripts/copy-ocr-assets.mjs. */
const PDF_WASM_URL = `/ocr/pdfjs-${pdfjs.version}/`

interface TextItemLike { str: string; transform: number[]; width: number }

/** Lignes reconstituées à partir des items pdf.js : regroupement par ordonnée, colonnes séparées par 3 espaces. */
export function itemsToLines(items: TextItemLike[]): string {
  const rows: { y: number; h: number; items: { x: number; w: number; str: string }[] }[] = []
  for (const it of items) {
    if (!it.str || !it.str.trim()) continue
    const x = it.transform[4], y = it.transform[5], h = Math.abs(it.transform[3]) || 8
    let row = rows.find((r) => Math.abs(r.y - y) < h * 0.5)
    if (!row) { row = { y, h, items: [] }; rows.push(row) }
    row.items.push({ x, w: it.width, str: it.str })
  }
  rows.sort((a, b) => b.y - a.y)
  return rows.map((r) => {
    r.items.sort((a, b) => a.x - b.x)
    let line = ''
    let end: number | null = null
    for (const it of r.items) {
      if (end !== null) line += it.x - end > r.h * 1.5 ? '   ' : it.x - end > r.h * 0.15 ? ' ' : ''
      line += it.str
      end = it.x + it.w
    }
    return line
  }).join('\n')
}

async function openPdf(file: File) {
  const data = new Uint8Array(await file.arrayBuffer())
  return pdfjs.getDocument({ data, verbosity: 0, wasmUrl: PDF_WASM_URL })
}

/**
 * Image prête pour l'OCR : tournée de `rotation` degrés (l'OCR lit mal un PV retourné) et réduite à OCR_MAX_SIDE
 * (une photo de 12 Mpx coûte cher en mémoire et en temps sur téléphone, sans gain de lecture). Renvoie l'image
 * d'origine quand rien n'est à faire ; sinon un canvas à libérer avec `release`.
 */
async function prepared(image: OcrImage, rotation: 0 | 90 | 180 | 270): Promise<OcrImage> {
  const source = image instanceof HTMLCanvasElement ? image : await createImageBitmap(image)
  const scale = Math.min(1, OCR_MAX_SIDE / Math.max(source.width, source.height))
  if (rotation === 0 && scale === 1) {
    if (!(image instanceof HTMLCanvasElement) && 'close' in source) source.close()
    return image
  }
  const w = Math.round(source.width * scale), h = Math.round(source.height * scale)
  const swap = rotation === 90 || rotation === 270
  const canvas = document.createElement('canvas')
  canvas.width = swap ? h : w
  canvas.height = swap ? w : h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas indisponible')
  ctx.translate(canvas.width / 2, canvas.height / 2)
  ctx.rotate((rotation * Math.PI) / 180)
  ctx.drawImage(source, -w / 2, -h / 2, w, h)
  if ('close' in source) source.close()
  return canvas
}

/** Libère la mémoire d'un canvas (les navigateurs mobiles la gardent tant que l'élément existe). */
/** Pages d'un PDF rendues en images (visionneuse du PV) : un PDF ne s'affiche pas dans une iframe sur Android. */
export async function renderPdfPages(url: string, maxPages = 8, scale = 2): Promise<{ pages: string[]; total: number }> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`PDF inaccessible (${response.status})`)
  const task = pdfjs.getDocument({ data: new Uint8Array(await response.arrayBuffer()), verbosity: 0, wasmUrl: PDF_WASM_URL })
  const pdf = await task.promise
  try {
    const pages: string[] = []
    for (let n = 1; n <= Math.min(pdf.numPages, maxPages); n++) {
      const page = await pdf.getPage(n)
      const viewport = page.getViewport({ scale })
      const canvas = document.createElement('canvas')
      canvas.width = viewport.width
      canvas.height = viewport.height
      await page.render({ canvas, viewport }).promise
      pages.push(canvas.toDataURL('image/jpeg', 0.9))
    }
    return { pages, total: pdf.numPages }
  } finally {
    void task.destroy()
  }
}

export function release(image: OcrImage) {
  if (image instanceof HTMLCanvasElement) { image.width = 0; image.height = 0 }
}

export function createPvEngine(): PvEngine {
  let worker: Worker | null = null
  let disposed = false
  let onProgress: (p: number) => void = () => undefined

  const getWorker = async () => {
    if (disposed) throw new PvReadAborted()
    if (!worker) {
      const { createWorker, OEM } = await import('tesseract.js')
      const created = await createWorker('fra', OEM.LSTM_ONLY, {
        ...OCR_PATHS,
        workerBlobURL: false,  // worker chargé depuis notre origine, pas depuis une URL blob
        gzip: true,
        logger: (m) => { if (m.status === 'recognizing text') onProgress(m.progress) },
      })
      // Annulé pendant l'initialisation (téléchargement du modèle) : on n'utilise pas ce worker
      if (disposed) { await created.terminate(); throw new PvReadAborted() }
      worker = created
    }
    return worker
  }

  return {
    async pdfText(file, maxPages) {
      const task = await openPdf(file)
      try {
        const doc = await task.promise
        const pages: string[] = []
        let hasImages = false
        for (let i = 1; i <= Math.min(doc.numPages, maxPages); i++) {
          const page = await doc.getPage(i)
          const content = await page.getTextContent()
          pages.push(itemsToLines(content.items as TextItemLike[]))
          // Page scannée : une grande image (≥ SCAN_IMAGE_MIN_PX). Un logo ou une vignette ne compte pas.
          const ops = await page.getOperatorList()
          ops.fnArray.forEach((fn, k) => {
            if (fn !== pdfjs.OPS.paintImageXObject && fn !== pdfjs.OPS.paintInlineImageXObject) return
            const args = ops.argsArray[k] as unknown[]
            const [w, h] = fn === pdfjs.OPS.paintImageXObject
              ? [Number(args[1]), Number(args[2])]
              : [Number((args[0] as { width?: number })?.width), Number((args[0] as { height?: number })?.height)]
            if (Math.max(w || 0, h || 0) >= SCAN_IMAGE_MIN_PX) hasImages = true
          })
        }
        return { pages, hasImages, pageCount: doc.numPages }
      } finally {
        await task.destroy()
      }
    },

    async renderPdfPage(file, pageNumber) {
      const task = await openPdf(file)
      try {
        const doc = await task.promise
        const page = await doc.getPage(pageNumber)
        const viewport = page.getViewport({ scale: PDF_OCR_SCALE })
        const canvas = document.createElement('canvas')
        canvas.width = Math.ceil(viewport.width)
        canvas.height = Math.ceil(viewport.height)
        await page.render({ canvas, viewport }).promise
        return canvas
      } finally {
        await task.destroy()
      }
    },

    async ocr(image, rotation, progress): Promise<OcrResult> {
      onProgress = progress
      const w = await getWorker()
      const input = await prepared(image, rotation)
      try {
        const { data } = await w.recognize(input as never, {}, { text: true, blocks: true })
        const words = (data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words)))
        return { text: data.text, confidence: data.confidence, words: words.map((wd) => ({ text: wd.text, confidence: wd.confidence })) }
      } finally {
        if (input !== image) release(input)
      }
    },

    release,

    async dispose() {
      disposed = true
      if (worker) {
        const w = worker
        worker = null
        await w.terminate()
      }
    },
  }
}
