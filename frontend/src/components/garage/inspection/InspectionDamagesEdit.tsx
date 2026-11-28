import { Button, Stack } from '@mantine/core'
import { showNotification } from '@mantine/notifications'
import { IconPlus } from '@tabler/icons-react'
import { LocalDamage } from '../../../types/garage'
import { readAsBase64 } from '../taskCardUtils'
import { useSaveEngine } from '../../../hooks/garage/useSaveEngine'
import { EditField } from './InspectionEditParts'
import { DamageCard } from './DamageCard'

type Props = {
  engine: ReturnType<typeof useSaveEngine>
  items: LocalDamage[]
  onAdd: () => void
  onType: (localId: string, description: string) => void
  onCommitDescription: (localId: string) => void
  onAddPhoto: (localId: string, dataUrl: string) => void
  onRemovePhoto: (localId: string, index: number) => void
  onRemove: (localId: string) => void
}

/** Dégâts d'une fiche validée : chaque champ s'enregistre aussitôt ; un nouveau dégât part avec sa première description. */
export function InspectionDamagesEdit({ engine, items, onAdd, onType, onCommitDescription, onAddPhoto, onRemovePhoto, onRemove }: Props) {
  const addPhoto = async (localId: string, file: File | null) => {
    if (!file) return
    try {
      onAddPhoto(localId, await readAsBase64(file))
    } catch (error) {
      console.error('Erreur de lecture de la photo', error)
      showNotification({ color: 'red', message: "La photo n'a pas pu être lue." })
    }
  }
  return (
    <Stack gap="sm">
      {items.map((damage, index) => (
        // Groupe « suppression » : en cas d'échec la carte revient avec son alerte et « Réessayer ».
        <EditField key={damage.localId} engine={engine} groups={[`damage.${damage.localId}.remove`]} ring={false}>
          <DamageCard
            damage={damage}
            index={index}
            onRemove={() => onRemove(damage.localId)}
            onAddPhoto={(file) => addPhoto(damage.localId, file)}
            onRemovePhoto={(photoIndex) => onRemovePhoto(damage.localId, photoIndex)}
            onDescriptionChange={(description) => onType(damage.localId, description)}
            onDescriptionBlur={() => onCommitDescription(damage.localId)}
            descriptionHint={damage.serverId ? undefined : 'Le dégât est enregistré dès que sa description est renseignée.'}
            wrapPhotos={(node) => <EditField engine={engine} groups={[`damage.${damage.localId}.photos`]}>{node}</EditField>}
            wrapDescription={(node) => <EditField engine={engine} groups={[`damage.${damage.localId}.description`]} label="Description">{node}</EditField>}
          />
        </EditField>
      ))}
      <Button variant="light" mih={52} leftSection={<IconPlus size={18} />} onClick={onAdd}>Ajouter un dégât</Button>
    </Stack>
  )
}
