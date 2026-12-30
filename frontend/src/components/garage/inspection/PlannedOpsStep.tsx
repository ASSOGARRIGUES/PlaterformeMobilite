import { useState } from 'react'
import { Button, Stack, Text } from '@mantine/core'
import { IconPlus } from '@tabler/icons-react'
import { components } from '../../../types/schema'
import { LocalTask } from '../../../types/garage'
import { TaskCard } from '../TaskCard'
import { TaskPicker } from '../TaskPicker'
import { TaskCatalogItem } from '../taskCardUtils'

type Vehicle = components['schemas']['Vehicle']

type PlannedOpsStepProps = {
  vehicle: Vehicle
  tasks: LocalTask[]
  isMutating: boolean
  onAdd: (task: LocalTask) => Promise<void>
  onChange: (task: LocalTask) => void
  onRemove: (localId: string) => void
  /** Catalogue gardé sur l'appareil (story 6.1) : « Ajouter une opération » marche hors ligne. */
  offlineCatalog?: TaskCatalogItem[]
}

/** Étape 7 : le garagiste ajoute des opérations à programmer ; aucune suggestion (l'onglet Entretien en reste la source). */
export function PlannedOpsStep({ vehicle, tasks, isMutating, onAdd, onChange, onRemove, offlineCatalog }: PlannedOpsStepProps) {
  const [pickerOpen, setPickerOpen] = useState(false)
  const existingCatalogTaskIds = tasks.map((task) => task.catalogTaskId).filter((id): id is number => id !== undefined)

  return (
    <Stack gap="sm">
      <Text c="dimmed" size="sm">
        {tasks.length === 0
          ? 'Vous n’avez planifié aucune opération à prévoir pour le moment. Cliquez sur « Ajouter une opération » si quelque chose est à prévoir.'
          : 'Opérations à programmer.'}
      </Text>
      {tasks.length > 0 && <Text fw={700} size="sm">À prévoir ({tasks.length})</Text>}
      {tasks.map((task) => (
        <TaskCard
          key={task.localId}
          variant="planned"
          task={task}
          onChange={onChange}
          onRemove={() => onRemove(task.localId)}
          pendingPhotos
        />
      ))}
      <Button
        variant="light"
        mih={52}
        leftSection={<IconPlus size={18} />}
        disabled={isMutating}
        onClick={() => setPickerOpen(true)}
      >
        Ajouter une opération
      </Button>
      <TaskPicker
        vehicleType={vehicle.type!}
        opened={pickerOpen}
        existingCatalogTaskIds={existingCatalogTaskIds}
        onClose={() => setPickerOpen(false)}
        offlineCatalog={offlineCatalog}
        onPick={(task) => {
          if (isMutating) return
          void onAdd({ ...task, type: 'planned' })
        }}
      />
    </Stack>
  )
}
