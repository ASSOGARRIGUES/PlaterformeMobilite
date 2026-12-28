import { describe, it, expect } from 'vitest'
import { emptyDraft } from '../offline/types'
import { openSheetRows } from '../components/garage/dashboard/openSheetRows'
import { offlineSheet, state } from './fixtures/offlineSheet'

const vehicle = (imat: string) => ({ imat })
const server = (id: number, imat: string, over = {}) => ({ id, created_at: '2026-12-27T08:00:00Z', current_step: 3, vehicle: vehicle(imat), ...over })
const pending = (id: number, imat: string, over = {}) => {
  const wanted = state({ fields: { ...emptyDraft(), startMileage: 100 }, currentStep: 5 })
  const sheet = offlineSheet({ id, wanted, draft: wanted, ...over })
  return { ...sheet, refs: { ...sheet.refs, vehicle: { ...sheet.refs.vehicle, imat } } }
}

describe('openSheetRows : bloc « Fiches en cours » (story 6.1, E7-B)', () => {
  it('attention requise, terminé, commencé, puis les interventions ; chaque ligne dit pourquoi', () => {
    const rows = openSheetRows(
      [
        pending(1, 'AA-111-AA'),
        pending(2, 'BB-222-BB', { failure: { code: 'sheet_deleted', message: '' } }),
        pending(3, 'CC-333-CC', { finishedAt: '2026-12-27T09:00:00Z' }),
      ],
      [server(1, 'AA-111-AA'), server(2, 'BB-222-BB'), server(4, 'DD-444-DD')],
      [server(7, 'EE-555-EE')],
    )
    expect(rows.map((row) => [row.imat, row.text])).toEqual([
      ['BB-222-BB', 'Contrôle · supprimé par un collègue'],
      ['CC-333-CC', 'Contrôle terminé · attend le réseau'],
      ['AA-111-AA', 'Contrôle commencé · étape 5 sur 7 · pas encore envoyé'],
      ['DD-444-DD', 'Contrôle commencé · étape 3 sur 7'],
      ['EE-555-EE', expect.stringMatching(/^Intervention · ouverte /)],
    ])
    expect(rows[0].tone).toBe('attention')
    expect(rows.find((row) => row.text.includes('Refusé'))).toBeUndefined()
  })

  it('une fiche du téléphone et du serveur n’apparaît qu’une fois', () => {
    const rows = openSheetRows([pending(1, 'AA-111-AA')], [server(1, 'AA-111-AA')], [])
    expect(rows).toHaveLength(1)
  })

  it('copie sans rien en attente, absente du serveur : validée ou supprimée ailleurs, masquée ; serveur pas encore lu : gardée', () => {
    const drained = offlineSheet({ id: 5 })
    expect(openSheetRows([drained], [], [])).toEqual([])
    expect(openSheetRows([drained], undefined, undefined)).toHaveLength(1)
    // Saisies en attente : toujours visibles, même absentes du serveur
    expect(openSheetRows([pending(6, 'FF-666-FF')], [], [])).toHaveLength(1)
  })
})
