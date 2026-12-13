// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'

const engine = { pdfText: vi.fn(), renderPdfPage: vi.fn(), ocr: vi.fn(), release: vi.fn(), dispose: vi.fn(async () => undefined) }
vi.mock('../components/garage/technicalControl/pvReaderEngine', () => ({ createPvEngine: () => engine }))

const captureException = vi.hoisted(() => vi.fn())
const captureMessage = vi.hoisted(() => vi.fn())
vi.mock('@sentry/react', () => ({ captureException, captureMessage }))

import { usePvReader } from '../hooks/garage/usePvReader'

const GOOD = 'PROCÈS-VERBAL\n(3) DATE DU CONTRÔLE\n24/04/2026   12345678\n(7) RÉSULTAT DU CONTRÔLE\nFavorable\n(4) KILOMÉTRAGE RELEVÉ\n108250'
const pdf = new File(['%PDF'], 'pv.pdf', { type: 'application/pdf' })

beforeEach(() => {
  vi.clearAllMocks()
  engine.pdfText.mockResolvedValue({ pages: [GOOD], hasImages: false, pageCount: 1 })
})

describe('usePvReader', () => {
  it('lit un PDF et expose la lecture', async () => {
    const { result } = renderHook(() => usePvReader())
    await act(async () => { await result.current.read(pdf) })
    expect(result.current.status).toBe('done')
    expect(result.current.reading?.fields.mileage).toBe(108250)
    expect(result.current.source).toBe('pdf-text')
    expect(captureMessage).not.toHaveBeenCalled()
    expect(captureException).not.toHaveBeenCalled()
  })

  it('aucun champ lu : échec, saisie manuelle, avertissement Sentry sans nom de fichier ni texte', async () => {
    engine.pdfText.mockResolvedValue({ pages: ['rien'], hasImages: false, pageCount: 1 })
    engine.renderPdfPage.mockResolvedValue({})
    engine.ocr.mockResolvedValue({ text: 'texte-lu', confidence: 90, words: [] })
    const { result } = renderHook(() => usePvReader())
    await act(async () => { await result.current.read(new File(['x'], 'AB-123-CD.pdf', { type: 'application/pdf' })) })
    expect(result.current.status).toBe('failed')
    expect(captureMessage).toHaveBeenCalledOnce()
    expect(captureMessage).toHaveBeenCalledWith('Lecture du PV : aucun champ lu', {
      level: 'warning', tags: { feature: 'pv-reading', pv_step: 'ocr' }, extra: { fileType: 'application/pdf', fileSize: 1 },
    })
    expect(captureException).not.toHaveBeenCalled()
  })

  it("erreur du moteur : échec sans détail à l'écran, exception d'origine à Sentry", async () => {
    const error = new Error('Invalid PDF structure')
    engine.pdfText.mockRejectedValue(error)
    const { result } = renderHook(() => usePvReader())
    await act(async () => { await result.current.read(pdf) })
    expect(result.current.status).toBe('failed')
    expect(result.current.reading).toBeNull()
    expect(captureException).toHaveBeenCalledOnce()
    expect(captureException).toHaveBeenCalledWith(error, {
      level: 'error', tags: { feature: 'pv-reading', pv_step: 'text' }, extra: { fileType: 'application/pdf', fileSize: 4 },
    })
    expect(captureMessage).not.toHaveBeenCalled()
  })

  it('« Saisir à la main » : la lecture en cours est ignorée et le moteur arrêté', async () => {
    let fail: (e: unknown) => void = () => undefined
    engine.pdfText.mockReturnValue(new Promise((_, reject) => { fail = reject }))
    const { result } = renderHook(() => usePvReader())
    let pending: Promise<void> = Promise.resolve()
    act(() => { pending = result.current.read(pdf) })
    await waitFor(() => expect(engine.pdfText).toHaveBeenCalled())
    act(() => result.current.cancel())
    expect(result.current.status).toBe('idle')
    await act(async () => { fail(new Error('Worker arrêté')); await pending })
    expect(result.current.status).toBe('idle')
    expect(engine.dispose).toHaveBeenCalled()
    expect(captureException).not.toHaveBeenCalled()
    expect(captureMessage).not.toHaveBeenCalled()
  })
})
