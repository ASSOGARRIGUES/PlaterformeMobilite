// Copie dans public/ocr/<version de tesseract.js>/ les fichiers servis par notre site (story 4.2, D3 : aucun CDN).
// Lancé avant `dev` et `build` (scripts predev / prebuild). public/ocr/ n'est pas versionné.
// Le dossier porte la version : après une mise à jour, l'ancien cache PWA (CacheFirst) n'est plus jamais servi.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(join(root, 'package.json'))
// Résolution par Node (et non par chemin codé en dur) : tesseract.js-core peut être sous tesseract.js/node_modules
const tesseractPkg = require.resolve('tesseract.js/package.json')
const tesseract = dirname(tesseractPkg)
const core = dirname(createRequire(tesseractPkg).resolve('tesseract.js-core/package.json'))
const fra = dirname(require.resolve('@tesseract.js-data/fra/package.json'))
const { version } = JSON.parse(readFileSync(tesseractPkg, 'utf8'))

const base = join(root, 'public', 'ocr')
rmSync(base, { recursive: true, force: true })
const out = join(base, version)
mkdirSync(join(out, 'lang'), { recursive: true })

// Worker de tesseract.js
copyFileSync(join(tesseract, 'dist', 'worker.min.js'), join(out, 'worker.min.js'))
// Core WebAssembly, variantes LSTM seulement (moteur utilisé), avec et sans SIMD : le worker choisit selon l'appareil
const cores = readdirSync(core).filter((file) => /^tesseract-core(-simd|-relaxedsimd)?-lstm\.wasm\.js$/.test(file))
if (cores.length === 0) throw new Error(`Aucun core LSTM dans ${core}`)
for (const file of cores) copyFileSync(join(core, file), join(out, file))
// Modèle français « best_int » (0,7 Mo, entiers : rapide sur téléphone), quel que soit le dossier de version du paquet
const model = readdirSync(fra).map((dir) => join(fra, dir, 'fra.traineddata.gz')).filter((file) => /best_int/.test(file) && existsSync(file))[0]
if (!model) throw new Error(`Modèle fra « best_int » introuvable dans ${fra}`)
copyFileSync(model, join(out, 'lang', 'fra.traineddata.gz'))
console.log(`OCR : fichiers de tesseract.js ${version} copiés dans public/ocr/${version}/`)

// Décodeurs WebAssembly de pdf.js (JBIG2, JPEG 2000, CCITT des PDF scannés…) : sans eux, les pages scannées s'affichent
// brouillées ou vides (revue epic 4). Dossier à la version de pdf.js, pour la même raison de cache PWA.
const pdfjsPkg = require.resolve('pdfjs-dist/package.json')
const pdfjsVersion = JSON.parse(readFileSync(pdfjsPkg, 'utf8')).version
const pdfjsOut = join(base, `pdfjs-${pdfjsVersion}`)
mkdirSync(pdfjsOut, { recursive: true })
const wasmDir = join(dirname(pdfjsPkg), 'wasm')
for (const file of readdirSync(wasmDir).filter((f) => /^(jbig2|openjpeg|qcms)/.test(f))) copyFileSync(join(wasmDir, file), join(pdfjsOut, file))
console.log(`OCR : décodeurs de pdf.js ${pdfjsVersion} copiés dans public/ocr/pdfjs-${pdfjsVersion}/`)
