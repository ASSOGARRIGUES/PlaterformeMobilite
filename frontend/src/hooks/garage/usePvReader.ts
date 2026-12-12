import { useCallback, useEffect, useRef, useState } from 'react'
import dayjs from 'dayjs'
import * as Sentry from '@sentry/react'
import type { PvReading } from '../../components/garage/technicalControl/pvParser'
import { PvReadAborted, readPv, type PvReadStep, type PvSource } from '../../components/garage/technicalControl/readPv'

export type PvReaderStatus = 'idle' | 'reading' | 'done' | 'failed' | 'unsupported'

export interface PvReaderState {
  status: PvReaderStatus
  step: PvReadStep | null
  /** Progression de l'étape en cours, 0 à 1. */
  progress: number
  reading: PvReading | null
  source: PvSource | null
}

const IDLE: PvReaderState = { status: 'idle', step: null, progress: 0, reading: null, source: null }

/** Moteur chargé à la demande : pdf.js et tesseract.js ne sont jamais dans le bundle principal (D14). */
const loadEngine = () => import('../../components/garage/technicalControl/pvReaderEngine')

/**
 * Lecture locale du PV (story 4.2). `read(file)` lit le PV dans le navigateur ; une nouvelle lecture, `cancel()`
 * ou le démontage annulent la précédente, dont le résultat est ignoré. Aucun texte de PV n'est journalisé (D3) : un
 * échec remonte à Sentry avec l'étape, le type et la taille du fichier, jamais son nom ni le texte lu.
 */
export function usePvReader() {
  const [state, setState] = useState<PvReaderState>(IDLE)
  const current = useRef<AbortController | null>(null)

  const cancel = useCallback(() => {
    current.current?.abort()
    current.current = null
    setState(IDLE)
  }, [])

  useEffect(() => () => current.current?.abort(), [])

  /** Précharge le moteur (chunk pdf.js) à l'ouverture du formulaire, sans rien lire. */
  const preload = useCallback(() => { void loadEngine().catch(() => undefined) }, [])

  const read = useCallback(async (file: File) => {
    current.current?.abort()
    const controller = new AbortController()
    current.current = controller
    const live = () => current.current === controller && !controller.signal.aborted
    let lastStep: PvReadStep = 'loading'
    const report = () => ({ tags: { feature: 'pv-reading', pv_step: lastStep }, extra: { fileType: file.type, fileSize: file.size } })
    setState({ ...IDLE, status: 'reading', step: 'loading' })
    try {
      const { createPvEngine } = await loadEngine()
      if (!live()) return
      const engine = createPvEngine()
      // Annulation : le worker tesseract est arrêté tout de suite (pas d'OCR qui continue en fond sur le téléphone)
      controller.signal.addEventListener('abort', () => { void engine.dispose() })
      const outcome = await readPv(file, engine, {
        today: dayjs().format('YYYY-MM-DD'),
        signal: controller.signal,
        onStep: (step, progress) => { lastStep = step; if (live()) setState((s) => ({ ...s, step, progress })) },
      })
      if (!live()) return
      if (outcome === null) setState({ ...IDLE, status: 'unsupported' })
      else if (outcome.reading.readCount === 0) {
        setState({ ...IDLE, status: 'failed', reading: outcome.reading, source: outcome.source })
        Sentry.captureMessage('Lecture du PV : aucun champ lu', { level: 'warning', ...report() })
      } else setState({ status: 'done', step: null, progress: 1, reading: outcome.reading, source: outcome.source })
    } catch (error) {
      if (error instanceof PvReadAborted || !live()) return
      // Pas de détail à l'écran : l'échec est affiché, la saisie manuelle reste. L'exception d'origine part à Sentry
      setState({ ...IDLE, status: 'failed' })
      Sentry.captureException(error, { level: 'error', ...report() })
    } finally {
      if (current.current === controller) current.current = null
    }
  }, [])

  return { ...state, read, cancel, preload }
}
