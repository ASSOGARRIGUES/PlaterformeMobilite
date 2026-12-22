/** Plaques d'immatriculation, côté front : même règle que backend/garage/plates.py (story 9.1, D10). */

const SEPARATORS = /[-\s]+/g

/** Majuscules, sans tirets ni espaces : « ab 123-cd » → « AB123CD ». */
export const normalizePlate = (text: string | null | undefined) => (text ?? '').replace(SEPARATORS, '').toUpperCase()

/** Vrai si la saisie est la plaque entière (tirets et espaces ignorés). */
export const isExactPlate = (input: string, imat: string) => {
  const typed = normalizePlate(input)
  return typed !== '' && typed === normalizePlate(imat)
}

/** Partie de `imat` qui correspond à la recherche, tirets compris : « ab123 » dans « AB-123-CD » → [0, 6).
 * `null` si la recherche normalisée est vide ou n'est pas contenue dans la plaque normalisée. */
export function plateMatchRange(imat: string, search: string): [number, number] | null {
  const wanted = normalizePlate(search)
  if (!wanted) return null
  // Position de chaque caractère utile de la plaque dans le texte d'origine
  const positions: number[] = []
  let compact = ''
  for (let i = 0; i < imat.length; i++) {
    if (/[-\s]/.test(imat[i])) continue
    positions.push(i)
    compact += imat[i].toUpperCase()
  }
  const start = compact.indexOf(wanted)
  if (start < 0) return null
  return [positions[start], positions[start + wanted.length - 1] + 1]
}
