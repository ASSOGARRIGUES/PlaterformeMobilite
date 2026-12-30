import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useApiUrl, useCustom, useGetIdentity } from '@refinedev/core'
import { Alert, Anchor, Button, Checkbox, Chip, Group, Skeleton, Stack, Text } from '@mantine/core'
import { IconChevronRight } from '@tabler/icons-react'
import { DataTable, DataTableColumn } from 'mantine-datatable'
import dayjs from 'dayjs'
import { DashboardVehicle } from '../../../types/garage'
import { WhoAmI } from '../../../types/auth'
import VehicleStatusBadge from '../../Vehicle/VehicleStatusBadge'
import {
  countByFilter, filterRows, flattenDashboard, groupByVehicle, isBlockedAway, TASK_FILTERS, TaskFilter, TaskRow, VehicleGroup,
  vehicleUrl,
} from './dashboardUtils'
import { OfflineListNote } from '../../network/OfflineListNote'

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

function TaskLines({ tasks }: { tasks: TaskRow[] }) {
  return (
    <Stack gap={0}>
      {tasks.map(({ item, blocking }, index) => (
        <Group
          key={item.key} align="flex-start" gap="xs" pt={index ? 4 : 0} pb={4}
          // Colonne trop étroite pour les deux : le détail passe sous le titre, sans écart
          style={{ rowGap: 0, borderTop: index ? '1px solid var(--mantine-color-gray-4)' : undefined }}
        >
          <Text size="sm" w={150} style={{ flexShrink: 0 }}>{item.title}</Text>
          <Text size="sm" c={blocking ? 'red.9' : 'gray.7'} style={{ flex: '1 1 130px' }}>{item.detail}</Text>
        </Group>
      ))}
    </Stack>
  )
}

function VehicleCell({ group }: { group: VehicleGroup }) {
  const { vehicle, tasks } = group
  return (
    <Stack gap={4}>
      <Text size="sm">
        <Anchor component={Link} to={vehicleUrl(group)} fw={600} className="sentry-mask" onClick={(event) => event.stopPropagation()}>
          {vehicle.imat}
        </Anchor>
        {' '}{vehicle.label}
      </Text>
      <Group gap="xs">
        <VehicleStatusBadge vehicle={vehicle} />
        {vehicle.status === 'rented' && vehicle.mad_end_date && (
          <Text size="xs" c="gray.7">retour le {dayjs(vehicle.mad_end_date).format('DD/MM')}</Text>
        )}
        {tasks.some(({ blocking }) => blocking) && (
          <Text size="xs" c="red.9">{isBlockedAway(vehicle) ? 'En MàD malgré un blocage' : 'Empêche la MàD'}</Text>
        )}
      </Group>
    </Stack>
  )
}

/** PC de l'atelier (story 5.2) : une ligne par véhicule, avec ses travaux ; le plus grave et le plus en retard d'abord. */
export function WorkshopTaskList() {
  const navigate = useNavigate()
  const apiUrl = useApiUrl()
  const { data, isLoading, isError, fetchStatus, refetch } = useCustom<DashboardVehicle[]>({
    url: `${apiUrl}/garage/dashboard/`,
    method: 'get',
    errorNotification: false,
    // Le PC de l'atelier reste ouvert toute la journée : relu toutes les 5 minutes et au retour sur l'onglet
    queryOptions: { refetchInterval: REFRESH_MS, refetchOnWindowFocus: true },
  })
  const [filter, setFilter] = useState<TaskFilter>('all')
  const [hideMad, setHideMad] = useHideMad()

  const rows = useMemo(() => flattenDashboard(data?.data ?? []), [data])
  const visible = useMemo(() => filterRows(rows, 'all', !!hideMad), [rows, hideMad])
  const counts = countByFilter(visible)
  const groups = groupByVehicle(filterRows(visible, filter, false))

  const columns: DataTableColumn<VehicleGroup>[] = [
    { accessor: 'vehicle', title: 'Véhicule', width: 260, render: (group) => <VehicleCell group={group} /> },
    {
      accessor: 'tasks', title: filter === 'to_plan' ? 'À prévoir' : 'À faire',
      render: ({ tasks }) => <TaskLines tasks={filter === 'all' ? tasks.filter((task) => !task.isToPlan) : tasks} />,
    },
    {
      accessor: 'to_plan', title: 'À prévoir, à l\'atelier', hidden: filter !== 'all',
      render: ({ tasks }) => <TaskLines tasks={tasks.filter((task) => task.isToPlan)} />,
    },
    {
      accessor: 'open', title: '', width: 40, textAlign: 'right',
      render: () => <IconChevronRight size={16} color="var(--mantine-color-gray-6)" aria-hidden />,
    },
  ]

  // Une actualisation ratée garde les données affichées (story 6.2)
  if (isError && !data) {
    return (
      <Alert color="red" title="Le tableau de bord n'a pas pu être chargé.">
        <Button variant="light" color="red" onClick={() => void refetch()}>Réessayer</Button>
      </Alert>
    )
  }
  if (isLoading && fetchStatus === 'paused') return <OfflineListNote query={{ fetchStatus }} />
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
      {groups.length === 0 ? (
        <Text c="dimmed" py="lg" ta="center">
          {filter !== 'all'
            ? 'Rien dans ce filtre.'
            : rows.length > 0
              ? 'Tout ce qui reste à faire concerne des véhicules en MàD (masqués).'
              : 'Rien en retard ni proche de l\'échéance. Le détail de chaque véhicule reste sur sa fiche.'}
        </Text>
      ) : (
        <DataTable<VehicleGroup>
          withTableBorder
          borderRadius="md"
          verticalSpacing="xs"
          verticalAlign="top"
          // Les deux colonnes de travaux, sans largeur, se partagent la place à égalité
          styles={{ table: { tableLayout: 'fixed' } }}
          highlightOnHover
          records={groups}
          columns={columns}
          idAccessor="vehicle.id"
          onRowClick={({ record }) => navigate(vehicleUrl(record))}
          // Pas `striped` : son gris recouvrirait le rouge une ligne sur deux
          rowBackgroundColor={({ vehicle }, index) => (isBlockedAway(vehicle) ? 'red.1' : index % 2 === 0 ? 'gray.0' : undefined)}
        />
      )}
    </Stack>
  )
}
