import { Button, Stack, Text, ThemeIcon, Title } from '@mantine/core'
import { IconCloudQuestion, IconWifiOff } from '@tabler/icons-react'
import { useGo } from '@refinedev/core'
import { useLocation } from 'react-router-dom'
import { isNetworkError } from '../../utils/networkError'

type Props = {
  /** `slow` : réseau trop lent ou serveur muet (N1-C), avec « Réessayer ». Sinon, pas de réseau (N1-A). */
  slow?: boolean
  onRetry?: () => void
}

/**
 * « Cette page a besoin du réseau » (story 6.2, N1-A / N1-C / N4-2). Identique pour toutes les pages ; la barre et les
 * menus restent autour. Sans réseau, la page s'affiche toute seule à son retour : rien à toucher.
 */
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
        onRetry && <Button variant="default" mih={48} onClick={onRetry}>Réessayer</Button>
      ) : (
        !isHome && <Button variant="default" mih={48} onClick={() => go({ to: '/' })}>Retour à l&apos;accueil</Button>
      )}
    </Stack>
  )
}

type QueryLike = { data?: unknown; fetchStatus?: string; isError?: boolean; error?: unknown }

/** Requête principale d'une page sans données, faute de réseau : la page montre `NeedsNetwork` à la place de son
 * chargement. Utile quand l'écran du layout n'agit pas, parce qu'une requête secondaire a des données en cache. */
export function isWaitingForNetwork(query: QueryLike): boolean {
  return query.data === undefined && (query.fetchStatus === 'paused' || (!!query.isError && isNetworkError(query.error)))
}
