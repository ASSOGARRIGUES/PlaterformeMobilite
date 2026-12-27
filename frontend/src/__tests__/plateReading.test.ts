import { describe, expect, it } from 'vitest'
import {
  betterRejected, confirmedPlate, fixPlate, formatPlate, isAccepted, scanZone, sensorAngle,
} from '../components/Vehicle/plateScan/plateReading'

describe('fixPlate : correction par position', () => {
  it('chiffres attendus au milieu, lettres autour', () => {
    expect(fixPlate('A8O2BC0')).toBe('AB028CO')
    expect(fixPlate('0BO1ZC8')).toBe('OB012CB')
    expect(fixPlate('ABI5SCD')).toBe('AB155CD')
    expect(fixPlate('8B123CD')).toBe('BB123CD')
  })
  it('longueur différente de 7 : inchangée', () => expect(fixPlate('AB12OCD8')).toBe('AB12OCD8'))
})

describe('isAccepted', () => {
  it('format SIV et confiance de 0,9 au moins', () => {
    expect(isAccepted({ plate: 'AB123CD', conf: 0.9 })).toBe(true)
    expect(isAccepted({ plate: 'AB123CD', conf: 0.899 })).toBe(false)
  })
  it('I, O et U refusés, longueur et vide aussi', () => {
    for (const plate of ['AI123CD', 'AO123CD', 'AB123CU', 'AB12CD', '']) expect(isAccepted({ plate, conf: 1 })).toBe(false)
  })
})

describe('formatPlate', () => {
  it('AB-123-CD', () => expect(formatPlate('AB123CD')).toBe('AB-123-CD'))
  it('lecture incomplète : telle quelle', () => expect(formatPlate('AB123')).toBe('AB123'))
})

describe('confirmedPlate : 2 des 3 dernières images', () => {
  it('une lecture refusée entre deux ne gêne pas', () => expect(confirmedPlate(['AB123CD', null, 'AB123CD'])).toBe('AB123CD'))
  it('une seule lecture, ou deux plaques différentes : non', () => {
    expect(confirmedPlate(['AB123CD'])).toBeNull()
    expect(confirmedPlate(['AB123CD', 'EF456GH'])).toBeNull()
    expect(confirmedPlate([null, null, null])).toBeNull()
  })
  it('une lecture plus ancienne que 3 images est oubliée', () => expect(confirmedPlate(['AB123CD', null, null, 'AB123CD'])).toBeNull())
  it('la dernière image doit être celle de la plaque', () => expect(confirmedPlate(['AB123CD', 'AB123CD', null])).toBeNull())
})

describe('betterRejected', () => {
  it('garde la plus sûre, 5 caractères au moins', () => {
    const first = betterRejected(null, { plate: 'AB123CD', conf: 0.6 })
    expect(first).toEqual({ plate: 'AB123CD', conf: 0.6 })
    expect(betterRejected(first, { plate: 'EF456GH', conf: 0.5 })).toBe(first)
    expect(betterRejected(first, { plate: 'AB128CD', conf: 0.8 })?.plate).toBe('AB128CD')
    expect(betterRejected(null, { plate: 'AB12', conf: 0.8 })).toBeNull()
    expect(betterRejected(null, { plate: '', conf: 0 })).toBeNull()
  })
  it('caractères non lus retirés, et non comptés', () => {
    expect(betterRejected(null, { plate: 'AB_23CD', conf: 0.6 })?.plate).toBe('AB23CD')
    expect(betterRejected(null, { plate: 'AB__3C', conf: 0.6 })).toBeNull()
  })
})

describe('scanZone : partie visible sous object-fit: cover', () => {
  it("flux plus large que l'écran : côtés coupés, zone centrée à 42 %", () => {
    // Écran 300 × 600, flux 1000 × 1000 : échelle 0,6, visible 500 × 1000
    const zone = scanZone({ width: 1000, height: 1000 }, { width: 300, height: 600 })
    expect(zone).toEqual({ x: 250, y: 1000 * 0.42 - 375 / 2, width: 500, height: 375 })
  })
  it("flux plus haut que l'écran : haut et bas coupés", () => {
    // Écran 400 × 400, flux 400 × 800 : visible 400 × 400 à partir de y = 200
    const zone = scanZone({ width: 400, height: 800 }, { width: 400, height: 400 })
    expect(zone).toEqual({ x: 0, y: 218, width: 400, height: 300 })
  })
  it('la zone ne sort jamais de la partie visible', () => {
    // Écran très bas : hauteur visible inférieure aux ¾ de la largeur
    expect(scanZone({ width: 1000, height: 1000 }, { width: 400, height: 200 })).toEqual({ x: 0, y: 250, width: 1000, height: 500 })
    // 42 % remonterait la zone au-dessus du bord : elle est ramenée au bord
    expect(scanZone({ width: 1000, height: 1000 }, { width: 400, height: 340 }).y).toBe(75)
  })
})

describe('sensorAngle', () => {
  const upright = { x: 0, y: 9.8, at: 1000 }
  it('téléphone droit : 0 ; penché : angle signé', () => {
    expect(sensorAngle(upright, 1500, 0)).toBe(0)
    expect(sensorAngle({ x: 9.8 / Math.SQRT2, y: 9.8 / Math.SQRT2, at: 1000 }, 1500, 0)).toBeCloseTo(45)
    expect(sensorAngle({ x: -9.8 / Math.SQRT2, y: 9.8 / Math.SQRT2, at: 1000 }, 1500, 0)).toBeCloseTo(-45)
  })
  it('indisponible : absent, périmé, à plat, non fini, écran tourné', () => {
    expect(sensorAngle(null, 1500, 0)).toBeNull()
    expect(sensorAngle(upright, 2001, 0)).toBeNull()
    expect(sensorAngle({ x: 1, y: 2, at: 1000 }, 1500, 0)).toBeNull()
    expect(sensorAngle({ x: NaN, y: 9.8, at: 1000 }, 1500, 0)).toBeNull()
    expect(sensorAngle({ x: null, y: null, at: 1000 }, 1500, 0)).toBeNull()
    expect(sensorAngle(upright, 1500, 90)).toBeNull()
  })
})
