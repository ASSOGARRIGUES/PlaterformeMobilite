import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useCreate, useList, useGo } from '@refinedev/core'
import { Center, Loader, Stack, Text } from '@mantine/core'
import { PageBar } from '../../../components/layout/PageBar'
import VehicleSelect from '../../../components/Vehicle/VehicleSelect'
import { useGoBack } from '../../../hooks/useReturnTo'
import { CreateInterventionPayload, InterventionSheet } from '../../../types/garage'

const InterventionCreate = () => {
  const [searchParams] = useSearchParams()
  const vehicleParam = searchParams.get('vehicle')
  const go = useGo()
  const goBack = useGoBack('/garage/intervention')
  const { mutateAsync: create } = useCreate()
  const createdRef = useRef(false)
  const [conflictVehicle, setConflictVehicle] = useState<number | null>(null)
  const [createError, setCreateError] = useState<string | null>(null)

  const doCreate = async (vehicleId: number) => {
    setCreateError(null)
    try {
      const response = await create({
        resource: 'garage/intervention',
        values: { vehicle: vehicleId } as CreateInterventionPayload,
        successNotification: false,
        errorNotification: false,
      })
      // Remplace cette page dans l'historique : y revenir avec ?vehicle= créerait une nouvelle fiche
      go({ to: `/garage/intervention/${response.data.id}`, type: 'replace' })
    } catch (error) {
      // 400 = une fiche est déjà ouverte pour ce véhicule (AC8) → on reprend l'existante
      const statusCode = (error as { statusCode?: number })?.statusCode
      if (statusCode === 400) {
        setConflictVehicle(vehicleId)
      } else {
        setCreateError("Impossible de créer la fiche d'intervention. Réessayez.")
      }
    }
  }

  // Création automatique quand le véhicule est présélectionné (?vehicle=<id>)
  useEffect(() => {
    if (vehicleParam && !createdRef.current) {
      createdRef.current = true
      void doCreate(Number(vehicleParam))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vehicleParam])

  // Reprise de la fiche ouverte existante en cas de conflit (AC8)
  const { data: openSheets, isFetched: openSheetsFetched } = useList<InterventionSheet>({
    resource: 'garage/intervention',
    filters: [
      { field: 'vehicle', operator: 'eq', value: conflictVehicle },
      { field: 'status', operator: 'eq', value: 'open' },
    ],
    pagination: { pageSize: 1 },
    queryOptions: { enabled: conflictVehicle != null },
  })
  useEffect(() => {
    if (!openSheetsFetched) return
    const existing = openSheets?.data?.[0]
    if (existing) {
      go({ to: `/garage/intervention/${existing.id}`, type: 'replace' })
    } else {
      setCreateError("Impossible de créer la fiche d'intervention. Réessayez.")
    }
  }, [openSheets, openSheetsFetched, go])

  const header = <PageBar title="Nouvelle intervention" onBack={goBack} refreshable={false} />

  if (createError) {
    return (
      <Stack p="md" maw={480}>
        {header}
        <Text c="red">{createError}</Text>
      </Stack>
    )
  }

  if (!vehicleParam) {
    return (
      <Stack p="md" maw={480}>
        {header}
        <VehicleSelect
          onChange={(value) => {
            if (value) void doCreate(Number(value))
          }}
        />
      </Stack>
    )
  }

  return (
    <>
      {header}
      <Center h="60vh">
        <Loader />
      </Center>
    </>
  )
}

export default InterventionCreate
