import { Group, Stack, Text, VisuallyHidden } from '@mantine/core'
import { IconAlertTriangle, IconClipboardList, IconLock } from '@tabler/icons-react'
import { VehicleTodo as Todo } from '../../types/vehicle'

/** En MàD alors qu'un point empêche la MàD : fond rouge de la ligne, comme au tableau de bord (story 5.2). */
export const isBlockedAway = (vehicle: { status?: string | null; todo?: Todo | null }) =>
  vehicle.status === 'rented' && vehicle.todo?.kind === 'stop'

const STYLE = {
  stop: { color: 'red.8', Icon: IconLock },
  soon: { color: 'orange.8', Icon: IconAlertTriangle },
  open: { color: 'blue.8', Icon: IconClipboardList },
}

/** « À faire » de la liste des véhicules (story 5.3), repris du tableau de bord. `compact` : la marque du téléphone,
 * une seule ligne sous le statut. `rented` : véhicule en MàD, « En MàD malgré un blocage » comme au tableau de bord. */
const VehicleTodo = ({ todo, compact, rented }: { todo?: Todo | null; compact?: boolean; rented?: boolean }) => {
  if (!todo) return compact ? null : <Text size="sm" c="dimmed"><span aria-hidden>—</span><VisuallyHidden>Rien à faire</VisuallyHidden></Text>
  const { color, Icon } = STYLE[todo.kind]
  const title = todo.kind !== 'stop' ? todo.label : rented ? 'En MàD malgré un blocage' : 'Empêche la MàD'
  return (
    <Stack gap={0}>
      <Group gap={4} wrap="nowrap" c={color} align={compact ? 'flex-start' : 'center'}>
        <Icon size={compact ? 14 : 16} aria-hidden style={{ flexShrink: 0 }} />
        {compact
          // Téléphone : un libellé long (« Filtre à huile : dépassée de… ») tient sur deux lignes au plus
          ? <Text size="xs" fw={600} c={color} lineClamp={2}>{title}</Text>
          // PC : largeurs fixes du tableau, un libellé long passe sur deux lignes au plus
          : <Text size="sm" fw={600} c={color} lineClamp={2} title={title}>{title}</Text>}
      </Group>
      {todo.kind === 'stop' && !compact && <Text size="xs" c="dimmed">{todo.label}</Text>}
    </Stack>
  )
}

export default VehicleTodo
