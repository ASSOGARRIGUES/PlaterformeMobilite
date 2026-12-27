import { useEffect, useState } from 'react'
import { Box, Button, Group, Modal, Stack, Text } from '@mantine/core'
import { IconCameraOff, IconKeyboard, IconX } from '@tabler/icons-react'
import useAccessControl from '../../../hooks/useAccessControl'
import { useRearCamera } from '../../../hooks/garage/useRearCamera'
import { usePlateScan } from '../../../hooks/vehicle/usePlateScan'
import { usePlateSearch } from '../../../hooks/vehicle/usePlateSearch'
import { useUserActions } from '../../../context/UserActionsProvider'
import { PlateInput } from '../../garage/start/PlateInput'
import { Vehicle } from '../../../types/vehicle'
import { Aim, ON_IMAGE, Viewfinder } from './Aim'
import { BottomCard, NoVehicle, SamePlateCard, ScanAgainButton, SearchFailed } from './PlateResults'

type ViewProps = {
  onType: () => void
  onFound: (vehicle: Vehicle) => void
}

function ScannerView({ onType, onFound }: ViewProps) {
  const [plate, setPlate] = useState('')
  const { exact, vehicles, pending, failed, retry, isRetrying, ...search } = usePlateSearch(plate)
  const { videoRef, state: camera } = useRearCamera(true)
  const scan = usePlateScan({ videoRef, active: camera === 'live' && plate === '', onConfirmed: setPlate })
  const { isAuthorized } = useAccessControl()
  const { current_action } = useUserActions()
  // Un référent ne voit que son Action courante : le véhicule est peut-être dans une autre
  const action = isAuthorized('garage.view_all_actions') ? undefined : current_action?.name

  const single = exact.length === 1 ? exact[0] : null
  useEffect(() => {
    if (single) onFound(single)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [single?.id])

  const none = search.none || (vehicles.length > 0 && exact.length === 0)
  const light = camera === 'unavailable'
  const unreadable = light || scan.status === 'unavailable'
  const scanAgain = () => {
    setPlate('')
    scan.restart()
  }
  const typeButton = (
    <Button variant="default" mih={52} fullWidth leftSection={<IconKeyboard size={22} />} onClick={onType}>Taper la plaque</Button>
  )
  const raised = none || failed || exact.length > 1

  return (
    <Box bg={light ? 'gray.0' : 'dark.8'} style={{ flex: 1, position: 'relative', overflow: 'hidden' }}>
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        aria-hidden
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', display: light ? 'none' : undefined }}
      />
      {!raised && !light && scan.status !== 'unavailable' && <Viewfinder status={scan.status} />}
      {raised && (
        <Box style={{ position: 'absolute', left: 0, right: 0, top: '24%', transform: 'translateY(-50%)', zIndex: 2, display: 'flex', justifyContent: 'center' }}>
          <Aim color="white"><PlateInput value={plate} readOnly state={none ? 'none' : 'idle'} /></Aim>
        </Box>
      )}
      {!raised && (
        <Stack gap={12} align="center" style={{ position: 'absolute', left: 12, right: 12, bottom: 18, zIndex: 2 }}>
          {unreadable && (
            <Group gap={8} wrap="nowrap" role="status" bg={light ? 'white' : ON_IMAGE} c={light ? 'dimmed' : 'white'} px={14} py={7} style={{ borderRadius: 20 }}>
              {light && <IconCameraOff size={20} aria-hidden />}
              <Text size="sm" fw={600} inherit>{light ? 'Appareil photo indisponible' : 'Lecture indisponible : tapez la plaque'}</Text>
            </Group>
          )}
          <Box w={280}>{typeButton}</Box>
        </Stack>
      )}
      {(exact.length > 1 || none) && !unreadable && <ScanAgainButton onClick={scanAgain} />}
      {exact.length > 1 && (
        <SamePlateCard vehicles={exact} color="var(--mantine-color-cyan-9)" onPick={onFound} />
      )}
      {none && (
        <BottomCard label="Aucun véhicule">
          <NoVehicle
            title={action && `Aucun véhicule dans ${action}`}
            hint={action && 'Il est peut-être archivé, ou dans une autre Action.'}
          >
            {typeButton}
          </NoVehicle>
        </BottomCard>
      )}
      {failed && <BottomCard label="Recherche impossible"><SearchFailed read onRetry={retry} isRetrying={isRetrying}>{typeButton}</SearchFailed></BottomCard>}
    </Box>
  )
}

type Props = ViewProps & { opened: boolean; onClose: () => void }

/** Scanner de la page Véhicules (story 9.3, F1 à F6) : plein écran, il ouvre la fiche du véhicule dont la plaque est lue. */
export function PlateScanner({ opened, onClose, ...view }: Props) {
  return (
    // Le focus n'est pas rendu au bouton de scan : « Taper la plaque » le met dans la recherche
    <Modal.Root opened={opened} onClose={onClose} fullScreen returnFocus={false} transitionProps={{ duration: 0 }}>
      <Modal.Content>
        <Stack gap={0} h="100dvh">
          <Modal.Header bg="brand" c="white" px={4} mih={52} style={{ justifyContent: 'flex-start', gap: 4, paddingTop: 'env(safe-area-inset-top)', paddingBottom: 0, flexShrink: 0 }}>
            <Modal.CloseButton aria-label="Fermer" size={48} m={0} c="white" variant="transparent" icon={<IconX size={24} />} />
            <Box>
              <Modal.Title fw={700} lh={1.2}>Scanner une plaque</Modal.Title>
              <Text size="xs" inherit fz="xs" fw={400}>La fiche du véhicule s'ouvre</Text>
            </Box>
          </Modal.Header>
          <ScannerView {...view} />
        </Stack>
      </Modal.Content>
    </Modal.Root>
  )
}
