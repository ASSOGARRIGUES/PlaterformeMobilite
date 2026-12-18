import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Anchor, Button, Loader, Stack, Text } from '@mantine/core'
import { PhotoLightbox } from '../PhotoLightbox'
import { usePdfPages } from '../../../hooks/garage/usePdfPages'

/**
 * Visionneuse du PV (revue epic 4) : la photo, ou les pages du PDF, dans la visionneuse plein écran avec zoom.
 * Remplace les boutons « Ouvrir » : une data URL ne s'ouvre pas dans un nouvel onglet, et un PDF ne s'affiche pas dans
 * une iframe sur Android.
 */
export function ScanViewer({ url, kind, onClose }: { url: string; kind: 'pdf' | 'image'; onClose: () => void }) {
  const [index, setIndex] = useState(0)
  const pdf = usePdfPages(kind === 'pdf' ? url : null)
  if (kind === 'image') return <PhotoLightbox photos={[url]} index={0} onIndexChange={() => undefined} onClose={onClose} />
  if (pdf.pages?.length) return <PhotoLightbox photos={pdf.pages} index={index} onIndexChange={setIndex} onClose={onClose} itemLabel="Page" total={pdf.total} />
  return createPortal(
    <Stack role="dialog" aria-modal="true" align="center" justify="center" gap={14} onClick={onClose}
      style={{ position: 'fixed', inset: 0, background: 'rgba(8,12,18,.94)', zIndex: 900, color: '#fff' }}>
      {pdf.error ? (
        <>
          <Text fw={600}>Le PV n'a pas pu être affiché.</Text>
          <Anchor href={url} target="_blank" rel="noopener noreferrer" c="brand.3" onClick={(e) => e.stopPropagation()}>Ouvrir le PDF dans un nouvel onglet</Anchor>
        </>
      ) : (
        <><Loader color="white" /><Text fz={14}>Affichage du PV…</Text></>
      )}
      <Button variant="white" color="dark" onClick={onClose}>Fermer</Button>
    </Stack>,
    document.body,
  )
}
