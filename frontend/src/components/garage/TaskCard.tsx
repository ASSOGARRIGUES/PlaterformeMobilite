import { useState } from 'react'
import {
  Paper,
  Group,
  Stack,
  Text,
  ActionIcon,
  Collapse,
  Textarea,
  Button,
  FileButton,
  Image,
  Box,
  UnstyledButton,
} from '@mantine/core'
import { IconTrash, IconChevronDown, IconChevronUp, IconX, IconCameraFilled, IconPlus } from '@tabler/icons-react'
import { LocalTask, LocalTaskPart } from '../../types/garage'
import { computePartsSubtotal, newLocalId, readAsBase64 } from './taskCardUtils'
import { compressedOrOriginal } from './photoUtils'
import { PendingPhotoMark } from './inspection/PendingPhotoMark'
import { WearSlider } from './WearSlider'
import { wearZoneKey } from './wearUtils'
import { useGarageConfig } from '../../hooks/garage/useGarageConfig'
import { PhotoLightbox } from './PhotoLightbox'
import { PeriodicityBadge } from './PeriodicityBadge'
import { TaskPartRow } from './TaskPartRow'
import { taskIcon } from './maintenance/taskIcons'

type TaskCardProps = {
  task: LocalTask
  onChange: (task: LocalTask) => void
  onCommit?: (task: LocalTask) => void
  onRemove: () => void
  readOnly?: boolean
  /** Ouvre la carte dès le montage (tâche qui vient d'être ajoutée) pour inciter à remplir les détails */
  defaultExpanded?: boolean
  /** Mode contrôlé (grille desktop 2 colonnes) : synchronise l'ouverture avec `onToggleExpanded` au lieu de l'état interne */
  expanded?: boolean
  onToggleExpanded?: () => void
  /** `planned` : opération à prévoir d'une fiche de contrôle, sans pièces, sous-total ni usure (description et photos seulement). */
  variant?: 'default' | 'planned'
  /** Confirmation avant de retirer une photo (édition d'une fiche validée, story 3.3) ; absent : retrait immédiat. */
  onConfirmPhotoRemoval?: (proceed: () => void) => void
  /** Saisie du contrôle (story 6.1) : une horloge sur chaque photo pas encore reçue par le serveur. */
  pendingPhotos?: boolean
}

