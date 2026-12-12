/**
 * Réglages de la lecture automatique du PV (story 4.2).
 *
 * PV_OCR_ENABLED : lecture des photos et des PDF scannés par OCR (tesseract.js). À false (décision B du spike),
 * seuls les PDF à couche texte sont lus et tesseract n'est jamais téléchargé.
 */
export const PV_OCR_ENABLED = true

/**
 * Fichiers de tesseract.js servis par notre site (copiés par scripts/copy-ocr-assets.mjs), jamais par un CDN. Le dossier
 * porte la version de tesseract.js : une mise à jour change l'URL, donc le cache PWA (CacheFirst) ne sert jamais
 * un ancien worker avec un nouveau code.
 */
const OCR_DIR = `/ocr/${typeof __OCR_ASSETS_VERSION__ === 'string' ? __OCR_ASSETS_VERSION__ : 'dev'}`
export const OCR_PATHS = {
  workerPath: `${OCR_DIR}/worker.min.js`,
  corePath: OCR_DIR,
  langPath: `${OCR_DIR}/lang`,
}

/** Couche texte d'un PDF gardée si elle donne au moins ce nombre de champs (sinon OCR des pages). */
export const MIN_FIELDS_TEXT_LAYER = 4
/** OCR : on essaie les autres orientations (180°, 90°, 270°) si la première lecture donne moins de champs. */
export const MIN_FIELDS_BEFORE_ROTATION = 3
/** Un PV fait une ou deux pages : on lit au plus ces premières pages (performances sur téléphone). */
export const MAX_PDF_PAGES = 3
/** PDF scanné : l'OCR lit au plus ces premières pages (la 2e porte souvent la suite des défaillances). */
export const MAX_OCR_PAGES = 2
/** Plus grand côté d'une image passée à l'OCR (px) : au-delà, réduite (spike : 1600 lit moins bien, 12 Mpx coûte trop). */
export const OCR_MAX_SIDE = 2600
/** Une image de PDF d'au moins cette taille (px) indique une page scannée ; un logo est plus petit. */
export const SCAN_IMAGE_MIN_PX = 1000
/** OCR : confiance (0–100) au-dessus de laquelle l'orientation est bonne, même si peu de champs sont lus. */
export const OCR_ORIENTATION_OK = 70
/** Échelle de rendu d'une page PDF pour l'OCR (1 = 72 dpi ; 2,5 ≈ 180 dpi). */
export const PDF_OCR_SCALE = 2.5
/** Confiance tesseract (0–100) en dessous de laquelle un champ lu est « à vérifier ». */
export const OCR_WORD_CONFIDENCE = 75
