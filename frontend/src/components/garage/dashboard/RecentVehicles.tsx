import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { useApiUrl, useCustom } from '@refinedev/core'
import { Group, Paper, Stack, Text, UnstyledButton } from '@mantine/core'
import { IconChevronRight, IconHistory } from '@tabler/icons-react'
import dayjs from 'dayjs'
import relativeTime from 'dayjs/plugin/relativeTime'
import 'dayjs/locale/fr'
import { GarageVehiclePage } from '../../../types/garage'
import useAccessControl from '../../../hooks/useAccessControl'
import { useRecentVehicles } from '../../../hooks/garage/useRecentVehicles'
import { useIsStandalone } from '../../../hooks/useMobileLayout'
import VehicleStatusBadge from '../../Vehicle/VehicleStatusBadge'

dayjs.extend(relativeTime)

/** Téléphone (story 5.2) : les derniers véhicules ouverts sur cet appareil, avec leur statut relu en ligne. */
export function RecentVehicles() {
  const apiUrl = useApiUrl()
  const { vehicles, ready, removeRecentVehicles } = useRecentVehicles()
  // Sur ce téléphone, la barre du bas (et son bouton +) n'existe que dans l'application installée
  const hasBottomNav = useIsStandalone()
  const { isAuthorized } = useAccessControl()
  const ids = vehicles.map((vehicle) => vehicle.id)

  // Hors ligne ou en erreur : lignes sans badge, sans message
  const { data, isFetching } = useCustom<GarageVehiclePage>({
    url: `${apiUrl}/garage/vehicles/`,
    method: 'get',
    config: { query: { ids: ids.join(',') } },
    queryOptions: { enabled: ids.length > 0 && !!isAuthorized('garage.view_vehicle') },
    errorNotification: false,
  })
  const statuses = data?.data.results

  // Un véhicule demandé mais absent de la réponse (archivé, hors portée) ne s'ouvre plus : retiré de la mémoire.
  // Seulement sur une réponse fraîche : jamais sur des données en cache pendant qu'elles sont relues
  useEffect(() => {
    if (!statuses || isFetching) return
    const found = new Set(statuses.map((vehicle) => vehicle.id))
    removeRecentVehicles(ids.filter((id) => !found.has(id)))
    // ids suit statuses : la réponse porte sur la liste demandée
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statuses, isFetching, removeRecentVehicles])

  if (!ready) return null

  return (
    <Stack gap="xs">
      <Group gap={6} c="dimmed">
        <IconHistory size={18} aria-hidden />
        <Text size="sm" fw={700}>Ouverts récemment</Text>
      </Group>
      {vehicles.length === 0 ? (
        <Text c="dimmed" py="md">
          Les véhicules que vous ouvrez sur ce téléphone s'afficheront ici. Pour commencer,{' '}
          {hasBottomNav ? <>touchez <b>+</b> en bas de l'écran.</> : 'ouvrez un véhicule depuis le menu Véhicules.'}
        </Text>
      ) : (
        <Paper withBorder radius="md">
          {vehicles.map((vehicle, index) => {
            // Plaque et libellé relus en ligne (une plaque corrigée), sinon ceux gardés à l'ouverture
            const current = statuses?.find((other) => other.id === vehicle.id)
            const status = current?.status
            return (
              <UnstyledButton
                key={vehicle.id}
                component={Link}
                to={`/vehicle/${vehicle.id}`}
                display="block"
                px="md"
                py="xs"
                mih={48}
                style={index > 0 ? { borderTop: '1px solid var(--mantine-color-gray-3)' } : undefined}
              >
                <Group gap="sm" wrap="nowrap">
                  <Stack gap={0} style={{ flex: 1, minWidth: 0 }}>
                    <Text truncate>
                      <Text span fw={700} className="sentry-mask">{current?.imat ?? vehicle.imat}</Text>{' '}
                      <Text span c="dimmed" size="sm">{current?.label ?? vehicle.label}</Text>
                    </Text>
                    <Text size="xs" c="dimmed">Consulté {dayjs(vehicle.openedAt).locale('fr').fromNow()}</Text>
                  </Stack>
                  {status && <VehicleStatusBadge vehicle={{ status }} />}
                  <IconChevronRight size={18} aria-hidden />
                </Group>
              </UnstyledButton>
            )
          })}
        </Paper>
      )}
    </Stack>
  )
}
