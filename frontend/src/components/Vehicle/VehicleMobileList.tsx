import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useInfiniteList } from '@refinedev/core'
import { ActionIcon, Alert, Box, Button, Group, Paper, Skeleton, Stack, Text, TextInput, UnstyledButton, VisuallyHidden } from '@mantine/core'
import { useDebouncedValue } from '@mantine/hooks'
import { IconChevronRight, IconCirclePlus, IconSearch } from '@tabler/icons-react'
import { Vehicle } from '../../types/vehicle'
import { PAGE_SIZE } from '../../constants'
import VehicleStatusBadge from './VehicleStatusBadge'
import PlateText from './PlateText'
import VehicleTodo, { isBlockedAway } from './VehicleTodo'
import CanAccess from '../CanAccess'
import { useVehicleScanField } from '../../hooks/vehicle/useVehicleScanField'
import { OfflineListNote } from '../network/OfflineListNote'

type Props = {
  /** Tri par défaut (champ de l'API), comme sur PC. */
  sortField: string
  /** Colonne « À faire » : seulement avec garage.view_vehicle. */
  withTodo: boolean
  onTotalChange?: (total: number) => void
  /** « + » pour qui a api.add_vehicle (un utilisateur d'atelier qui est aussi référent, ou un superutilisateur). */
  onAdd?: () => void
}

/** Page Véhicules sur téléphone (story 5.3, écrans B3 à B5 et C2) : des lignes, pour tout le monde. */
const VehicleMobileList = ({ sortField, withTodo, onTotalChange, onAdd }: Props) => {
  // La recherche est dans l'adresse (?q=) : on la retrouve en revenant d'une fiche
  const [searchParams, setSearchParams] = useSearchParams()
  const [search, setSearch] = useState(searchParams.get('q') ?? '')
  const [debouncedSearch] = useDebouncedValue(search, 200)
  const scanField = useVehicleScanField()
  useEffect(() => {
    setSearchParams((params) => {
      if (debouncedSearch) params.set('q', debouncedSearch)
      else params.delete('q')
      return params
    }, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSearch])

  const { data, isLoading, isError, fetchStatus, refetch, hasNextPage, fetchNextPage, isFetchingNextPage } = useInfiniteList<Vehicle>({
    resource: 'vehicle',
    pagination: { pageSize: PAGE_SIZE },
    sorters: [{ field: sortField, order: 'asc' }],
    filters: [
      { field: 'search', operator: 'eq', value: debouncedSearch },
      { field: 'archived', operator: 'eq', value: 0 },
    ],
    errorNotification: false,
  })
  const vehicles = data?.pages.flatMap((page) => page.data) ?? []
  // « Voir plus » en échec (react-query v4 ne le distingue pas d'une actualisation en échec)
  const [nextPageFailed, setNextPageFailed] = useState(false)
  const loadMore = () => void fetchNextPage().then((result) => setNextPageFailed(result.isError))
  const total = data?.pages[0]?.total

  useEffect(() => {
    if (total !== undefined) onTotalChange?.(total)
  }, [total, onTotalChange])

  let content
  // Un échec de « Voir plus » garde les véhicules déjà chargés (voir sous la liste)
  if (isError && vehicles.length === 0) {
    content = (
      <Alert color="red" title="La liste des véhicules n'a pas pu être chargée.">
        <Button variant="light" color="red" onClick={() => void refetch()}>Réessayer</Button>
      </Alert>
    )
  } else if (isLoading && fetchStatus === 'paused') {
    // Sans réseau et rien en cache : un message court, jamais un chargement sans fin (story 6.2)
    content = <OfflineListNote query={{ fetchStatus }} />
  } else if (isLoading) {
    content = <Skeleton height={320} radius="md" />
  } else if (vehicles.length === 0) {
    content = (
      <Text c="dimmed" py="lg" ta="center">
        {debouncedSearch ? `Aucun véhicule ne correspond à « ${debouncedSearch} ».` : 'Aucun véhicule.'}
      </Text>
    )
  } else {
    content = (
      <Stack gap="sm">
        <Paper withBorder radius="md" style={{ overflow: 'hidden' }}>
          {vehicles.map((vehicle, index) => (
            <UnstyledButton
              key={vehicle.id}
              component={Link}
              to={`/vehicle/${vehicle.id}`}
              display="block"
              bg={withTodo && isBlockedAway(vehicle) ? 'red.1' : undefined}
              px="sm"
              py={8}
              style={{ minHeight: 56, borderTop: index ? '1px solid var(--mantine-color-gray-3)' : undefined }}
            >
              <Group gap="sm" wrap="nowrap" mih={40}>
                <Box style={{ flex: 1, minWidth: 0 }}>
                  <PlateText imat={vehicle.imat} search={debouncedSearch} fw={700} size="sm" display="block" />
                  <Text size="xs" c="dimmed" truncate>
                    {vehicle.brand} {vehicle.modele}{vehicle.action ? ` · ${vehicle.action.name}` : ''}
                  </Text>
                </Box>
                <Stack gap={4} align="flex-end" maw="45%">
                  <VehicleStatusBadge vehicle={vehicle} />
                  {withTodo && <VehicleTodo todo={vehicle.todo} compact rented={vehicle.status === 'rented'} />}
                </Stack>
                <IconChevronRight size={18} color="var(--mantine-color-gray-5)" aria-hidden />
              </Group>
            </UnstyledButton>
          ))}
        </Paper>
        {isError && nextPageFailed ? (
          <Alert color="red" title="La suite de la liste n'a pas pu être chargée.">
            <Button variant="light" color="red" onClick={loadMore} loading={isFetchingNextPage}>Réessayer</Button>
          </Alert>
        ) : isError ? (
          <Alert color="red" title="La liste n'a pas pu être actualisée.">
            <Button variant="light" color="red" onClick={() => void refetch()}>Réessayer</Button>
          </Alert>
        ) : hasNextPage && (
          <Button variant="light" onClick={loadMore} loading={isFetchingNextPage}>Voir plus</Button>
        )}
      </Stack>
    )
  }

  return (
    <Stack gap="sm" p="sm">
      <Group gap="xs" wrap="nowrap">
        <TextInput
          size="md"
          style={{ flex: 1 }}
          label={<VisuallyHidden>Rechercher un véhicule</VisuallyHidden>}
          placeholder="Plaque, marque ou modèle"
          leftSection={<IconSearch size={18} stroke={1.5} />}
          value={search}
          onChange={(event) => setSearch(event.currentTarget.value)}
          {...scanField}
        />
        {onAdd && (
          <CanAccess permKey="api.add_vehicle">
            <ActionIcon size={42} variant="subtle" radius="lg" color="green" aria-label="Nouveau véhicule" onClick={onAdd}>
              <IconCirclePlus size={36} />
            </ActionIcon>
          </CanAccess>
        )}
      </Group>
      {content}
    </Stack>
  )
}

export default VehicleMobileList
