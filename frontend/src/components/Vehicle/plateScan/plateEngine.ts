/// <reference types="onnxruntime-web" />
/**
 * Moteur de lecture de plaque (story 9.3) : détecteur YOLO v9 tiny puis lecture CCT S, dans le navigateur. Rien ne sort de
 * l'appareil, tout est servi par notre origine. Portage du prototype du spike 9.2.
 * À charger seulement par loadPlateEngine() : jamais d'import statique (4 Mo de modèles, 15 Mo de WebAssembly).
 */
import * as ort from 'onnxruntime-web/wasm'
import runtimeMjs from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url'
import runtimeWasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import detectorUrl from '../../../assets/plate/yolo-v9-t-384-license-plates-end2end.q8.opt.onnx?url'
import readerUrl from '../../../assets/plate/cct_s_v2_global.q8.opt.onnx?url'
import { withTimeout } from './loadPlateEngine'
import { Box, fixPlate, isAccepted, Reading } from './plateReading'

export type FrameReading = Reading & { box: Box | null; accepted: boolean }

const DETECTOR_SIZE = 384
const MIN_DETECTION = 0.4
const CROP_WIDTH = 128
const CROP_HEIGHT = 64
/** Élargissement de la zone relue d'une image à l'autre, sans redétection. */
const REREAD_MARGIN = 0.15
const TILTS = [20, -20]
/** Réseau qui ne répond plus, sans échouer : large, 6 Mo passent en 1 min sur un réseau lent. */
const DOWNLOAD_TIMEOUT_MS = 120_000
const START_TIMEOUT_MS = 30_000
const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_'

/** Fichier téléchargé en entier. À faire avant de démarrer le moteur : s'il échoue à s'initialiser (réseau coupé), il
 * refuse tout nouvel essai jusqu'au rechargement de la page. */
async function download(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout?.(DOWNLOAD_TIMEOUT_MS) })
  if (!response.ok) throw new Error(`Lecture de plaque : fichier indisponible (${response.status})`)
  return new Uint8Array(await response.arrayBuffer())
}

function drawingCanvas(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('Lecture de plaque : canvas indisponible')
  context.imageSmoothingQuality = 'high'
  return context
}

