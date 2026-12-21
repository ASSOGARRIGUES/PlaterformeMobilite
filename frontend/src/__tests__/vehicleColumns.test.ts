import { describe, it, expect } from 'vitest'
import {
  availableVehicleColumns, defaultVehicleColumns, defaultVehicleSort, mobileTableColumns, visibleVehicleColumns,
} from '../vehicleColumns'

const GARAGISTE = ['garage.manage_intervention', 'garage.view_vehicle']
const REFERENT = ['garage.view_vehicle', 'api.change_vehicle']
const can = (perms: string[]) => (perm: unknown) => perms.includes(perm as string)

describe('colonnes de la page Véhicules (story 5.3)', () => {
  it('garagiste : les colonnes de l\'option C, Action seulement avec plusieurs Actions', () => {
    expect(defaultVehicleColumns(can(GARAGISTE), 2)).toEqual(['plate_model', 'action', 'status', 'kilometer', 'todo'])
    expect(defaultVehicleColumns(can(GARAGISTE), 1)).toEqual(['plate_model', 'status', 'kilometer', 'todo'])
    expect(defaultVehicleSort(can(GARAGISTE))).toBe('plate_model')
  })

  it('référent : les colonnes d\'avant la 5.3, dans le même ordre, et le même tri', () => {
    expect(defaultVehicleColumns(can(REFERENT), 2))
      .toEqual(['fleet_id', 'photo', 'type-icon', 'brand', 'modele', 'imat', 'status', 'actions'])
    expect(defaultVehicleSort(can(REFERENT))).toBe('fleet_id')
  })

  it('« À faire » n\'existe pas sans garage.view_vehicle, « Actions » sans api.change_vehicle', () => {
    const keys = availableVehicleColumns(can([])).map((column) => column.key)
    expect(keys).not.toContain('todo')
    expect(keys).not.toContain('actions')
    expect(availableVehicleColumns(can(REFERENT)).map((column) => column.key)).toContain('todo')
  })

  it('le choix gardé suit l\'ordre déclaré, ignore les colonnes non proposées et garde une plaque', () => {
    const available = availableVehicleColumns(can(REFERENT))
    const defaults = defaultVehicleColumns(can(REFERENT), 1)
    expect(visibleVehicleColumns(['todo', 'imat', 'kilometer'], available, defaults)).toEqual(['imat', 'kilometer', 'todo'])
    expect(visibleVehicleColumns(null, available, defaults)).toEqual(defaults)
    expect(visibleVehicleColumns(['status', 'inconnue' as never], available, defaults)).toEqual(['imat', 'status'])
    const sansTodo = availableVehicleColumns(can([]))
    expect(visibleVehicleColumns(['plate_model', 'todo'], sansTodo, ['imat'])).toEqual(['plate_model'])
  })
})

describe('mobileTableColumns', () => {
  it('Marque, Modèle et IMMAT remplacées par une seule « Plaque et modèle », à la place de la première', () => {
    expect(mobileTableColumns(['fleet_id', 'photo', 'type-icon', 'brand', 'modele', 'imat', 'status', 'actions']))
      .toEqual(['fleet_id', 'photo', 'type-icon', 'plate_model', 'status', 'actions'])
    expect(mobileTableColumns(['imat', 'status'])).toEqual(['plate_model', 'status'])
    expect(mobileTableColumns(['plate_model', 'brand', 'status'])).toEqual(['plate_model', 'status'])
    expect(mobileTableColumns(['fleet_id', 'status'])).toEqual(['fleet_id', 'status'])
  })
})
