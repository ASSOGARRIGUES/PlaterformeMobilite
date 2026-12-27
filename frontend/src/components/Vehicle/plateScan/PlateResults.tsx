import { MouseEvent, ReactNode } from 'react'
import { Badge, Box, Button, Paper, Stack, Text, UnstyledButton } from '@mantine/core'
import { IconBuilding, IconCamera, IconCarOff, IconCircleArrowRight, IconRefresh, IconWifiOff } from '@tabler/icons-react'
import VehicleAvatar from '../VehicleAvatar'
import PlateText from '../PlateText'
import { Vehicle } from '../../../types/vehicle'

/** Résultats d'une plaque tapée ou scannée : partagés par le + (story 9.1) et le scanner de la page Véhicules (story 9.3). */

// L'input garde le focus quand on touche une ligne ou un bouton : sinon la vue changerait sous le doigt
export const keepFocus = (event: MouseEvent) => event.preventDefault()

/** « Marque modèle · couleur » et l'Action : c'est l'Action qui départage deux plaques identiques. */
export const VehicleLines = ({ vehicle }: { vehicle: Vehicle }) => (
  <>
    <Text size="sm" c="dimmed" truncate>{vehicle.brand} {vehicle.modele}{vehicle.color ? ` · ${vehicle.color}` : ''}</Text>
    {vehicle.action && (
      <Badge variant="light" color="gray" c="dark" tt="none" mt={3} leftSection={<IconBuilding size={12} aria-hidden />}>
        {vehicle.action.name}
      </Badge>
    )}
  </>
)

export const VehicleRow = ({ vehicle, search, color, onClick }: { vehicle: Vehicle; search: string; color: string; onClick: () => void }) => (
  <UnstyledButton
    w="100%"
    mih={72}
    px="sm"
    py={8}
    onMouseDown={keepFocus}
    onClick={onClick}
    style={{ display: 'flex', alignItems: 'center', gap: 12, borderBottom: '1px solid var(--mantine-color-gray-3)' }}
  >
    <VehicleAvatar vehicle={vehicle} size={48} radius="md" />
    <Box style={{ flex: 1, minWidth: 0 }}>
      <PlateText imat={vehicle.imat} search={search} fw={800} fz={18} ff="monospace" display="block" />
      <VehicleLines vehicle={vehicle} />
    </Box>
    <IconCircleArrowRight size={30} color={color} aria-hidden style={{ flexShrink: 0 }} />
  </UnstyledButton>
)

/** Bas d'écran posé sur l'image : carte du véhicule trouvé, ou « Aucun véhicule ». */
export const BottomCard = ({ children, label, p = 'md' }: { children: ReactNode; label: string; p?: string | number }) => (
  <Paper shadow="md" radius="lg" p={p} role="region" aria-label={label} style={{ position: 'absolute', left: 8, right: 8, bottom: 8, zIndex: 4, maxHeight: '65%', overflowY: 'auto' }}>
    {children}
  </Paper>
)

/** Deux véhicules ont la plaque entière (AB-123-CD et AB123CD) : on choisit la ligne. */
export const SamePlateCard = ({ vehicles, color, onPick }: { vehicles: Vehicle[]; color: string; onPick: (vehicle: Vehicle) => void }) => (
  <BottomCard label="Plusieurs véhicules" p="sm">
    <Text fw={700} px="sm" pb={4} role="status">{vehicles.length} véhicules ont cette plaque</Text>
    {vehicles.map((vehicle) => <VehicleRow key={vehicle.id} vehicle={vehicle} search="" color={color} onClick={() => onPick(vehicle)} />)}
  </BottomCard>
)

type NoVehicleProps = {
  title?: string
  hint?: string
  /** « Scanner à nouveau » (sauf sans caméra ou sans lecture), « Taper la plaque ». */
  children?: ReactNode
}

export const NoVehicle = ({ title = 'Aucun véhicule', hint = "Vérifiez la plaque. Un véhicule archivé n'apparaît pas.", children }: NoVehicleProps) => (
  <Stack gap={10} align="center" ta="center" role="status">
    <Box w={60} h={60} bg="red.0" c="red.8" style={{ borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <IconCarOff size={34} aria-hidden />
    </Box>
    <Text fw={700} fz={17}>{title}</Text>
    <Text size="sm" c="dimmed">{hint}</Text>
    {children}
  </Stack>
)

/** La recherche a échoué (réseau, serveur) : ce n'est pas « Aucun véhicule ». */
export const SearchFailed = ({ onRetry, isRetrying, read, children }: { onRetry: () => void; isRetrying: boolean; read?: boolean; children?: ReactNode }) => (
  <Stack gap={10} align="center" ta="center" role="alert">
    <Box w={60} h={60} bg="red.0" c="red.8" style={{ borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <IconWifiOff size={34} aria-hidden />
    </Box>
    <Text fw={700} fz={17}>Recherche impossible</Text>
    <Text size="sm" c="dimmed">{read ? "La plaque est lue, mais le véhicule n'a pas pu être cherché." : 'Vérifiez la connexion.'}</Text>
    <Button color="cyan.9" size="md" mih={56} fullWidth leftSection={<IconRefresh size={24} />} loading={isRetrying} onMouseDown={keepFocus} onClick={onRetry}>
      Réessayer
    </Button>
    {children}
  </Stack>
)

/** Toujours en haut à droite de l'image, véhicule trouvé ou non (Simon, 22/12) : ce n'est pas le bon, on recommence. */
export const ScanAgainButton = ({ onClick }: { onClick: () => void }) => (
  <Button
    variant="white"
    c="dark"
    radius="xl"
    h={44}
    px={14}
    leftSection={<IconCamera size={21} />}
    onClick={onClick}
    style={{ position: 'absolute', top: 8, right: 8, zIndex: 3 }}
  >
    Scanner à nouveau
  </Button>
)