export async function createPlateEngine() {
  const [detectorModel, readerModel] = await Promise.all([download(detectorUrl), download(readerUrl), download(runtimeWasm), download(runtimeMjs)])
  ort.env.wasm.numThreads = 1 // pas d'en-têtes COOP/COEP sur le site
  ort.env.wasm.proxy = true // calcul dans un worker : l'écran reste fluide (jusqu'à 0,2 s de blocage par image sinon, sur PC)
  ort.env.wasm.wasmPaths = { mjs: runtimeMjs, wasm: runtimeWasm }
  // Modèles déjà optimisés à la fabrication
  const options: ort.InferenceSession.SessionOptions = { executionProviders: ['wasm'], graphOptimizationLevel: 'disabled' }
  const [detector, reader] = await withTimeout(Promise.all([
    ort.InferenceSession.create(detectorModel, options),
    ort.InferenceSession.create(readerModel, options),
  ]), START_TIMEOUT_MS)
  const square = drawingCanvas(DETECTOR_SIZE, DETECTOR_SIZE)
  square.imageSmoothingQuality = 'low' // réglage par défaut du navigateur, celui de la mesure du spike
  const crop = drawingCanvas(CROP_WIDTH, CROP_HEIGHT)

  /** Plus grande plaque de l'image, ou `null`. */
  async function detect(source: HTMLCanvasElement): Promise<Box | null> {
    const ratio = Math.min(DETECTOR_SIZE / source.height, DETECTOR_SIZE / source.width)
    const width = Math.round(source.width * ratio)
    const height = Math.round(source.height * ratio)
    const dx = (DETECTOR_SIZE - width) / 2
    const dy = (DETECTOR_SIZE - height) / 2
    square.fillStyle = 'rgb(114,114,114)'
    square.fillRect(0, 0, DETECTOR_SIZE, DETECTOR_SIZE)
    square.drawImage(source, Math.round(dx - 0.1), Math.round(dy - 0.1), width, height)
    const pixels = square.getImageData(0, 0, DETECTOR_SIZE, DETECTOR_SIZE).data
    const count = DETECTOR_SIZE * DETECTOR_SIZE
    const input = new Float32Array(3 * count)
    for (let i = 0; i < count; i++) {
      input[i] = pixels[4 * i] / 255
      input[count + i] = pixels[4 * i + 1] / 255
      input[2 * count + i] = pixels[4 * i + 2] / 255
    }
    const { output0 } = await detector.run({ images: new ort.Tensor('float32', input, [1, 3, DETECTOR_SIZE, DETECTOR_SIZE]) })
    const rows = output0.data as Float32Array // lot, x1, y1, x2, y2, classe, score
    let largest: Box | null = null
    let largestArea = -Infinity
    for (let row = 0; row < rows.length; row += 7) {
      if (rows[row + 6] < MIN_DETECTION) continue
      const box = {
        x1: (rows[row + 1] - dx) / ratio, y1: (rows[row + 2] - dy) / ratio,
        x2: (rows[row + 3] - dx) / ratio, y2: (rows[row + 4] - dy) / ratio,
      }
      const area = (box.x2 - box.x1) * (box.y2 - box.y1)
      if (area > largestArea) {
        largest = box
        largestArea = area
      }
    }
    return largest
  }

  /** Lit ce qui est dessiné dans `crop`. */
  async function readCrop(): Promise<Reading> {
    const pixels = crop.getImageData(0, 0, CROP_WIDTH, CROP_HEIGHT).data
    const input = new Uint8Array(CROP_WIDTH * CROP_HEIGHT * 3)
    for (let i = 0, j = 0; i < pixels.length; i += 4) {
      input[j++] = pixels[i]
      input[j++] = pixels[i + 1]
      input[j++] = pixels[i + 2]
    }
    const { plate: output } = await reader.run({ input: new ort.Tensor('uint8', input, [1, CROP_HEIGHT, CROP_WIDTH, 3]) })
    const probabilities = output.data as Float32Array
    let text = ''
    const confidences: number[] = []
    for (let slot = 0; slot < output.dims[1]; slot++) {
      const row = slot * ALPHABET.length
      let best = 0
      for (let k = 1; k < ALPHABET.length; k++) if (probabilities[row + k] > probabilities[row + best]) best = k
      text += ALPHABET[best]
      confidences.push(probabilities[row + best])
    }
    const plate = text.replace(/_+$/, '')
    return { plate: fixPlate(plate), conf: plate ? Math.min(...confidences.slice(0, plate.length)) : 0 }
  }

  async function readBox(source: HTMLCanvasElement, box: Box, margin = 0): Promise<Reading> {
    const mx = (box.x2 - box.x1) * margin
    const my = (box.y2 - box.y1) * margin
    const x = Math.max(0, Math.floor(box.x1 - mx))
    const y = Math.max(0, Math.floor(box.y1 - my))
    const width = Math.min(source.width, Math.floor(box.x2 + mx)) - x
    const height = Math.min(source.height, Math.floor(box.y2 + my)) - y
    if (width < 2 || height < 2) return { plate: '', conf: 0 }
    crop.setTransform(1, 0, 0, 1, 0, 0)
    crop.clearRect(0, 0, CROP_WIDTH, CROP_HEIGHT)
    crop.drawImage(source, x, y, width, height, 0, 0, CROP_WIDTH, CROP_HEIGHT)
    return readCrop()
  }

  /** Boîte tournée de `degrees` autour de son centre. Une plaque w × h penchée tient dans une boîte droite
   * W = w·cos + h·sin sur H = w·sin + h·cos. */
  async function readTilted(source: HTMLCanvasElement, box: Box, degrees: number): Promise<Reading> {
    const W = box.x2 - box.x1
    const H = box.y2 - box.y1
    const angle = (Math.abs(degrees) * Math.PI) / 180
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    const determinant = cos * cos - sin * sin
    let width = (W * cos - H * sin) / determinant
    let height = (H * cos - W * sin) / determinant
    if (!(width > 8 && height > 4)) { // boîte trop serrée : proportions d'une plaque
      width = W / (cos + 0.35 * sin)
      height = width * 0.3
    }
    crop.setTransform(1, 0, 0, 1, 0, 0)
    crop.clearRect(0, 0, CROP_WIDTH, CROP_HEIGHT)
    crop.translate(CROP_WIDTH / 2, CROP_HEIGHT / 2)
    crop.scale(CROP_WIDTH / width, CROP_HEIGHT / height)
    crop.rotate((degrees * Math.PI) / 180)
    crop.drawImage(source, -(box.x1 + W / 2), -(box.y1 + H / 2))
    return readCrop()
  }

  return {
    /** Lit une image. `previous` : zone de la dernière lecture acceptée, relue d'abord. `tryTilts` : sans capteur, essais
     * penchés quand une plaque est vue mais refusée. */
    async readFrame(source: HTMLCanvasElement, { previous, tryTilts }: { previous: Box | null; tryTilts: boolean }): Promise<FrameReading> {
      if (previous) {
        const again = await readBox(source, previous, REREAD_MARGIN)
        if (isAccepted(again)) return { ...again, box: previous, accepted: true }
      }
      const box = await detect(source)
      if (!box) return { plate: '', conf: 0, box: null, accepted: false }
      const straight = await readBox(source, box)
      if (isAccepted(straight) || !tryTilts) return { ...straight, box, accepted: isAccepted(straight) }
      let best: Reading | null = null
      for (const degrees of TILTS) {
        const tilted = await readTilted(source, box, degrees)
        if (isAccepted(tilted) && tilted.conf > (best?.conf ?? 0)) best = tilted
      }
      return { ...(best ?? straight), box, accepted: !!best }
    },
    /** Rend la mémoire des deux modèles. */
    async release() {
      await Promise.all([detector.release(), reader.release()])
    },
  }
}

export type PlateEngine = Awaited<ReturnType<typeof createPlateEngine>>
