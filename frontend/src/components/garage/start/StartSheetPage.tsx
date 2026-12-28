import { useEffect, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Alert, Button, Center, Loader, Stack } from '@mantine/core'
import { IconAlertCircle, IconLock, IconWifiOff } from '@tabler/icons-react'
import { PageBar } from '../../layout/PageBar'
import { useOnlineStatus } from '../../../hooks/garage/useOnlineStatus'
import { useStartSheet } from '../../../hooks/garage/useStartSheet'
import { SHEET_KINDS, SheetKind } from './sheetKinds'
import { StartByPlate } from './StartByPlate'
import { useWorksOffline } from '../../network/NetworkGate'

/**
 * Page « Nouveau contrôle » / « Nouvelle intervention » (story 9.1). Avec `?vehicle=` (fiche véhicule), la fiche est créée
 * tout de suite ; sans, on démarre par la plaque. Hors ligne : rien ne peut être créé.
 */
export function StartSheetPage({ kind, onBack }: { kind: SheetKind; onBack: () => void }) {
  const [searchParams] = useSearchParams()
  const vehicleParam = searchParams.get('vehicle')
  const isOnline = useOnlineStatus()
  // Hors ligne, la page a son propre message : rien ne peut être créé (story 9.1)
  useWorksOffline(!isOnline)
  const { start, retry, error, isCreating } = useStartSheet(kind)
  const startedRef = useRef(false)

  useEffect(() => {
    if (vehicleParam && isOnline && !startedRef.current) {
      startedRef.current = true
      void start({ vehicleId: Number(vehicleParam) })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vehicleParam, isOnline])

  const { title, offline } = SHEET_KINDS[kind]
  const header = <PageBar title={title} subtitle={vehicleParam ? undefined : 'Visez ou tapez la plaque'} onBack={onBack} refreshable={false} />

  if (!isOnline) {
    return (
      <Stack p="md" maw={480}>
        {header}
        <Alert color="orange" icon={<IconWifiOff size={18} />}>{offline}</Alert>
      </Stack>
    )
  }

  if (error) {
    return (
      <Stack p="md" maw={480}>
        {header}
        <Alert color="red" icon={error.canRetry ? <IconAlertCircle size={22} /> : <IconLock size={22} />} role="alert">{error.message}</Alert>
        {error.canRetry && <Button mih={48} onClick={retry}>Réessayer</Button>}
      </Stack>
    )
  }

  if (vehicleParam) {
    return (
      <>
        {header}
        <Center h="60vh"><Loader /></Center>
      </>
    )
  }

  return (
    <>
      {header}
      <StartByPlate kind={kind} start={start} isCreating={isCreating} />
    </>
  )
}
