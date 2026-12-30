import { ReactNode } from 'react'
import { ActionIcon, Box, FileButton, Group, Image, Paper, Stack, Text, Textarea, UnstyledButton } from '@mantine/core'
import { IconAlertTriangle, IconCameraFilled, IconTrash, IconX } from '@tabler/icons-react'
import { LocalDamage } from '../../../types/garage'
import { PendingPhotoMark } from './PendingPhotoMark'

type DamageCardProps = {
  damage: LocalDamage
  /** Position (0-based) dans la liste : « Dégât 1 ». */
  index: number
  onRemove: () => void
  onAddPhoto: (file: File | null) => void
  onRemovePhoto: (photoIndex: number) => void
  onDescriptionChange: (description: string) => void
  onDescriptionBlur?: () => void
  descriptionError?: string
  descriptionHint?: string
  /** Habillage des photos et de la description (édition d'une fiche validée : état d'enregistrement par champ). */
  wrapPhotos?: (node: ReactNode) => ReactNode
  wrapDescription?: (node: ReactNode) => ReactNode
  /** Saisie du contrôle (story 6.1) : une horloge sur chaque photo pas encore reçue par le serveur. */
  pendingPhotos?: boolean
}

const same = (node: ReactNode) => node

/**
 * Carte d'un dégât, commune à la saisie (3.2) et à l'édition d'une fiche validée (3.3) : description, photos 80 × 80,
 * suppression 48 px. La croix « retirer la photo » est dessinée à 28 px dans le coin de la photo, sa zone tactile fait 48 px.
 */
export function DamageCard({
  damage, index, onRemove, onAddPhoto, onRemovePhoto, onDescriptionChange, onDescriptionBlur,
  descriptionError, descriptionHint, wrapPhotos = same, wrapDescription = same, pendingPhotos = false,
}: DamageCardProps) {
  const number = index + 1
  return (
    <Paper withBorder radius="md" p="sm">
      <Stack gap="sm">
        <Group justify="space-between" wrap="nowrap">
          <Group gap={8} wrap="nowrap">
            <IconAlertTriangle size={19} color="var(--mantine-color-orange-7)" aria-hidden />
            <Text fw={700}>Dégât {number}</Text>
          </Group>
          <ActionIcon variant="subtle" color="red" size={48} aria-label={`Supprimer le dégât ${number}`} onClick={onRemove}>
            <IconTrash size={20} />
          </ActionIcon>
        </Group>
        {wrapPhotos(
          <Group gap="xs">
            {damage.photos.map((photo, photoIndex) => (
              <Box key={photoIndex} pos="relative">
                <Image src={photo} w={80} h={80} radius={4} fit="cover" alt={`Photo ${photoIndex + 1} du dégât ${number}`} />
                {pendingPhotos && damage.photoIds?.[photoIndex] == null && <PendingPhotoMark />}
                <UnstyledButton
                  pos="absolute"
                  top={-8}
                  right={-8}
                  w={48}
                  h={48}
                  aria-label={`Retirer la photo ${photoIndex + 1} du dégât ${number}`}
                  onClick={() => onRemovePhoto(photoIndex)}
                  style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                >
                  <Box
                    w={28}
                    h={28}
                    bg="red.6"
                    c="white"
                    style={{ borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                  >
                    <IconX size={14} aria-hidden />
                  </Box>
                </UnstyledButton>
              </Box>
            ))}
            <FileButton onChange={onAddPhoto} accept="image/*" capture="environment">
              {(props) => (
                <ActionIcon {...props} size={80} variant="light" radius={4} aria-label={`Ajouter une photo au dégât ${number}`}>
                  <IconCameraFilled size={28} />
                </ActionIcon>
              )}
            </FileButton>
          </Group>,
        )}
        {wrapDescription(
          <Textarea
            placeholder="Où ? Quoi ?"
            aria-label={`Description du dégât ${number}`}
            description={descriptionHint}
            value={damage.description}
            error={descriptionError}
            onChange={(event) => onDescriptionChange(event.currentTarget.value)}
            onBlur={onDescriptionBlur}
            minRows={2}
            autosize
          />,
        )}
      </Stack>
    </Paper>
  )
}
