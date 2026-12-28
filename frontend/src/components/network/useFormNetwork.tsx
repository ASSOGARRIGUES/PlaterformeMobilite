import { Alert } from '@mantine/core'
import { IconWifiOff } from '@tabler/icons-react'
import { NetworkErrorAlert } from './NetworkErrorAlert'

type RefineCoreLike = {
  formLoading: boolean
  queryResult?: { data?: unknown; fetchStatus?: string }
  mutationResult: { error?: unknown; isLoading: boolean }
}

/**
 * Fenêtre de saisie Refine (`useModalForm`) sans réseau (story 6.2) : jamais de voile de chargement sans fin quand la fiche
 * à modifier n'a pas pu être lue ; le message réseau de l'envoi au-dessus du bouton.
 */
export function useFormNetwork(refineCore: RefineCoreLike, unknownMessage?: string) {
  const unavailable = refineCore.queryResult?.fetchStatus === 'paused' && refineCore.queryResult.data === undefined
  return {
    overlay: refineCore.formLoading && !unavailable,
    /** Champs et bouton désactivés tant que la fiche n'est pas lue (AC 3 : au retour du réseau, rien de tapé n'est écrasé). */
    blocked: unavailable,
    unavailable: unavailable ? (
      <Alert color="orange" variant="light" icon={<IconWifiOff size={18} />} role="status">
        Indisponible sans réseau. Le contenu s&apos;affichera dès qu&apos;il revient.
      </Alert>
    ) : null,
    alert: <NetworkErrorAlert error={refineCore.mutationResult.error} pending={refineCore.mutationResult.isLoading} unknownMessage={unknownMessage} />,
  }
}
