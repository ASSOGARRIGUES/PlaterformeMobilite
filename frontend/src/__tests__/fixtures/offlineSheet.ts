import { emptyDraft, OfflineItem, OfflineSheet, SheetState } from '../../offline/types'

export const state = (over: Partial<SheetState> = {}): SheetState => ({
  fields: emptyDraft(),
  currentStep: 1,
  damageChoice: null,
  damages: [],
  tasks: [],
  ...over,
})

export const item = (over: Partial<OfflineItem> = {}): OfflineItem => ({
  localId: 'l1',
  serverId: null,
  description: '',
  photos: [],
  ...over,
})

/** Fiche gardée sur l'appareil, tout envoyé par défaut. */
export function offlineSheet(over: Partial<OfflineSheet> = {}): OfflineSheet {
  const base = state()
  return {
    id: 9,
    userId: 1,
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    refs: {
      vehicle: { id: 3, imat: 'AB-123-CD', brand: 'Peugeot', modele: '208', type: 'voiture', status: 'available', kilometer: 84000 },
      catalog: [],
      measurableTasks: [],
    },
    draft: base,
    wanted: base,
    synced: base,
    writtenAt: {},
    finishedAt: null,
    confirmedConditions: null,
    inflight: null,
    failure: null,
    updatedAt: '2026-12-28T08:00:00.000Z',
    ...over,
  }
}
