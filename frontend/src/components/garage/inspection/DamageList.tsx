import { useRef } from 'react'
import { showNotification } from '@mantine/notifications'
import { Button, Stack } from '@mantine/core'
import { IconPlus } from '@tabler/icons-react'
import { LocalDamage } from '../../../types/garage'
import { newLocalId, readAsBase64 } from '../taskCardUtils'
import { compressedOrOriginal } from '../photoUtils'
import { DamageCard } from './DamageCard'

type DamageListProps = {
  items: LocalDamage[]
  onChange: (items: LocalDamage[]) => void
  /** Index (0-based) du dégât dont la description est refusée, pour l'afficher en rouge. */
  invalidIndex?: number | null
}

/** Une carte par dégât (`DamageCard`) ; « Ajouter un dégât » en bas. */
export function DamageList({ items, onChange, invalidIndex = null }: DamageListProps) {
  // Dernière liste connue : la lecture d'une photo est asynchrone, une saisie a pu avoir lieu entre-temps.
  const itemsRef = useRef(items)
  itemsRef.current = items
  const update = (localId: string, patch: Partial<LocalDamage>) =>
    onChange(itemsRef.current.map((item) => (item.localId === localId ? { ...item, ...patch } : item)))

  const addPhoto = async (damage: LocalDamage, file: File | null) => {
    if (!file) return
    try {
      const dataUrl = await readAsBase64(await compressedOrOriginal(file))
      const latest = itemsRef.current.find((item) => item.localId === damage.localId)
      if (!latest) return
      update(damage.localId, { photos: [...latest.photos, dataUrl], photoIds: [...(latest.photoIds ?? latest.photos.map(() => null)), null] })
    } catch (error) {
      console.error('Erreur de lecture de la photo', error)
      showNotification({ color: 'red', message: "La photo n'a pas pu être lue." })
    }
  }

  const removePhoto = (damage: LocalDamage, index: number) =>
    update(damage.localId, {
      photos: damage.photos.filter((_, i) => i !== index),
      photoIds: (damage.photoIds ?? damage.photos.map(() => null)).filter((_, i) => i !== index),
    })

  return (
    <Stack gap="sm">
      {items.map((damage, index) => (
        <DamageCard
          key={damage.localId}
          damage={damage}
          index={index}
          onRemove={() => onChange(items.filter((item) => item.localId !== damage.localId))}
          onAddPhoto={(file) => addPhoto(damage, file)}
          onRemovePhoto={(photoIndex) => removePhoto(damage, photoIndex)}
          onDescriptionChange={(description) => update(damage.localId, { description })}
          descriptionError={invalidIndex === index ? 'Description manquante' : undefined}
          pendingPhotos
        />
      ))}
      <Button
        variant="light"
        mih={52}
        leftSection={<IconPlus size={18} />}
        onClick={() => onChange([...items, { localId: newLocalId(), description: '', photos: [], photoIds: [] }])}
      >
        Ajouter un dégât
      </Button>
    </Stack>
  )
}
