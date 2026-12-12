import { useEffect, useState } from 'react'

const loadEngine = () => import('../../components/garage/technicalControl/pvReaderEngine')

/** Pages d'un PDF en images (pdf.js, chargé à la demande comme pour la lecture du PV). */
export function usePdfPages(url: string | null) {
  const [state, setState] = useState<{ url: string | null; pages: string[] | null; error: boolean }>({ url: null, pages: null, error: false })
  useEffect(() => {
    if (!url) return
    let cancelled = false
    setState({ url, pages: null, error: false })
    loadEngine()
      .then(({ renderPdfPages }) => renderPdfPages(url))
      .then((pages) => { if (!cancelled) setState({ url, pages, error: false }) })
      .catch(() => { if (!cancelled) setState({ url, pages: null, error: true }) })
    return () => { cancelled = true }
  }, [url])
  return state.url === url ? state : { url, pages: null, error: false }
}
