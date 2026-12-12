// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'

const engine = { pdfText: vi.fn(), renderPdfPage: vi.fn(), ocr: vi.fn(), release: vi.fn(), dispose: vi.fn(async () => undefined) }
vi.mock('../components/garage/technicalControl/pvReaderEngine', () => ({ createPvEngine: () => engine }))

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
  })

  it('aucun champ lu : échec, saisie manuelle', async () => {
    engine.pdfText.mockResolvedValue({ pages: ['rien'], hasImages: false, pageCount: 1 })
    const { result } = renderHook(() => usePvReader())
    await act(async () => { await result.current.read(new File(['x'], 'a.pdf', { type: 'application/pdf' })) })
    expect(result.current.status).toBe('failed')
  })

  it('erreur du moteur : échec sans détail', async () => {
    engine.pdfText.mockRejectedValue(new Error('texte du PV'))
    const { result } = renderHook(() => usePvReader())
    await act(async () => { await result.current.read(pdf) })
    expect(result.current.status).toBe('failed')
    expect(result.current.reading).toBeNull()
  })

  it('« Saisir à la main » : la lecture en cours est ignorée et le moteur arrêté', async () => {
    let release: (v: unknown) => void = () => undefined
    engine.pdfText.mockReturnValue(new Promise((resolve) => { release = resolve }))
    const { result } = renderHook(() => usePvReader())
    let pending: Promise<void> = Promise.resolve()
    act(() => { pending = result.current.read(pdf) })
    await waitFor(() => expect(engine.pdfText).toHaveBeenCalled())
    act(() => result.current.cancel())
    expect(result.current.status).toBe('idle')
    await act(async () => { release({ pages: [GOOD], hasImages: false, pageCount: 1 }); await pending })
    expect(result.current.status).toBe('idle')
    expect(engine.dispose).toHaveBeenCalled()
  })
})
