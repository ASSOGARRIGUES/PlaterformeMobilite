import { describe, it, expect } from 'vitest'
import { AlertTrigger, DashboardVehicle } from '../types/garage'
import { countByFilter, filterRows, flattenDashboard, groupByVehicle, rowFilter, sortRows, vehicleUrl } from '../components/garage/dashboard/dashboardUtils'

const trigger = (code: string, due: number | null = null, key = code): AlertTrigger =>
  ({ code, key, label: key, title: key, detail: '', action: 'Faire', due_in_days: due })

// Les enums du schéma se comparent à leurs valeurs : des chaînes suffisent pour décrire les cas
const vehicle = (imat: string, level: string, triggers: AlertTrigger[], to_plan: AlertTrigger[] = [],
  status = 'available'): DashboardVehicle =>
  ({ id: imat.length + imat.charCodeAt(0), imat, label: 'Renault Clio', type: 'voiture', status, action_name: 'A',
    mad_end_date: null, level, triggers, to_plan, open_intervention_id: null }) as DashboardVehicle

const keys = (rows: ReturnType<typeof flattenDashboard>) => rows.map((row) => `${row.vehicle.imat}/${row.item.key}`)

describe('flattenDashboard', () => {
  it('une ligne par déclencheur puis par « à prévoir », bloquants marqués', () => {
    const rows = flattenDashboard([
      vehicle('AA', 'blocking', [trigger('wear_critical')], [trigger('to_plan', null, 'to_plan:1')], 'maintenance'),
      vehicle('BB', 'imminent', [trigger('task_overdue'), trigger('open_sheet_stale')]),
    ])
    expect(keys(rows)).toEqual(['AA/wear_critical', 'AA/to_plan:1', 'BB/task_overdue', 'BB/open_sheet_stale'])
    expect(rows.map((row) => [row.blocking, row.isToPlan])).toEqual([[true, false], [false, true], [false, false], [false, false]])
  })
})

describe('sortRows', () => {
  it('gravité, puis échéance (sans échéance à la fin), puis immatriculation', () => {
    const rows = flattenDashboard([
      vehicle('ZZ', 'to_plan', [], [trigger('to_plan', -100, 'to_plan:9')], 'maintenance'),
      vehicle('CC', 'imminent', [trigger('task_overdue', null)]),
      vehicle('BB', 'imminent', [trigger('ct_expiring_soon', 4)]),
      vehicle('AA', 'imminent', [trigger('task_overdue', null), trigger('wear_alert', 10)]),
      vehicle('DD', 'blocking', [trigger('ct_immobilized', 3)]),
      vehicle('EE', 'blocking', [trigger('wear_critical', null), trigger('critical_task_overdue', -5)]),
      vehicle('FF', 'ongoing', [trigger('open_sheet', null)]),
    ])
    expect(keys(sortRows(rows))).toEqual([
      'EE/critical_task_overdue', 'DD/ct_immobilized', 'EE/wear_critical',
      'BB/ct_expiring_soon', 'AA/wear_alert', 'AA/task_overdue', 'CC/task_overdue', 'FF/open_sheet',
      'ZZ/to_plan:9',
    ])
  })
})

describe('groupByVehicle', () => {
  const rows = flattenDashboard([
    vehicle('A', 'to_plan', [], [trigger('to_plan', null, 'to_plan:1')], 'maintenance'),
    vehicle('BB', 'imminent', [trigger('wear_alert'), trigger('ct_expiring_soon', 4)]),
    vehicle('CCC', 'blocking', [trigger('wear_critical'), trigger('critical_task_overdue', -50)],
      [trigger('to_plan', -90, 'to_plan:2')], 'maintenance'),
    vehicle('DDDD', 'blocking', [trigger('ct_immobilized', 3)], [], 'rented'),
    vehicle('EEEEE', 'imminent', [trigger('task_overdue', -200)], [], 'rented'),
  ])

  it('en MàD malgré un blocage d\'abord, puis le rang du travail le plus grave et le plus en retard', () => {
    expect(groupByVehicle(rows).map(({ vehicle: { imat }, tasks }) => [imat, tasks.map((task) => task.item.key)])).toEqual([
      ['DDDD', ['ct_immobilized']],
      ['CCC', ['critical_task_overdue', 'wear_critical', 'to_plan:2']],
      ['EEEEE', ['task_overdue']],
      ['BB', ['ct_expiring_soon', 'wear_alert']],
      ['A', ['to_plan:1']],
    ])
  })

  it('avec un filtre : le rang et l\'onglet suivent les seuls travaux affichés', () => {
    const fleet = flattenDashboard([
      vehicle('A', 'imminent', [trigger('task_overdue', -100), trigger('ct_expiring_soon', 20)]),
      vehicle('BB', 'imminent', [trigger('ct_expiring_soon', 5)]),
    ])
    const order = (filter: 'all' | 'ct') => groupByVehicle(filterRows(fleet, filter, false))
      .map((group) => [group.vehicle.imat, vehicleUrl(group).split('tab=')[1]])
    expect(order('all')).toEqual([['A', 'maintenance'], ['BB', 'technical-controls']])
    expect(order('ct')).toEqual([['BB', 'technical-controls'], ['A', 'technical-controls']])
  })

  it('véhicules en MàD masqués : l\'ordre des autres ne change pas', () => {
    expect(groupByVehicle(filterRows(rows, 'all', true)).map((group) => group.vehicle.imat)).toEqual(['CCC', 'BB', 'A'])
  })

  it('ouvre la fiche sur l\'onglet du premier travail', () => {
    const urls = groupByVehicle(rows).map(vehicleUrl)
    expect(urls[0]).toMatch(/^\/vehicle\/\d+\?tab=technical-controls$/)
    expect(urls[1]).toMatch(/\?tab=maintenance$/)
  })
})

describe('filtres', () => {
  const rows = flattenDashboard([
    vehicle('AA', 'blocking', [trigger('ct_immobilized'), trigger('km_since_last_intervention')], [trigger('to_plan', null, 'to_plan:1')], 'maintenance'),
    vehicle('BB', 'imminent', [trigger('wear_alert'), trigger('code_inconnu')], [], 'rented'),
    vehicle('CC', 'ongoing', [trigger('open_sheet')]),
  ])

  it('type de chaque ligne ; un code inconnu n\'a pas de type', () => {
    expect(rows.map(rowFilter)).toEqual(['ct', 'entretien', 'to_plan', 'usure', null, 'fiche'])
  })

  it('comptes par filtre, le code inconnu seulement dans « Tout »', () => {
    expect(countByFilter(rows)).toEqual({ all: 6, ct: 1, usure: 1, entretien: 1, fiche: 1, to_plan: 1 })
  })

  it('filtre par type et masque les véhicules à disposition', () => {
    expect(keys(filterRows(rows, 'ct', false))).toEqual(['AA/ct_immobilized'])
    expect(keys(filterRows(rows, 'all', true))).toEqual(['AA/ct_immobilized', 'AA/km_since_last_intervention', 'AA/to_plan:1', 'CC/open_sheet'])
    expect(countByFilter(filterRows(rows, 'all', true)).usure).toBe(0)
  })
})
