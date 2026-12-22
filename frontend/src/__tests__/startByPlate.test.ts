import { describe, expect, it } from 'vitest'
import { isExactPlate, normalizePlate, plateMatchRange } from '../components/Vehicle/plate'
import { alreadyStartedLabel, availableKinds } from '../components/garage/start/sheetKinds'
import { PermissionType } from '../types/PermissionType'

describe('normalizePlate', () => {
  it('majuscules, sans tirets ni espaces', () => {
    expect(normalizePlate('ab-123 cd')).toBe('AB123CD')
    expect(normalizePlate(' AB  12 ')).toBe('AB12')
    expect(normalizePlate('-')).toBe('')
    expect(normalizePlate(undefined)).toBe('')
  })
})

describe('isExactPlate', () => {
  it('plaque entière, avec ou sans tirets', () => {
    expect(isExactPlate('ab123cd', 'AB-123-CD')).toBe(true)
    expect(isExactPlate('AB-123-CD', 'AB123CD')).toBe(true)
    expect(isExactPlate('AB123C', 'AB-123-CD')).toBe(false)
    expect(isExactPlate(' - ', '')).toBe(false)
  })
})

describe('plateMatchRange', () => {
  it('au début, tirets compris', () => {
    expect(plateMatchRange('AB-123-CD', 'ab123')).toEqual([0, 6])
  })
  it('au milieu', () => {
    expect(plateMatchRange('AB-123-CD', '3c')).toEqual([5, 8])
    expect(plateMatchRange('AB123CD', 'B-12')).toEqual([1, 4])
  })
  it('plaque entière', () => {
    expect(plateMatchRange('AB-123-CD', 'AB 123 CD')).toEqual([0, 9])
  })
  it('aucune correspondance ou recherche vide', () => {
    expect(plateMatchRange('AB-123-CD', 'Peugeot')).toBeNull()
    expect(plateMatchRange('AB-123-CD', '-')).toBeNull()
  })
})

describe('availableKinds', () => {
  const can = (...perms: PermissionType[]) => (perm: PermissionType) => perms.includes(perm)
  it('une tuile par droit', () => {
    expect(availableKinds(can('garage.manage_inspection', 'garage.manage_intervention'))).toEqual(['inspection', 'intervention'])
    expect(availableKinds(can('garage.manage_intervention'))).toEqual(['intervention'])
    expect(availableKinds(can('garage.manage_inspection'))).toEqual(['inspection'])
    expect(availableKinds(can())).toEqual([])
  })
})

describe('alreadyStartedLabel', () => {
  const now = '2026-12-22T12:00:00Z'
  it('contrôle : depuis quand et étape', () => {
    const sheet = { created_at: '2026-12-22T10:00:00Z', current_step: 4, created_by: { id: 1, first_name: 'SIMON' } }
    expect(alreadyStartedLabel('inspection', sheet, 1, now)).toBe('Contrôle déjà commencé il y a 2 heures · étape 4 · Éclairage')
  })
  it("intervention d'un collègue", () => {
    const sheet = { created_at: '2026-12-19T12:00:00Z', current_step: 2, created_by: { id: 2, first_name: 'paul' } }
    expect(alreadyStartedLabel('intervention', sheet, 1, now)).toBe('Intervention déjà commencée par Paul il y a 3 jours')
  })
  it("identité pas encore chargée : personne n'est nommé", () => {
    const sheet = { created_at: '2026-12-22T10:00:00Z', created_by: { id: 2, first_name: 'paul' } }
    expect(alreadyStartedLabel('intervention', sheet, undefined, now)).toBe('Intervention déjà commencée il y a 2 heures')
  })
  it("horloge du téléphone en retard : jamais dans le futur", () => {
    const sheet = { created_at: '2026-12-22T12:00:30Z', created_by: { id: 1 } }
    expect(alreadyStartedLabel('intervention', sheet, 1, now)).toBe('Intervention déjà commencée il y a quelques secondes')
  })
})
