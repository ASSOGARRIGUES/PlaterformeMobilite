/**
 * Saisie hors ligne de la fiche de contrôle (story 6.1). Ce dossier est aussi utilisé par le service worker (PR 2) :
 * **aucun import de React, axios, `localStorage` ni `constants.ts`**. Les types seulement peuvent venir d'ailleurs.
 */

/** Saisies du garagiste sur les champs de la fiche elle-même (dégâts et « à prévoir » passent par des sous-ressources). */
export type InspectionDraft = {
  startMileage: number | null
  oil: boolean | null
  coolant: boolean | null
  washer: boolean | null
  /** id de tâche catalogue -> niveau 0-10 ; une tâche non mesurée est absente. */
  wear: Record<number, number>
  lightsOk: boolean | null
  lightsNotes: string
  roadTestDone: boolean | null
  roadTestNotes: string
}

export function emptyDraft(): InspectionDraft {
  return {
    startMileage: null,
    oil: null,
    coolant: null,
    washer: null,
    wear: {},
    lightsOk: null,
    lightsNotes: '',
    roadTestDone: null,
    roadTestNotes: '',
  }
}

/** Réponse à l'étape Dégâts : « Aucun » n'existe pas côté serveur, il n'est gardé que sur l'appareil. */
export type DamageChoice = 'none' | 'report' | null

/**
 * Photo d'un dégât ou d'une opération. **Jamais d'URL** (elles sont signées et expirent) : une photo du serveur n'a que
 * son identifiant ; une photo prise ici garde ses données (`src`) jusqu'à ce que le serveur l'ait reçue. `key` la suit
 * d'un état à l'autre (`id:<n>` pour une photo du serveur, empreinte des données sinon).
 */
export type OfflinePhoto = { id: number | null; key: string; src: string | null }

/** Dégât ou opération à prévoir. `localId` est stable ; `serverId` ne fait foi que dans `synced`. */
export type OfflineItem = {
  localId: string
  serverId: number | null
  description: string
  photos: OfflinePhoto[]
  /** Opération à prévoir seulement. */
  catalogTaskId?: number | null
  name?: string
}

export type SheetState = {
  fields: InspectionDraft
  /** Étape courante, 1-based comme `current_step`. */
  currentStep: number
  damageChoice: DamageChoice
  damages: OfflineItem[]
  tasks: OfflineItem[]
}

/** De quoi rouvrir la fiche sans réseau. Liste fermée : ni bénéficiaire, ni contrat, ni URL. */
export type OfflineRefs = {
  vehicle: { id: number; imat: string; brand: string; modele: string; type: string; status: string; kilometer: number | null }
  /** Catalogue des opérations du type de véhicule, tel que servi (aucune donnée personnelle). */
  catalog: ({ id: number; name: string } & Record<string, unknown>)[]
  measurableTasks: { id: number; name: string; icon?: string | null }[]
  /** Seuils d'usure : la configuration n'est gardée sur l'appareil que si elle a été lue pendant la session. */
  config?: { wear_critical_threshold: number; wear_alert_threshold: number }
}

export type RequestKind = 'damage' | 'task'

/** Ce qu'une requête change, pour reporter la réponse du serveur. */
export type SyncOp =
  | { type: 'fields'; fields: string[] }
  | { type: 'create'; kind: RequestKind; localId: string }
  | { type: 'update'; kind: RequestKind; localId: string; fields: string[] }
  | { type: 'addPhoto'; kind: RequestKind; localId: string; key: string; knownIds: number[] }
  | { type: 'removePhotos'; kind: RequestKind; localId: string; ids: number[] }
  | { type: 'delete'; kind: RequestKind; localId: string }
  | { type: 'validate' }

export type PlannedRequest = {
  method: 'PATCH' | 'POST' | 'DELETE'
  /** Relatif à l'API : `garage/inspection/<id>/…` */
  path: string
  body?: Record<string, unknown>
  op: SyncOp
  /** Une photo part seule, avec un délai plus long (réseau faible). */
  photo?: boolean
}

export type Inflight = PlannedRequest & { key: string }

/**
 * Refus du serveur, jamais effacé en silence. `invalid` : une valeur à corriger (`fields`) ; `sheet_validated`,
 * `sheet_expired`, `sheet_deleted` : définitif, il ne reste qu'à relire ou supprimer ses saisies ; `refused` : 403, 413,
 * autre 4xx, « Réessayer » ou « Supprimer » ; `maintenance` : la validation demande la confirmation du garagiste (D8).
 */
export type SyncFailure = {
  code: 'invalid' | 'sheet_validated' | 'sheet_expired' | 'sheet_deleted' | 'refused' | 'maintenance'
  message: string
  /** `maintenance` (D8) : conditions à confirmer, telles que le serveur les a renvoyées (story 4.6). */
  confirmation?: { blocking_conditions: { key: string }[]; vehicle_rented?: boolean } & Record<string, unknown>
  status?: number
  fields?: Record<string, unknown>
  notified?: boolean
}

export type OfflineSheet = {
  id: number
  /** Jamais envoyée avec un autre compte (D6). La base est indexée par (userId, id) : un collègue sur le même téléphone
   * a sa propre copie. */
  userId: number
  /** Du serveur : sert à savoir, hors ligne, si la fiche a expiré. */
  createdAt: string
  expiresAt: string | null
  refs: OfflineRefs
  /** Ce qui est à l'écran (frappe en cours comprise). */
  draft: SheetState
  /** Ce qui doit partir. */
  wanted: SheetState
  /** Dernière version acceptée par le serveur. */
  synced: SheetState
  /** Heure de saisie par champ (`start_mileage`, `wear_measurements`, `damage:<localId>`…), D5. */
  writtenAt: Record<string, string>
  finishedAt: string | null
  confirmedConditions: string[] | null
  inflight: Inflight | null
  failure: SyncFailure | null
  updatedAt: string
}
