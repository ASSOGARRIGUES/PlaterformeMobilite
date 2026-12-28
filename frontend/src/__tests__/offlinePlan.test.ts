import { describe, expect, it } from 'vitest'
import { applyItemGone, applySuccess, draftDiffers, hasLocalChanges, isDrained, nextRequest, photoKey } from '../offline/plan'
import { damageToItem } from '../hooks/garage/offlineInspection'
import { emptyDraft } from '../offline/types'
import { item, offlineSheet, state } from './fixtures/offlineSheet'

describe('nextRequest : prochaine requête selon l’état (story 6.1)', () => {
  it('rien à envoyer : null, « Enregistré »', () => {
    const sheet = offlineSheet()
    expect(nextRequest(sheet)).toBeNull()
    expect(isDrained(sheet)).toBe(true)
  })

  it('champs modifiés : un seul PATCH, avec l’étape et l’heure de saisie', () => {
    const wanted = state({ fields: { ...emptyDraft(), startMileage: 84350, oil: true }, currentStep: 2 })
    const sheet = offlineSheet({ wanted, writtenAt: { start_mileage: '2026-12-28T08:01:00.000Z' } })
    const request = nextRequest(sheet)!
    expect(request).toMatchObject({ method: 'PATCH', path: 'garage/inspection/9/' })
    expect(request.body).toEqual({
      start_mileage: 84350, oil_ok: true, current_step: 2,
      written_at: { start_mileage: '2026-12-28T08:01:00.000Z', oil_ok: sheet.updatedAt, current_step: sheet.updatedAt },
    })
    expect(isDrained(sheet)).toBe(false)
  })

  it('kilométrage effacé : ne part pas, et la fiche n’attend pas sans fin', () => {
    const synced = state({ fields: { ...emptyDraft(), startMileage: 100 } })
    expect(nextRequest(offlineSheet({ synced, wanted: state() }))).toBeNull()
  })

  it('usures : toute la liste, triée', () => {
    const wanted = state({ fields: { ...emptyDraft(), wear: { 7: 4, 2: 9 } } })
    expect(nextRequest(offlineSheet({ wanted }))!.body!.wear_measurements).toEqual([{ catalog_task: 2, level: 9 }, { catalog_task: 7, level: 4 }])
  })

  it('ordre : champs, puis dégâts supprimés, créés, modifiés, photos, puis opérations', () => {
    const photo = { id: null, key: 'h:1', src: 'data:image/jpeg;base64,AAA' }
    let sheet = offlineSheet({
      synced: state({ damages: [item({ localId: 'old', serverId: 4, description: 'Choc' }), item({ localId: 'keep', serverId: 5, description: 'A' })] }),
      wanted: state({
        currentStep: 5, damageChoice: 'report',
        damages: [item({ localId: 'keep', serverId: 5, description: 'A bis', photos: [photo] }), item({ localId: 'new', description: 'Rayure' })],
        tasks: [item({ localId: 't', catalogTaskId: 3 })],
      }),
    })
    const order: string[] = []
    const ids: Record<string, number> = { new: 50, t: 60 }
    for (let i = 0; i < 10; i += 1) {
      const request = nextRequest(sheet)
      if (!request) break
      order.push(`${request.method} ${request.path}`)
      const data = request.op.type === 'create' ? { id: ids[request.op.localId] }
        : request.op.type === 'addPhoto' ? { id: 5, photos: [{ id: 77 }] } : { id: 5, photos: [] }
      sheet = applySuccess(sheet, request, 200, data)
    }
    expect(order).toEqual([
      'PATCH garage/inspection/9/',
      'DELETE garage/inspection/9/damages/4/',
      'POST garage/inspection/9/damages/',
      'PATCH garage/inspection/9/damages/5/',
      'PATCH garage/inspection/9/damages/5/',
      'POST garage/inspection/9/tasks/',
    ])
    expect(isDrained(sheet)).toBe(true)
    // L'identifiant de la photo est reporté, ses données quittent la base
    expect(sheet.wanted.damages[0].photos[0]).toEqual({ id: 77, key: 'h:1', src: null })
  })

  it('« Aucun dégât » : les dégâts déjà envoyés sont supprimés, rien n’est créé', () => {
    const sheet = offlineSheet({
      synced: state({ damages: [item({ localId: 'a', serverId: 4, description: 'x' })] }),
      wanted: state({ damageChoice: 'none', damages: [item({ localId: 'a', serverId: 4, description: 'x' }), item({ localId: 'b', description: 'y' })] }),
    })
    const request = nextRequest(sheet)!
    expect(request).toMatchObject({ method: 'DELETE', path: 'garage/inspection/9/damages/4/' })
    expect(nextRequest(applySuccess(sheet, request, 204, null))).toBeNull()
  })

  it('dégât sans description : attend sur l’appareil, rien ne part', () => {
    const sheet = offlineSheet({ wanted: state({ damageChoice: 'report', damages: [item({ localId: 'a', description: '  ' })] }) })
    expect(nextRequest(sheet)).toBeNull()
  })

  it('une photo par requête, une seule fois même si la page réécrit la saisie sans identifiant', () => {
    const src1 = 'data:image/jpeg;base64,UN'
    const src2 = 'data:image/jpeg;base64,DEUX'
    const photos = [src1, src2].map((src) => ({ id: null, key: photoKey(src), src }))
    let sheet = offlineSheet({
      synced: state({ damages: [item({ localId: 'a', serverId: 4, description: 'x' })] }),
      wanted: state({ damageChoice: 'report', damages: [item({ localId: 'a', serverId: 4, description: 'x', photos })] }),
    })
    const first = nextRequest(sheet)!
    expect(first.body).toEqual({ add_photos: [src1] })
    expect(first.photo).toBe(true)
    sheet = applySuccess(sheet, first, 200, { id: 4, photos: [{ id: 30 }] })
    // La page écrit `wanted` depuis un état d'avant la réponse : la photo n'y a pas d'identifiant
    sheet = { ...sheet, wanted: state({ damageChoice: 'report', damages: [item({ localId: 'a', description: 'x', photos })] }) }
    const second = nextRequest(sheet)!
    expect(second.body).toEqual({ add_photos: [src2] })
    sheet = applySuccess(sheet, second, 200, { id: 4, photos: [{ id: 30 }, { id: 31 }] })
    expect(nextRequest(sheet)).toBeNull()
    expect(sheet.synced.damages[0].photos.map((p) => p.id)).toEqual([30, 31])
  })

  it('photo retirée : comparée par identifiant, jamais par URL', () => {
    const sheet = offlineSheet({
      synced: state({ damages: [item({ localId: 'a', serverId: 4, description: 'x', photos: [{ id: 30, key: 'id:30', src: null }, { id: 31, key: 'id:31', src: null }] })] }),
      wanted: state({ damageChoice: 'report', damages: [item({ localId: 'a', serverId: 4, description: 'x', photos: [{ id: 31, key: 'id:31', src: null }] })] }),
    })
    expect(nextRequest(sheet)!.body).toEqual({ remove_photo_ids: [30] })
  })

  it('dégât créé puis retiré pendant l’envoi : gardé dans synced, la différence suivante le supprime', () => {
    let sheet = offlineSheet({ wanted: state({ damageChoice: 'report', damages: [item({ localId: 'a', description: 'x' })] }) })
    const create = nextRequest(sheet)!
    sheet = { ...sheet, wanted: state({ damageChoice: 'report' }) }
    sheet = applySuccess(sheet, create, 201, { id: 12 })
    expect(nextRequest(sheet)).toMatchObject({ method: 'DELETE', path: 'garage/inspection/9/damages/12/' })
  })

  it('identifiant du dégât créé : reporté dans wanted et draft par localId, sans toucher au texte tapé depuis', () => {
    let sheet = offlineSheet({ wanted: state({ damageChoice: 'report', damages: [item({ localId: 'a', description: 'Rayure' })] }) })
    const create = nextRequest(sheet)!
    sheet = { ...sheet, draft: state({ damageChoice: 'report', damages: [item({ localId: 'a', description: 'Rayure profonde' })] }) }
    sheet = applySuccess(sheet, create, 201, { id: 12 })
    expect(sheet.draft.damages[0]).toMatchObject({ serverId: 12, description: 'Rayure profonde' })
    expect(sheet.wanted.damages[0].serverId).toBe(12)
  })

  it('dégât supprimé confirmé puis « À signaler » de nouveau : recréé, jamais un PATCH sur l’identifiant supprimé', () => {
    const damage = item({ localId: 'a', serverId: 4, description: 'x' })
    let sheet = offlineSheet({ synced: state({ damages: [damage] }), wanted: state({ damageChoice: 'none', damages: [damage] }) })
    sheet = applySuccess(sheet, nextRequest(sheet)!, 204, null)
    sheet = { ...sheet, wanted: { ...sheet.wanted, damageChoice: 'report' } }
    expect(nextRequest(sheet)).toMatchObject({ method: 'POST', path: 'garage/inspection/9/damages/' })
  })

  it('dégât recréé : ses photos déjà parties avec l’ancien sont oubliées, la fiche finit « Enregistré » (revue de code)', () => {
    const photo = { id: 30, key: 'id:30', src: null }
    const damage = item({ localId: 'a', serverId: 4, description: 'x', photos: [photo] })
    let sheet = offlineSheet({ synced: state({ damages: [damage] }), wanted: state({ damageChoice: 'none', damages: [damage] }), draft: state({ damageChoice: 'report', damages: [damage] }) })
    sheet = applySuccess(sheet, nextRequest(sheet)!, 204, null)
    sheet = { ...sheet, wanted: { ...sheet.wanted, damageChoice: 'report' } }
    sheet = applySuccess(sheet, nextRequest(sheet)!, 201, { id: 5 })
    expect(sheet.wanted.damages[0]).toMatchObject({ serverId: 5, photos: [] })
    expect(nextRequest(sheet)).toBeNull()
    expect(draftDiffers(sheet)).toBe(false)
  })

  it('champ ignoré par le serveur (D5) : sa valeur est reprise, sans boucle', () => {
    const wanted = state({ fields: { ...emptyDraft(), startMileage: 84350, oil: true } })
    let sheet = offlineSheet({ wanted, draft: wanted, writtenAt: { start_mileage: '2026-12-28T08:01:00.000Z' } })
    const request = nextRequest(sheet)!
    sheet = applySuccess(sheet, request, 200, { start_mileage: 84500, oil_ok: true, ignored_fields: ['start_mileage'] })
    expect(sheet.synced.fields.startMileage).toBe(84500)
    expect(sheet.wanted.fields.startMileage).toBe(84500)
    expect(sheet.draft.fields.startMileage).toBe(84500)
    expect(nextRequest(sheet)).toBeNull()
  })

  it('champ ignoré mais retouché depuis l’envoi : la nouvelle saisie reste et repart', () => {
    const wanted = state({ fields: { ...emptyDraft(), startMileage: 84350 } })
    let sheet = offlineSheet({ wanted, draft: wanted, writtenAt: { start_mileage: '2026-12-28T08:01:00.000Z' } })
    const request = nextRequest(sheet)!
    const retouched = state({ fields: { ...emptyDraft(), startMileage: 84600 } })
    sheet = { ...sheet, wanted: retouched, draft: retouched, writtenAt: { start_mileage: '2026-12-28T08:05:00.000Z' } }
    sheet = applySuccess(sheet, request, 200, { start_mileage: 84500, ignored_fields: ['start_mileage'] })
    expect(sheet.draft.fields.startMileage).toBe(84600)
    expect(nextRequest(sheet)!.body).toMatchObject({ start_mileage: 84600 })
  })

  it('404 sur un objet déjà supprimé : retiré de synced', () => {
    const sheet = offlineSheet({ synced: state({ damages: [item({ localId: 'a', serverId: 4, description: 'x' })] }), wanted: state({ damageChoice: 'none' }) })
    const request = nextRequest(sheet)!
    expect(nextRequest(applyItemGone(sheet, request))).toBeNull()
  })

  it('opération libre : nom et description ; du catalogue : identifiant', () => {
    const free = offlineSheet({ wanted: state({ tasks: [item({ localId: 't', name: 'Essuie-glace', description: 'Arrière' })] }) })
    expect(nextRequest(free)!.body).toMatchObject({ name: 'Essuie-glace', description: 'Arrière' })
    const catalog = offlineSheet({ wanted: state({ tasks: [item({ localId: 't', catalogTaskId: 3 })] }) })
    expect(nextRequest(catalog)!.body).toMatchObject({ catalog_task: 3 })
  })

  it('photo envoyée puis réécrite par l’écran avec son identifiant (clé « id: ») : ni retrait, ni second envoi', () => {
    const src = 'data:image/jpeg;base64,PHOTO'
    const local = damageToItem({ localId: 'a', serverId: 4, description: 'x', photos: [src], photoIds: [null] })
    let sheet = offlineSheet({
      synced: state({ damageChoice: 'report', damages: [item({ localId: 'a', serverId: 4, description: 'x' })] }),
      wanted: state({ damageChoice: 'report', damages: [local] }),
    })
    const first = nextRequest(sheet)!
    expect(first.body).toEqual({ add_photos: [src] })
    sheet = applySuccess(sheet, first, 200, { id: 4, photos: [{ id: 30 }] })
    expect(isDrained(sheet)).toBe(true)
    // L'écran reçoit l'identifiant ; sa conversion donne la clé « id:30 », plus l'empreinte
    const rewritten = damageToItem({ localId: 'a', serverId: 4, description: 'x', photos: [src], photoIds: [30] })
    expect(rewritten.photos[0].key).toBe('id:30')
    sheet = { ...sheet, wanted: state({ damageChoice: 'report', damages: [rewritten] }), draft: state({ damageChoice: 'report', damages: [rewritten] }) }
    expect(nextRequest(sheet)).toBeNull()
    expect(hasLocalChanges(sheet)).toBe(false)
  })
})

describe('draftDiffers : la copie du téléphone gagne à la réouverture (AC 4)', () => {
  it('frappe pas encore validée par « Suivant »', () => {
    const draft = state({ fields: { ...emptyDraft(), lightsNotes: 'Feu arrière' } })
    expect(draftDiffers(offlineSheet({ draft }))).toBe(true)
    expect(isDrained(offlineSheet({ draft }))).toBe(true)
    expect(hasLocalChanges(offlineSheet({ draft }))).toBe(true)
  })

  it('dégât sans description, avec une photo : jamais envoyé, mais gardé', () => {
    const damage = item({ localId: 'd', photos: [{ id: null, key: 'h:3', src: 'data:x' }] })
    const draft = state({ damageChoice: 'report', damages: [damage] })
    const sheet = offlineSheet({ draft, wanted: draft })
    expect(nextRequest(sheet)).toBeNull()
    expect(hasLocalChanges(sheet)).toBe(true)
  })

  it('l’étape et « Aucun dégât » seuls ne comptent pas', () => {
    expect(draftDiffers(offlineSheet({ draft: state({ currentStep: 4, damageChoice: 'none' }) }))).toBe(false)
  })
})

