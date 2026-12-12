import { Badge, Group, Text, Tooltip } from '@mantine/core'
import { VehicleTechnicalControl } from '../../../types/garage'
import { ctStatusDisplay, ctStatusExplanation } from './technicalControlUtils'
import { CT_ICONS } from './technicalControlIcons'

type SummaryProps = { summary: VehicleTechnicalControl | null | undefined }

/** Ligne « Contrôle technique : … » du bloc Informations (desktop et feuille mobile), visible par tous (AC 13). */
export function TechnicalControlInfoLine({ summary }: SummaryProps) {
  const display = ctStatusDisplay(summary)
  const Icon = CT_ICONS[display.icon]
  const color = display.alert ? `${display.color}.8` : undefined
  const explanation = ctStatusExplanation(summary)
  return (
    <Group gap={6} wrap="nowrap" align="center">
      <Text fw="bold" style={{ whiteSpace: 'nowrap' }}>Contrôle technique :</Text>
      <Tooltip label={explanation} disabled={!explanation} multiline w={320} withArrow events={{ hover: true, focus: true, touch: true }}>
        <Group gap={4} wrap="nowrap" c={color} tabIndex={explanation ? 0 : undefined} style={{ cursor: 'help' }}>
          {display.alert && <Icon size={16} aria-hidden style={{ flexShrink: 0 }} />}
          <Text c={display.alert ? color : summary && summary.status !== 'not_required' ? undefined : 'dimmed'} fw={display.alert ? 700 : undefined}
            td={explanation ? 'underline dotted' : undefined}>
            {display.info}
          </Text>
        </Group>
      </Tooltip>
    </Group>
  )
}

/** Badge court de l'en-tête mobile, seulement quand le statut est orange ou rouge. */
export function TechnicalControlHeaderBadge({ summary }: SummaryProps) {
  const display = ctStatusDisplay(summary)
  if (!display.headerBadge) return null
  const Icon = CT_ICONS[display.icon]
  return (
    <Badge variant="light" color={display.color} leftSection={<Icon size={12} aria-hidden />} style={{ flexShrink: 0 }}>
      {display.headerBadge}
    </Badge>
  )
}

/** Badge du panneau latéral de l'intervention (rien si aucun CT ou CT non requis). */
export function TechnicalControlSideBadge({ summary }: SummaryProps) {
  const display = ctStatusDisplay(summary)
  if (!display.side) return null
  const Icon = CT_ICONS[display.icon]
  return (
    <Badge variant="light" color={display.color} leftSection={<Icon size={12} aria-hidden />}>
      {display.side}
    </Badge>
  )
}
