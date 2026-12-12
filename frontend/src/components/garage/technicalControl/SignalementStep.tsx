import { Badge, Button, Checkbox, CloseButton, Group, MultiSelect, Paper, Stack, Text, TextInput } from '@mantine/core'
import { useList } from '@refinedev/core'
import { IconFlag, IconInfoCircle, IconPencilPlus } from '@tabler/icons-react'
import { SEVERITY_ICON } from './technicalControlIcons'
import { SEVERITY_COLOR, ctDate } from './technicalControlUtils'
import { SignalementDefect, signalementError } from './signalementUtils'
import { defectSeverityLabelMap } from '../../../constants'
import { DefectSeverityEnum } from '../../../types/schema.d'

const FIELD_48 = { input: { minHeight: 48 } }

/**
 * Étape « Créer des signalements » (story 4.2, AC 11 et 14) : une ligne par défaillance majeure ou critique, cochée par
 * défaut. Chaque tâche du catalogue choisie devient un signalement ; un signalement libre est un choix explicite, avec
 * le nom de la tâche. `showErrors` : après une tentative d'enregistrement.
 */
export function SignalementStep({ defects, vehicleType, showErrors = false, onChange }: {
  defects: SignalementDefect[]
  vehicleType: string
  showErrors?: boolean
  onChange: (key: number, patch: Partial<SignalementDefect>) => void
}) {
  const { data: catalog } = useList<{ id: number; name: string }>({
    resource: 'garage/task-catalog',
    filters: [{ field: 'vehicle_types', operator: 'eq', value: vehicleType }],
    pagination: { mode: 'off' },
  })
  const eligible = defects.filter((d) => d.severity !== DefectSeverityEnum.minor)
  if (eligible.length === 0) return null

  return (
    <Stack gap="sm">
      <Text fz={13} c="dimmed">
        Chaque tâche choisie devient un signalement « à prévoir » dans l’onglet Entretien, clos par l’intervention qui la
        réalise. Un signalement libre n’est clos que par un écartement.
      </Text>
      {eligible.map((defect) => {
        const Icon = SEVERITY_ICON[defect.severity]
        const hasSaved = defect.saved.length > 0
        const checked = defect.signalement || hasSaved
        const savedTasks = new Set(defect.saved.map((s) => s.catalogTaskId))
        const options = (catalog?.data ?? [])
          .filter((t) => !savedTasks.has(t.id))
          .map((t) => ({ value: String(t.id), label: t.name }))
        const error = showErrors ? signalementError(defect) : null
        return (
          <Paper key={defect.key} withBorder radius="md" p="sm" bg={checked ? 'orange.0' : undefined}
            style={error ? { borderColor: 'var(--mantine-color-red-6)' } : undefined}>
            <Stack gap={8}>
              <Group justify="space-between" wrap="nowrap" align="flex-start">
                <Checkbox
                  size="md" mih={44} styles={{ body: { alignItems: 'center' } }}
                  checked={checked} disabled={hasSaved}
                  onChange={(e) => onChange(defect.key, { signalement: e.currentTarget.checked })}
                  label={<Text fz={14} fw={700}>{defect.label || 'Défaillance sans libellé'}</Text>}
                  aria-label={`Créer des signalements pour « ${defect.label || 'défaillance sans libellé'} »`}
                />
                <Badge variant="light" color={SEVERITY_COLOR[defect.severity]} leftSection={<Icon size={13} />} tt="none" style={{ flexShrink: 0 }}>
                  {defectSeverityLabelMap[defect.severity]}
                </Badge>
              </Group>
              {defect.alreadySignaledOn && !hasSaved && (
                <Group gap={6} wrap="nowrap" align="flex-start">
                  <IconInfoCircle size={15} color="var(--mantine-color-blue-7)" aria-hidden style={{ flexShrink: 0, marginTop: 2 }} />
                  <Text fz={13}>Déjà signalée sur le CT du {ctDate(defect.alreadySignaledOn)}, signalement encore ouvert.</Text>
                </Group>
              )}
              {defect.saved.map((s) => (
                <Group key={s.id} gap={6} wrap="nowrap">
                  <IconFlag size={15} color="var(--mantine-color-orange-7)" aria-hidden style={{ flexShrink: 0 }} />
                  <Text fz={13.5} style={{ flex: 1 }}>{s.name}</Text>
                  <Badge variant="outline" color={s.dismissedAt ? 'gray' : 'orange'} tt="none" size="sm">
                    {s.dismissedAt ? `Écarté le ${ctDate(s.dismissedAt)}` : 'Signalement créé'}
                  </Badge>
                  {!s.dismissedAt && (
                    // Un signalement écarté reste (trace de l'écartement) ; les autres se retirent
                    <CloseButton size={36} aria-label={`Retirer le signalement « ${s.name} »`}
                      onClick={() => onChange(defect.key, { saved: defect.saved.filter((x) => x.id !== s.id) })} />
                  )}
                </Group>
              ))}
              {checked && (
                <>
                  <MultiSelect
                    label={hasSaved ? 'Ajouter des tâches du catalogue' : 'Tâches du catalogue'} size="md" styles={FIELD_48}
                    placeholder={defect.taskIds.length ? undefined : 'Choisir une ou plusieurs tâches'}
                    data={options} searchable clearable value={defect.taskIds.map(String)}
                    onChange={(values) => onChange(defect.key, { taskIds: values.map(Number) })}
                    nothingFoundMessage="Aucune tâche" comboboxProps={{ withinPortal: true }}
                  />
                  {defect.free ? (
                    <Group gap={6} wrap="nowrap" align="flex-end">
                      <TextInput
                        label="Signalement libre : nom de la tâche" size="md" styles={FIELD_48} style={{ flex: 1 }} autoFocus
                        value={defect.freeName} onChange={(e) => onChange(defect.key, { freeName: e.currentTarget.value })}
                        error={showErrors && !defect.freeName.trim() ? 'Nom obligatoire' : undefined}
                      />
                      <CloseButton size={44} mb={showErrors && !defect.freeName.trim() ? 22 : 2} aria-label="Retirer le signalement libre"
                        onClick={() => onChange(defect.key, { free: false, freeName: '' })} />
                    </Group>
                  ) : (
                    <Button variant="subtle" color="gray" size="sm" mih={44} leftSection={<IconPencilPlus size={16} />}
                      style={{ alignSelf: 'flex-start' }}
                      onClick={() => onChange(defect.key, { free: true, freeName: defect.freeName || defect.label })}>
                      Ajouter un signalement libre (hors catalogue)
                    </Button>
                  )}
                  {error && <Text c="red.8" fz={13} fw={600}>{error}</Text>}
                </>
              )}
            </Stack>
          </Paper>
        )
      })}
    </Stack>
  )
}
