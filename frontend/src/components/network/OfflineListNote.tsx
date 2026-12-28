import { Group, Text } from '@mantine/core'
import { IconWifiOff } from '@tabler/icons-react'
import { isOfflineQuery } from './offlineSelect'

type QueryLike = { data?: unknown; fetchStatus?: string; isError?: boolean; error?: unknown }

/**
 * Liste ou tableau qui n'a pas pu se mettre à jour faute de réseau (story 6.2) : une ligne courte au-dessus, les résultats
 * déjà affichés restent ; jamais un chargement sans fin. Rien en ligne.
 */
export function OfflineListNote({ query }: { query: QueryLike }) {
  if (!isOfflineQuery(query)) return null
  return (
    <Group gap={6} wrap="nowrap" c="orange.9" role="status">
      <IconWifiOff size={16} aria-hidden style={{ flexShrink: 0 }} />
      <Text size="sm">
        {query.data ? 'Sans réseau : résultats précédents. La liste se mettra à jour à son retour.' : 'Liste indisponible sans réseau. Elle s’affichera à son retour.'}
      </Text>
    </Group>
  )
}