export function TaskCard({
  task,
  onChange,
  onCommit,
  onRemove,
  readOnly = false,
  defaultExpanded = false,
  expanded: expandedProp,
  onToggleExpanded,
  variant = 'default',
  onConfirmPhotoRemoval,
  pendingPhotos = false,
}: TaskCardProps) {
  const isPlanned = variant === 'planned'
  const [internalExpanded, setInternalExpanded] = useState(defaultExpanded)
  const expanded = expandedProp ?? internalExpanded
  const toggleExpanded = onToggleExpanded ?? (() => setInternalExpanded((e) => !e))
  const [previewIndex, setPreviewIndex] = useState<number | null>(null)
  const TaskIcon = taskIcon(task.icon)
  const { config: wearConfig } = useGarageConfig()
  const wearIsCritical = wearConfig ? wearZoneKey(task.wearLevel ?? 10, wearConfig) === 'critical' : false

  const commit = (updated: LocalTask) => {
    onChange(updated)
    onCommit?.(updated)
  }

  const updateParts = (parts: LocalTaskPart[]) => onChange({ ...task, parts })

  const addPart = () => {
    commit({ ...task, parts: [...task.parts, { localId: newLocalId(), name: '', unitPrice: 0, quantity: 1 }] })
  }

  const updatePart = (localId: string, patch: Partial<LocalTaskPart>) => {
    updateParts(task.parts.map((part) => (part.localId === localId ? { ...part, ...patch } : part)))
  }

  const removePart = (localId: string) => {
    commit({ ...task, parts: task.parts.filter((part) => part.localId !== localId) })
  }

  const addPhoto = async (file: File | null) => {
    if (!file) return
    try {
      const dataUrl = await readAsBase64(await compressedOrOriginal(file))
      commit({ ...task, photos: [...task.photos, dataUrl], photoIds: task.photoIds && [...task.photoIds, null] })
    } catch (error) {
      console.error('Erreur de lecture de la photo', error)
    }
  }

  const removePhoto = (index: number) => {
    // `photoIds` reste aligné sur `photos` : sinon une photo du serveur prendrait l'identifiant d'une autre (story 6.1)
    const proceed = () => commit({ ...task, photos: task.photos.filter((_, i) => i !== index), photoIds: task.photoIds?.filter((_, i) => i !== index) })
    if (onConfirmPhotoRemoval) onConfirmPhotoRemoval(proceed)
    else proceed()
  }

  return (
    <Paper shadow="sm" radius={4} p="md" withBorder>
      <UnstyledButton onClick={toggleExpanded} style={{ width: '100%' }}>
        <Group justify="space-between" wrap="nowrap">
          <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
            <Group gap="xs" wrap="nowrap">
              <TaskIcon size={20} stroke={2} style={{ flexShrink: 0 }} />
              <Text fw={500} truncate="end">
                {task.name}
              </Text>
            </Group>
            <PeriodicityBadge label={task.periodicityLabel} style={{ alignSelf: 'flex-start', marginLeft: 28 }} />
          </Stack>
          <Group gap="xs" wrap="nowrap" style={{ flexShrink: 0 }}>
            {!readOnly && (
              <ActionIcon
                variant="subtle"
                color="red"
                size={isPlanned ? 48 : undefined}
                onClick={(e) => {
                  e.stopPropagation()
                  onRemove()
                }}
                aria-label="Supprimer la tâche"
              >
                <IconTrash size={18} stroke={2} />
              </ActionIcon>
            )}
            {expanded ? <IconChevronUp size={18} stroke={2} /> : <IconChevronDown size={18} stroke={2} />}
          </Group>
        </Group>
      </UnstyledButton>

      <Collapse in={expanded}>
        <Stack gap="md" mt="md">
          {!isPlanned && task.isWearTask && task.type === 'done' && (
            <Stack gap={4}>
              <Text size="sm">
                État de la pièce posée :{' '}
                <Text
                  span
                  fw={600}
                  c={wearIsCritical ? 'red.8' : undefined}
                >
                  {task.wearLevel ?? 10}/10
                </Text>
              </Text>
              {!readOnly && wearConfig && (
                <WearSlider
                  value={task.wearLevel ?? 10}
                  onChange={(value) => onChange({ ...task, wearLevel: value })}
                  onChangeEnd={(value) => onCommit?.({ ...task, wearLevel: value })}
                  config={wearConfig}
                  label={`État de la pièce posée : ${task.name}`}
                />
              )}
            </Stack>
          )}

          {!isPlanned && (
            <Stack gap="xs">
              <Text size="sm" fw={500}>
                Pièces
              </Text>
              {readOnly && task.parts.length === 0 && (
                <Text size="sm" c="dimmed">Aucune pièce</Text>
              )}
              {readOnly
                ? task.parts.map((part) => (
                    <Group key={part.localId} justify="space-between" wrap="nowrap">
                      <Text size="sm">{part.name || '—'}</Text>
                      <Text size="sm" ff="monospace" c="dimmed" style={{ fontVariantNumeric: 'tabular-nums' }}>
                        {part.quantity} × {part.unitPrice.toFixed(2)} €
                      </Text>
                    </Group>
                  ))
                : task.parts.map((part) => (
                    <TaskPartRow
                      key={part.localId}
                      part={part}
                      onChange={(patch) => updatePart(part.localId, patch)}
                      onCommit={() => onCommit?.(task)}
                      onRemove={() => removePart(part.localId)}
                    />
                  ))}
              {!readOnly && (
                <Button variant="light" leftSection={<IconPlus size={16} stroke={2} />} onClick={addPart}>
                  Ajouter une pièce
                </Button>
              )}
            </Stack>
          )}

          <Stack gap={4}>
            <Text size="sm" fw={500}>
              Description
            </Text>
            {readOnly ? (
              <Text size="sm" c={task.description ? undefined : 'dimmed'}>
                {task.description || 'Aucune description renseignée'}
              </Text>
            ) : (
              <Textarea
                placeholder="Détails complémentaires (optionnel)"
                value={task.description ?? ''}
                onChange={(e) => onChange({ ...task, description: e.currentTarget.value })}
                onBlur={() => onCommit?.(task)}
              />
            )}
          </Stack>

          <Stack gap="xs">
            <Text size="sm" fw={500}>
              Photos
            </Text>
            {readOnly && task.photos.length === 0 && (
              <Text size="sm" c="dimmed">
                Aucune photo
              </Text>
            )}
            <Group gap="xs">
              {task.photos.map((photo, index) => (
                <Box key={index} pos="relative">
                  <Image
                    src={photo}
                    w={80}
                    h={80}
                    radius={4}
                    fit="cover"
                    style={{ cursor: 'pointer' }}
                    onClick={() => setPreviewIndex(index)}
                  />
                  {pendingPhotos && task.photoIds?.[index] == null && <PendingPhotoMark />}
                  {!readOnly && (
                    <ActionIcon
                      size="xs"
                      color="red"
                      variant="filled"
                      radius="xl"
                      pos="absolute"
                      top={-6}
                      right={-6}
                      onClick={() => removePhoto(index)}
                      aria-label="Supprimer la photo"
                    >
                      <IconX size={12} stroke={2} />
                    </ActionIcon>
                  )}
                </Box>
              ))}
              {!readOnly && (
                <FileButton onChange={addPhoto} accept="image/*" capture="environment">
                  {(props) => (
                    <ActionIcon {...props} size={80} variant="light" radius={4} aria-label="Ajouter une photo">
                      <IconCameraFilled size={28} stroke={2} />
                    </ActionIcon>
                  )}
                </FileButton>
              )}
            </Group>
          </Stack>

          {!isPlanned && (
            <Group justify="flex-end">
              <Text ff="monospace" size="sm">
                Sous-total : {computePartsSubtotal(task.parts).toFixed(2)} €
              </Text>
            </Group>
          )}
        </Stack>
      </Collapse>

      {previewIndex !== null && (
        <PhotoLightbox
          photos={task.photos}
          index={previewIndex}
          onIndexChange={setPreviewIndex}
          onClose={() => setPreviewIndex(null)}
        />
      )}
    </Paper>
  )
}
