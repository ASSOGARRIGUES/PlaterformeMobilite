import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useApiUrl, useCustom, useGetIdentity } from '@refinedev/core'
import { Alert, Anchor, Button, Checkbox, Chip, Group, Paper, Skeleton, Stack, Table, Text, ThemeIcon, VisuallyHidden } from '@mantine/core'
import {
  IconAlertTriangle, IconCertificate, IconClipboardList, IconDisc, IconDroplet, IconFlag, IconLock,
} from '@tabler/icons-react'
import dayjs from 'dayjs'
import { DashboardVehicle } from '../../../types/garage'
import { WhoAmI } from '../../../types/auth'
import VehicleStatusBadge from '../../Vehicle/VehicleStatusBadge'
import { countByFilter, filterRows, flattenDashboard, rowFilter, sortRows, TASK_FILTERS, TaskFilter, TaskRow } from './dashboardUtils'

const ICONS = { ct: IconCertificate, usure: IconDisc, entretien: IconDroplet, fiche: IconClipboardList, to_plan: IconFlag }

const hideMadKey = (userId: number) => `garage.dashboard.hideMad.${userId}`
const REFRESH_MS = 5 * 60 * 1000

// Stockage indisponible ou plein : le réglage vaut pour la session seulement
function readHideMad(key: string) {
  try {
    return localStorage.getItem(key) === '1'
  } catch {
    return false
  }
}

/** « Masquer les véhicules en MàD », gardé dans le navigateur pour chaque utilisateur. null tant qu'il n'est pas lu. */
function useHideMad() {
  const { data: identity } = useGetIdentity<WhoAmI>()
  const key = identity?.id != null ? hideMadKey(identity.id) : null
  const [hideMad, setHideMad] = useState<boolean | null>(null)
  useEffect(() => {
    setHideMad(key ? readHideMad(key) : null)
  }, [key])
  const change = (value: boolean) => {
    setHideMad(value)
    try {
      if (key) localStorage.setItem(key, value ? '1' : '0')
    } catch {
      // réglage non gardé
    }
  }
  return [hideMad, change] as const
}

function TaskLine({ row }: { row: TaskRow }) {
  const { vehicle, item, blocking, isToPlan } = row
  const filter = rowFilter(row)
  const Icon = filter && filter !== 'all' ? ICONS[filter] : IconAlertTriangle
  const color = blocking ? 'red' : isToPlan ? 'gray' : 'orange'
  const away = vehicle.status === 'rented'
  return (
    <Table.Tr bg={away ? 'gray.0' : undefined}>
      <Table.Td>
        <Group gap="sm" wrap="nowrap" align="flex-start">
          <ThemeIcon variant="light" color={color} radius="xl" size="md"><Icon size={16} /></ThemeIcon>
          <Stack gap={0}>
            <Text size="sm" fw={600}>{item.label}</Text>
            {item.action && <Text size="xs" c="dimmed">{item.action}</Text>}
          </Stack>
        </Group>
      </Table.Td>
      <Table.Td>
        <Anchor component={Link} to={`/vehicle/${vehicle.id}`} fw={600} size="sm" className="sentry-mask">{vehicle.imat}</Anchor>
        <Text size="xs" c="dimmed">{vehicle.label}</Text>
      </Table.Td>
      <Table.Td>
        <VehicleStatusBadge vehicle={vehicle} />
        {away && vehicle.mad_end_date && (
          <Text size="xs" c="dimmed">retour le {dayjs(vehicle.mad_end_date).format('DD/MM')}</Text>
        )}
      </Table.Td>
      <Table.Td>
        {blocking && (
          <Group gap={4} wrap="nowrap" c="red.8">
            <IconLock size={16} aria-hidden />
            <Text size="sm" fw={600} c="red.8" style={{ whiteSpace: 'nowrap' }}>Empêche la MàD</Text>
          </Group>
        )}
      </Table.Td>
    </Table.Tr>
  )
}

/** PC de l'atelier (story 5.2) : une ligne par chose à faire, la plus grave et la plus en retard d'abord. */
export function WorkshopTaskList() {
  const apiUrl = useApiUrl()
  const { data, isLoading, isError, refetch } = useCustom<DashboardVehicle[]>({
    url: `${apiUrl}/garage/dashboard/`,
    method: 'get',
    errorNotification: false,
    // Le PC de l'atelier reste ouvert toute la journée : relu toutes les 5 minutes et au retour sur l'onglet
    queryOptions: { refetchInterval: REFRESH_MS, refetchOnWindowFocus: true },
  })
  const [filter, setFilter] = useState<TaskFilter>('all')
  const [hideMad, setHideMad] = useHideMad()

  const rows = useMemo(() => sortRows(flattenDashboard(data?.data ?? [])), [data])
  const visible = useMemo(() => filterRows(rows, 'all', !!hideMad), [rows, hideMad])
  const counts = countByFilter(visible)
  const shown = filterRows(visible, filter, false)

  if (isError) {
    return (
      <Alert color="red" title="Le tableau de bord n'a pas pu être chargé.">
        <Button variant="light" color="red" onClick={() => void refetch()}>Réessayer</Button>
      </Alert>
    )
  }
  if (isLoading || hideMad === null) return <Skeleton height={320} radius="md" />

  return (
    <Stack gap="sm">
      <Group justify="space-between" align="center">
        <Chip.Group value={filter} onChange={(value) => setFilter(value as TaskFilter)}>
          <Group gap="xs" role="group" aria-label="Filtrer par type de travail">
            {TASK_FILTERS.map(({ value, label }) => (
              <Chip key={value} value={value} disabled={value !== 'all' && value !== filter && counts[value] === 0}>
                {label} {counts[value]}
              </Chip>
            ))}
          </Group>
        </Chip.Group>
        <Checkbox
          label="Masquer les véhicules en MàD"
          checked={hideMad}
          onChange={(event) => setHideMad(event.currentTarget.checked)}
        />
      </Group>
      {shown.length === 0 ? (
        <Text c="dimmed" py="lg" ta="center">
          {filter !== 'all'
            ? 'Rien dans ce filtre.'
            : rows.length > 0
              ? 'Tout ce qui reste à faire concerne des véhicules en MàD (masqués).'
              : 'Rien en retard ni proche de l\'échéance. Le détail de chaque véhicule reste sur sa fiche.'}
        </Text>
      ) : (
        <Paper withBorder radius="md" style={{ overflow: 'hidden' }}>
          <Table verticalSpacing="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Ce qu'il y a à faire</Table.Th>
                <Table.Th>Véhicule</Table.Th>
                <Table.Th>Statut</Table.Th>
                <Table.Th><VisuallyHidden>Empêche la mise à disposition</VisuallyHidden></Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {shown.map((row) => <TaskLine key={`${row.vehicle.id}-${row.item.key}`} row={row} />)}
            </Table.Tbody>
          </Table>
        </Paper>
      )}
    </Stack>
  )
}
