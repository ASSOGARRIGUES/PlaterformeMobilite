import { useEffect, useRef, useState } from 'react'

export type RearCameraState = 'pending' | 'live' | 'unavailable'

const hasCamera = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia

/**
 * Caméra arrière dans une `<video>` (story 9.1) : rien n'est enregistré ni envoyé. Les pistes sont arrêtées dès que
 * `active` passe à faux, que la page est cachée ou que le composant est démonté, puis relancées au retour.
 * Accès refusé, pas de caméra ou contexte non sécurisé (`mediaDevices` absent) : `unavailable`, sans erreur.
 */
export function useRearCamera(active: boolean) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [state, setState] = useState<RearCameraState>(hasCamera() ? 'pending' : 'unavailable')
  const [visible, setVisible] = useState(() => typeof document === 'undefined' || !document.hidden)

  useEffect(() => {
    const onVisibility = () => setVisible(!document.hidden)
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  useEffect(() => {
    if (!active || !visible) return
    if (!hasCamera()) {
      setState('unavailable')
      return
    }
    let cancelled = false
    let stream: MediaStream | null = null
    let video: HTMLVideoElement | null = null
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false })
      .then((media) => {
        if (cancelled) {
          media.getTracks().forEach((track) => track.stop())
          return
        }
        stream = media
        // Lue ici, pas au lancement : la `<video>` peut avoir été montée pendant la demande d'autorisation
        video = videoRef.current
        if (video) video.srcObject = media
        setState('live')
      })
      .catch(() => {
        if (!cancelled) setState('unavailable')
      })
    return () => {
      cancelled = true
      stream?.getTracks().forEach((track) => track.stop())
      if (video) video.srcObject = null
    }
  }, [active, visible])

  return { videoRef, state }
}
