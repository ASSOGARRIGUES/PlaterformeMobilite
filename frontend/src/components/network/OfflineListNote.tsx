import { Group, Text } from '@mantine/core'
import { IconCloudQuestion, IconWifiOff } from '@tabler/icons-react'
import { isOfflineQuery } from './offlineSelect'

type QueryLike = { data?: unknown; fetchStatus?: string; isError?: boolean; error?: unknown }

const TEXT = {
  offline: {
    previous: 'Sans réseau : résultats précédents. La liste se mettra à jour à son retour.',
    none: 'Liste indisponible sans réseau. Elle s’affichera à son retour.',
  },
  // Réseau présent, serveur muet ou injoignable : « sans réseau » serait faux
  slow: {
    previous: 'Le serveur ne répond pas : résultats précédents.',
    none: 'Liste indisponible : le serveur ne répond pas.',
  },
}

/**
 * Liste ou tableau qui n'a pas pu se mettre à jour faute de réseau (story 6.2) : une ligne courte au-dessus, les résultats
 * déjà affichés restent ; jamais un chargement sans fin. Rien en ligne.
 */
export function OfflineListNote({ query }: { query: QueryLike }) {
  const wait = isOfflineQuery(query)
  if (!wait) return null
  const Icon = wait === 'slow' ? IconCloudQuestion : IconWifiOff
  return (
    <Group gap={6} wrap="nowrap" c="orange.9" role="status">
      <Icon size={16} aria-hidden style={{ flexShrink: 0 }} />
      <Text size="sm">{query.data ? TEXT[wait].previous : TEXT[wait].none}</Text>
    </Group>
  )
}
