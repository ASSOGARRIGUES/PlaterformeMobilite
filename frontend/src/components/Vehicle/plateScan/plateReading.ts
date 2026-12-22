/**
 * Lecture d'une plaque dans l'image de la caméra (story 9.3) : règles et géométrie, sans le moteur. Réglages du spike 9.2,
 * mesurés sur de vraies plaques : ne pas les changer sans refaire la mesure.
 */

export type Box = { x1: number; y1: number; x2: number; y2: number }
/** Plaque lue, sans tirets, et sa confiance (celle du caractère le moins sûr). */
export type Reading = { plate: string; conf: number }

/** Jamais moins : en dessous, des plaques fausses passent. */
const MIN_CONFIDENCE = 0.9
const MIN_REJECTED_CHARS = 5
/** Centre du viseur, en part de la hauteur de l'image : la zone lue est centrée dessus. */
export const AIM_CENTER = 0.42

// Le SIV n'emploie jamais I, O, U
const SIV = /^[A-HJ-NP-TV-Z]{2}\d{3}[A-HJ-NP-TV-Z]{2}$/
const TO_DIGIT: Record<string, string> = { O: '0', Q: '0', D: '0', I: '1', L: '1', Z: '2', S: '5', B: '8', G: '6', T: '7', A: '4' }
const TO_LETTER: Record<string, string> = { 0: 'O', 1: 'I', 2: 'Z', 5: 'S', 8: 'B', 6: 'G', 7: 'T', 4: 'A' }

/** Correction par le format SIV : chiffres attendus au milieu, lettres autour. */
export const fixPlate = (plate: string) =>
  plate.length !== 7 ? plate : [...plate].map((char, i) => (i >= 2 && i <= 4 ? TO_DIGIT[char] : TO_LETTER[char]) ?? char).join('')

export const isAccepted = ({ plate, conf }: Reading) => conf >= MIN_CONFIDENCE && SIV.test(plate)

/** « AB123CD » → « AB-123-CD » ; une lecture incomplète reste telle quelle. */
export const formatPlate = (plate: string) => (plate.length === 7 ? `${plate.slice(0, 2)}-${plate.slice(2, 5)}-${plate.slice(5)}` : plate)

/** Plaque de la dernière image si elle est aussi sur une autre des 3 dernières ; `null` = image sans lecture acceptée. */
export function confirmedPlate(readings: (string | null)[]) {
  const recent = readings.slice(-3)
  const last = recent[recent.length - 1]
  return last && recent.filter((plate) => plate === last).length >= 2 ? last : null
}

/** Meilleure lecture refusée : la plus sûre, assez longue pour aider à taper, sans les caractères non lus (« _ »). */
export function betterRejected(best: Reading | null, { plate, conf }: Reading): Reading | null {
  const known = plate.replace(/_/g, '')
  return known.length >= MIN_REJECTED_CHARS && conf > (best?.conf ?? 0) ? { plate: known, conf } : best
}

type Size = { width: number; height: number }

/** Zone lue, en pixels de la vidéo : partie visible sous `object-fit: cover`, toute la largeur, hauteur des ¾ de la largeur. */
export function scanZone(video: Size, screen: Size) {
  const scale = Math.max(screen.width / video.width, screen.height / video.height)
  const width = screen.width / scale
  const visibleHeight = screen.height / scale
  const top = (video.height - visibleHeight) / 2
  const height = Math.min(visibleHeight, width * 0.75)
  const y = Math.max(top, Math.min(top + visibleHeight - height, top + visibleHeight * AIM_CENTER - height / 2))
  return { x: (video.width - width) / 2, y, width, height }
}

export type GravitySample = { x: number | null; y: number | null; at: number }

/** Inclinaison du téléphone (degrés), ou `null` si le capteur n'est pas fiable : pas de mesure depuis 1 s, téléphone à plat,
 * ou écran tourné (le navigateur a alors déjà tourné l'image). */
export function sensorAngle(sample: GravitySample | null, now: number, screenAngle: number) {
  if (!sample || screenAngle !== 0 || now - sample.at > 1000) return null
  const { x, y } = sample
  if (x === null || y === null || !Number.isFinite(x) || !Number.isFinite(y) || Math.hypot(x, y) < 4) return null
  return (Math.atan2(x, y) * 180) / Math.PI
}
