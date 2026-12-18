import { ActionIcon, Checkbox, Menu, Tooltip } from '@mantine/core'
import { IconColumns } from '@tabler/icons-react'
import { PLATE_COLUMNS, VehicleColumn, VehicleColumnKey } from '../../vehicleColumns'

type Props = {
  available: VehicleColumn[]
  visible: VehicleColumnKey[]
  onToggle: (key: VehicleColumnKey) => void
  onReset: () => void
  isDefault: boolean
}

/** Choix des colonnes de la page Véhicules (story 5.3), au clavier comme à la souris. */
const VehicleColumnsMenu = ({ available, visible, onToggle, onReset, isDefault }: Props) => {
  const visiblePlates = visible.filter((key) => PLATE_COLUMNS.includes(key))
  return (
    <Menu closeOnItemClick={false} position="bottom-end" shadow="md" withinPortal>
      <Menu.Target>
        <Tooltip label="Colonnes" position="bottom" openDelay={200}>
          <ActionIcon variant="subtle" size={35} radius="lg" aria-label="Choisir les colonnes">
            <IconColumns size={24} />
          </ActionIcon>
        </Tooltip>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>Colonnes affichées</Menu.Label>
        {available.map(({ key, label }) => {
          const checked = visible.includes(key)
          // La dernière colonne de plaque ne se masque pas
          const locked = checked && visiblePlates.length === 1 && visiblePlates[0] === key
          return (
            <Menu.Item
              key={key}
              // Mantine impose role="menuitem" : l'état est dit dans le nom
              aria-label={`${label}, ${checked ? 'affichée' : 'masquée'}`}
              disabled={locked}
              onClick={() => onToggle(key)}
              leftSection={<Checkbox checked={checked} readOnly tabIndex={-1} size="xs" aria-hidden />}
            >
              {label}
            </Menu.Item>
          )
        })}
        <Menu.Divider />
        <Menu.Item onClick={onReset} disabled={isDefault}>Colonnes par défaut</Menu.Item>
      </Menu.Dropdown>
    </Menu>
  )
}

export default VehicleColumnsMenu
