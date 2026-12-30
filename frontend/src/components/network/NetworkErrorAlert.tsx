import { useEffect, useState } from 'react'
import { Alert, Group, Text } from '@mantine/core'
import { IconAlertTriangle, IconCloudUpload } from '@tabler/icons-react'
import { OpenNotificationParams } from '@refinedev/core'
import { NetworkFailure, networkFailure, networkFailureText } from '../../utils/networkError'

/** Un envoi encore en cours après ce délai : on le dit, sans l'interrompre (une photo ou un PV peut être long ; axios ne le
 * coupe qu'après 60 s sans aucun progrès, ou 5 min en tout). */
export const LONG_SEND_MS = 10_000

/** Vrai quand `pending` dure depuis plus de 10 s. */
export function useLongPending(pending: boolean, delay = LONG_SEND_MS) {
  const [long, setLong] = useState(false)
  useEffect(() => {
    setLong(false)
    if (!pending) return
    const timer = setTimeout(() => setLong(true), delay)
    return () => clearTimeout(timer)
  }, [pending, delay])
  return pending && long
}

type Props = {
  /** Dernière erreur d'envoi du formulaire ; rien n'est affiché si elle n'est pas réseau (la validation garde ses messages). */
  error?: unknown
  /** Envoi en cours : au bout de 10 s, « Envoi toujours en cours ». */
  pending?: boolean
  /** Échec déjà classé (fiches en cours : le résultat de « Garder » n'est pas une erreur). */
  failure?: NetworkFailure | null
  /** Texte de « Réponse non reçue » propre à l'écran, ex. « … Vérifiez la liste des paiements avant de recommencer. » */
  unknownMessage?: string
}

/**
 * Message réseau d'un formulaire ou d'une fenêtre (story 6.2, N3-A, N3-C, N3-D), au-dessus du bouton qu'on vient de
 * toucher. Il remplace la notification : ne pas doubler.
 */
export function NetworkErrorAlert({ error, failure: given, pending = false, unknownMessage }: Props) {
  const long = useLongPending(pending)
  if (long) {
    return (
      <Group gap={8} wrap="nowrap" c="brand.9" bg="brand.0" p="xs" role="status" style={{ borderRadius: 8 }}>
        <IconCloudUpload size={20} aria-hidden style={{ flexShrink: 0 }} />
        <Text size="sm"><b>Envoi toujours en cours.</b> Ne fermez pas la page.</Text>
      </Group>
    )
  }
  const failure = pending ? undefined : given ?? networkFailure(error)
  if (!failure) return null
  const { title, message } = networkFailureText(failure)
  return (
    <Alert color="red" variant="light" icon={<IconAlertTriangle size={20} />} title={title} role="alert">
      {failure === 'unknown' && unknownMessage ? unknownMessage : message}
    </Alert>
  )
}

/** `errorNotification` des formulaires qui affichent `NetworkErrorAlert` : pas de notification en plus pour une erreur
 * réseau ; les autres erreurs gardent la notification de Refine. */
export const unlessNetworkError = ((error?: unknown) => (networkFailure(error) ? false : undefined)) as (error?: unknown) => false | OpenNotificationParams
