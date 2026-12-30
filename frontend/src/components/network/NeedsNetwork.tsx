import { Button, Stack, Text, ThemeIcon, Title } from '@mantine/core'
import { IconCloudQuestion, IconWifiOff } from '@tabler/icons-react'
import { useGo } from '@refinedev/core'
import { useQueryClient } from '@tanstack/react-query'
import { useLocation } from 'react-router-dom'
import { isNetworkError } from '../../utils/networkError'

type Props = {
  /** `slow` : réseau trop lent ou serveur muet (N1-C), avec « Réessayer ». Sinon, pas de réseau (N1-A). */
  slow?: boolean
  /** Par défaut : relance les requêtes de la page (`useRetryPage`). */
  onRetry?: () => void
}

/**
 * « Réessayer » : coupe puis relance les requêtes actives de la page. Une requête encore en cours et sans données ne
 * repartirait pas sur un simple `refetch` (React Query 4 rejoint la requête en cours).
 */
export function useRetryPage() {
  const client = useQueryClient()
  return () => void client.cancelQueries({ type: 'active' }).then(() => client.refetchQueries({ type: 'active' }))
}

/**
 * « Cette page a besoin du réseau » (story 6.2, N1-A / N1-C / N4-2). Identique pour toutes les pages ; la barre et les
 * menus restent autour. Sans réseau, la page s'affiche toute seule à son retour : rien à toucher.
 */
function RetryPageButton() {
  const retryPage = useRetryPage()
  return <Button variant="default" mih={48} onClick={retryPage}>Réessayer</Button>
}

export function NeedsNetwork({ slow = false, onRetry }: Props) {
  const go = useGo()
  const isHome = useLocation().pathname === '/'
  const title = slow ? 'Le chargement est long' : isHome ? 'Le tableau de bord a besoin du réseau' : 'Cette page a besoin du réseau'
  return (
    <Stack align="center" justify="center" gap="sm" py={48} px="md" ta="center" role="status" mih="50vh">
      <ThemeIcon size={64} radius={32} variant="light" color={slow ? 'brand' : 'orange'}>
        {slow ? <IconCloudQuestion size={34} /> : <IconWifiOff size={34} />}
      </ThemeIcon>
      <Title order={3} fz={19}>{title}</Title>
      <Text c="dimmed" maw={320}>
        {slow ? 'Le réseau est faible ou le serveur ne répond pas.' : isHome ? "Il s'affichera tout seul dès que le réseau revient." : "Elle s'affichera toute seule dès qu'il revient."}
      </Text>
      {slow ? (
        onRetry ? <Button variant="default" mih={48} onClick={onRetry}>Réessayer</Button> : <RetryPageButton />
      ) : (
        !isHome && <Button variant="default" mih={48} onClick={() => go({ to: '/' })}>Retour à l&apos;accueil</Button>
      )}
    </Stack>
  )
}

type QueryLike = { data?: unknown; fetchStatus?: string; isError?: boolean; error?: unknown }

/** Pourquoi une lecture n'a rien donné : `offline`, pas de réseau (N1-A) ; `slow`, réseau présent mais serveur muet ou
 * injoignable (N1-C). */
export type NetworkWait = 'offline' | 'slow'

/** Lecture en pause, ou en échec sans réponse du serveur : `offline` seulement si l'appareil est vraiment hors ligne. */
export function networkWaitOf(query: Omit<QueryLike, 'data'>, online = navigator.onLine): NetworkWait | false {
  if (query.fetchStatus === 'paused') return 'offline'
  if (query.isError && isNetworkError(query.error)) return online ? 'slow' : 'offline'
  return false
}

/** Requête principale d'une page sans données, faute de réseau ou de serveur : la page montre `NeedsNetwork` (avec
 * `slow` pour `'slow'`) à la place de son chargement. Utile quand l'écran du layout n'agit pas, parce qu'une requête
 * secondaire a des données en cache. Un 5xx ou un 4xx garde le message de la page. */
export function isWaitingForNetwork(query: QueryLike): NetworkWait | false {
  return query.data === undefined && networkWaitOf(query)
}
