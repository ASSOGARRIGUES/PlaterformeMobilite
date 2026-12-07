import { Badge, Checkbox, Group, Paper, Select, Stack, Text, TextInput } from '@mantine/core'
import { useList } from '@refinedev/core'
import { IconFlag } from '@tabler/icons-react'
import { SEVERITY_ICON } from './technicalControlIcons'
import { SEVERITY_COLOR, ctDate } from './technicalControlUtils'
import { defectSeverityLabelMap } from '../../../constants'
import { DefectSeverityEnum } from '../../../types/schema.d'

export interface SignalementDefect {
  key: number
  severity: DefectSeverityEnum
  label: string
  signalement: boolean
  catalogTaskId: number | null
  /** Signalement déjà enregistré (modification d'un CT) : il ne se décoche plus, on l'écarte depuis l'onglet Entretien. */
  saved: boolean
  catalogTaskName?: string | null
  dismissedAt?: string | null
}

const FIELD_48 = { input: { height: 48, minHeight: 48 } }

/**
 * Étape « Créer des signalements » (story 4.2, AC 11 et 14) : une ligne par défaillance majeure ou critique, cochée par
 * défaut, libellé modifiable, tâche du catalogue facultative. Écran non maquetté : à revoir avec la maquette.
 */
export function SignalementStep({ defects, vehicleType, onChange }: {
  defects: SignalementDefect[]
  vehicleType: string
  onChange: (key: number, patch: Partial<SignalementDefect>) => void
}) {
  const { data: catalog } = useList<{ id: number; name: string }>({
    resource: 'garage/task-catalog',
    filters: [{ field: 'vehicle_types', operator: 'eq', value: vehicleType }],
    pagination: { mode: 'off' },
  })
  const options = (catalog?.data ?? []).map((t) => ({ value: String(t.id), label: t.name }))
  const eligible = defects.filter((d) => d.severity !== DefectSeverityEnum.minor)
  if (eligible.length === 0) return null

  return (
    <Stack gap="sm">
      <Text fz={13} c="dimmed">
        Chaque défaillance cochée devient un signalement « à prévoir » dans l’onglet Entretien. Avec une tâche du catalogue,
        l’intervention qui la réalise clôt le signalement.
      </Text>
      {eligible.map((defect) => {
        const Icon = SEVERITY_ICON[defect.severity]
        return (
          <Paper key={defect.key} withBorder radius="md" p="sm" bg={defect.signalement ? 'orange.0' : undefined}>
            <Stack gap={8}>
              <Group justify="space-between" wrap="nowrap" align="flex-start">
                <Checkbox
                  size="md" mih={44} styles={{ body: { alignItems: 'center' } }}
                  checked={defect.signalement} disabled={defect.saved}
                  onChange={(e) => onChange(defect.key, { signalement: e.currentTarget.checked })}
                  label={<Text fz={14} fw={700}>Créer un signalement</Text>}
                  aria-label={`Créer un signalement pour « ${defect.label || 'défaillance sans libellé'} »`}
                />
                <Badge variant="light" color={SEVERITY_COLOR[defect.severity]} leftSection={<Icon size={13} />} tt="none">
                  {defectSeverityLabelMap[defect.severity]}
                </Badge>
              </Group>
              {defect.saved ? (
                <Group gap={6}>
                  <IconFlag size={15} color="var(--mantine-color-orange-7)" aria-hidden />
                  <Text fz={13.5}>{defect.label}{defect.catalogTaskName ? ` · ${defect.catalogTaskName}` : ''}</Text>
                  <Badge variant="outline" color={defect.dismissedAt ? 'gray' : 'orange'} tt="none" size="sm">
                    {defect.dismissedAt ? `Écarté le ${ctDate(defect.dismissedAt)}` : 'Signalement créé'}
                  </Badge>
                </Group>
              ) : defect.signalement && (
                <>
                  <TextInput label="Libellé du signalement" size="md" styles={FIELD_48} value={defect.label}
                    onChange={(e) => onChange(defect.key, { label: e.currentTarget.value })} />
                  <Select label="Tâche du catalogue (facultatif)" size="md" styles={FIELD_48} placeholder="Aucune : signalement libre"
                    data={options} searchable clearable value={defect.catalogTaskId != null ? String(defect.catalogTaskId) : null}
                    onChange={(value) => onChange(defect.key, { catalogTaskId: value ? Number(value) : null })}
                    nothingFoundMessage="Aucune tâche" comboboxProps={{ withinPortal: true }} />
                </>
              )}
            </Stack>
          </Paper>
        )
      })}
    </Stack>
  )
}
