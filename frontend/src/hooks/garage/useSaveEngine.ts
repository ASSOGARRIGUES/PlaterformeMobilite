import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { errorStatus, extractStepError, isRetryableError } from './interventionStepperUtils'

export const SLIDER_DEBOUNCE_MS = 700

export type GroupError = {
  /** Phrase d'explication : « La connexion a échoué. », « Erreur du serveur. » ou le refus lisible du serveur. */
  reason: string
  /** Réseau ou 5xx : la saisie est valide, « Réessayer » renvoie la valeur tentée. */
  retryable: boolean
  attempted: string
  restored: string
  label: string
}

export type GroupStatus = { state: 'saving' } | { state: 'saved' } | { state: 'error'; error: GroupError }

export type SaveSpec = {
  /** Identifiant de l'état affiché (un champ, ou un groupe de champs partis ensemble dans une même requête). */
  group: string
  /** Les requêtes d'un même canal sont jouées l'une après l'autre (ex. deux PATCH de mesures ne s'écrasent pas). */
  channel: string
  label: string
  /** Valeur tentée, en clair pour l'alerte (« OK »). */
  attempted: string
  /** Valeur enregistrée, en clair ; lue au moment de l'échec, avant la restauration. */
  restored: () => string
  /** Met l'état local à la valeur tentée. */
  apply: () => void
  /** Envoie la requête ; lève en cas d'échec. Elle lit l'état courant, pas celui de la closure. */
  execute: () => Promise<void>
  /** Rétablit les seuls champs de cette requête à leur dernière valeur enregistrée. */
  restore: () => void
  /** Attente avant l'envoi (curseur : 700 ms d'inactivité). */
  delay?: number
}

/** Message de l'alerte d'un champ non enregistré (réseau, 5xx ou refus du serveur). */
export function describeSaveError(error: unknown): { reason: string; retryable: boolean } {
  const retryable = isRetryableError(error)
  if (retryable) return { reason: errorStatus(error) === undefined ? 'La connexion a échoué.' : 'Erreur du serveur.', retryable }
  return { reason: extractStepError(error), retryable }
}

/**
 * Moteur d'enregistrement champ par champ : `pending -> saving -> saved | error`. Un échec ne rétablit que les champs de la
 * requête rejetée ; les autres modifications restent. Une 403 (délai d'édition dépassé) fige l'édition.
 */
export function useSaveEngine(onForbidden?: (message: string) => void) {
  const [status, setStatus] = useState<Record<string, GroupStatus>>({})
  const [frozen, setFrozen] = useState<string | null>(null)
  const frozenRef = useRef<string | null>(null)
  const queues = useRef<Record<string, Promise<void>>>({})
  const timers = useRef<Record<string, { handle: ReturnType<typeof setTimeout>; fire: () => void }>>({})
  const specs = useRef<Record<string, SaveSpec>>({})
  /** Génération par groupe : seul le dernier envoi d'un groupe fixe son état et peut restaurer (sinon un échec ancien écraserait une valeur plus récente). */
  const generations = useRef<Record<string, number>>({})
  /** Groupes en échec, tenus à jour de façon synchrone (l'état React n'est pas encore rendu juste après `flush`). */
  const failed = useRef(new Set<string>())
  const onForbiddenRef = useRef(onForbidden)
  onForbiddenRef.current = onForbidden

  const start = useCallback((spec: SaveSpec, generation: number) => {
    delete timers.current[spec.group]
    const isLatest = () => generations.current[spec.group] === generation
    failed.current.delete(spec.group)
    setStatus((current) => ({ ...current, [spec.group]: { state: 'saving' } }))
    const previous = queues.current[spec.channel] ?? Promise.resolve()
    queues.current[spec.channel] = previous.then(async () => {
      // Édition figée (403) pendant l'attente : rien ne part, la valeur locale reprend la dernière valeur enregistrée.
      if (frozenRef.current) {
        if (isLatest()) {
          spec.restore()
          setStatus((current) => {
            const { [spec.group]: _dropped, ...rest } = current // eslint-disable-line @typescript-eslint/no-unused-vars
            return rest
          })
        }
        return
      }
      try {
        await spec.execute()
        if (isLatest()) setStatus((current) => ({ ...current, [spec.group]: { state: 'saved' } }))
      } catch (error) {
        const { reason, retryable } = describeSaveError(error)
        if (errorStatus(error) === 403) {
          frozenRef.current = reason
          setFrozen(reason)
          onForbiddenRef.current?.(reason)
        }
        // Un envoi plus récent du même groupe est en attente : c'est lui qui décide de la valeur et de l'état.
        if (!isLatest()) return
        const restored = spec.restored()
        spec.restore()
        failed.current.add(spec.group)
        setStatus((current) => ({
          ...current,
          [spec.group]: { state: 'error', error: { reason, retryable: retryable && errorStatus(error) !== 403, attempted: spec.attempted, restored, label: spec.label } },
        }))
      }
    })
  }, [])

  const run = useCallback(
    (spec: SaveSpec) => {
      if (frozenRef.current) return
      spec.apply()
      specs.current[spec.group] = spec
      const generation = (generations.current[spec.group] ?? 0) + 1
      generations.current[spec.group] = generation
      clearTimeout(timers.current[spec.group]?.handle)
      if (spec.delay) {
        setStatus((current) => ({ ...current, [spec.group]: { state: 'saving' } }))
        timers.current[spec.group] = { handle: setTimeout(() => start(spec, generation), spec.delay), fire: () => start(spec, generation) }
      } else {
        delete timers.current[spec.group]
        start(spec, generation)
      }
    },
    [start],
  )

  const retry = useCallback((group: string) => {
    const spec = specs.current[group]
    if (spec) run({ ...spec, delay: undefined })
  }, [run])

  /** Envoie tout de suite les saisies différées (curseur), puis attend la fin de toutes les files. */
  const flush = useCallback(async () => {
    Object.values(timers.current).forEach(({ handle, fire }) => {
      clearTimeout(handle)
      fire()
    })
    // Une requête terminée peut en enchaîner une autre sur la même file : on attend jusqu'à stabilité.
    for (;;) {
      const snapshot = { ...queues.current }
      await Promise.all(Object.values(snapshot))
      if (Object.keys(queues.current).every((channel) => queues.current[channel] === snapshot[channel])) return
    }
  }, [])

  // Quitter la page (flèche retour, navigation) n'abandonne pas une saisie différée : elle part immédiatement.
  useEffect(() => () => { void flush() }, [flush])

  return useMemo(() => {
    const entries = Object.entries(status)
    const errors = entries.flatMap(([group, value]) => (value.state === 'error' ? [{ group, ...value.error }] : []))
    return {
      status,
      errors,
      saving: entries.some(([, value]) => value.state === 'saving'),
      anySaved: entries.some(([, value]) => value.state === 'saved'),
      frozen,
      run,
      retry,
      flush,
      failedCount: () => failed.current.size,
    }
  }, [status, frozen, run, retry, flush])
}
