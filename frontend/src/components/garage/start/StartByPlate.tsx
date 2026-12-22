import { CSSProperties, MouseEvent, ReactNode, useEffect, useRef, useState } from 'react'
import { useDelete, useGetIdentity, useGo, useList } from '@refinedev/core'
import { Badge, Box, Button, Group, Paper, ScrollArea, Stack, Text, UnstyledButton } from '@mantine/core'
import { useDebouncedValue } from '@mantine/hooks'
import {
  IconAlertCircle, IconArrowDown, IconBuilding, IconCameraOff, IconCarOff, IconCircleArrowRight, IconEraser, IconPlayerPause, IconPlayerPlay,
  IconRefresh, IconTrash,
} from '@tabler/icons-react'
import { PAGE_HEIGHT } from '../../layout/PageBar'
import VehicleAvatar from '../../Vehicle/VehicleAvatar'
import PlateText from '../../Vehicle/PlateText'
import { isExactPlate, normalizePlate } from '../../Vehicle/plate'
import { useRearCamera } from '../../../hooks/garage/useRearCamera'
import { humanizeFirstName } from '../../../constants'
import { Vehicle } from '../../../types/vehicle'
import { WhoAmI } from '../../../types/auth'
import { InspectionSheet, InterventionSheet } from '../../../types/garage'
import { PlateInput } from './PlateInput'
import { AbandonSheetConfirm } from './AbandonSheetConfirm'
import { alreadyStartedLabel, SHEET_KINDS, SheetKind } from './sheetKinds'

type Start = (target: { vehicleId: number; imat?: string }) => Promise<void>
type Props = { kind: SheetKind; start: Start; isCreating: boolean }

const MIN_CHARS = 2
// Fond sombre opaque derrière le texte posé sur l'image (contraste 4,5:1 quelle que soit l'image)
const ON_IMAGE = 'rgba(10, 14, 20, .78)'
// Gros bouton de la carte (60 px) : « Commencer l'intervention » doit tenir sur 360 px de large
const BIG_BUTTON: CSSProperties = { paddingInline: 12 }

/** Pastille du type, en haut à gauche de l'image (R4) ; en vue clavier, le pictogramme seul, à gauche de la plaque. */
const KindChip = ({ kind, compact }: { kind: SheetKind; compact?: boolean }) => {
  const { Icon, label, color } = SHEET_KINDS[kind]
  return (
    <Group
      gap={6}
      bg={color}
      c="white"
      p={6}
      pr={compact ? 6 : 12}
      role={compact ? 'img' : undefined}
      aria-label={compact ? label : undefined}
      style={{ position: 'absolute', top: compact ? '50%' : 12, left: 12, zIndex: 3, borderRadius: 20, transform: compact ? 'translateY(-50%)' : undefined }}
    >
      <Box w={28} h={28} bg="rgba(255, 255, 255, .22)" style={{ borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Icon size={18} aria-hidden />
      </Box>
      {!compact && <Text fw={700} size="sm" c="white">{label}</Text>}
    </Group>
  )
}

/** Viseur : quatre coins, vide en 9.1 (la lecture de plaque viendra en 9.3). Toujours rendu autour du champ, coins
 * affichés ou non, pour que le champ reste le même élément. */
const Aim = ({ light, children, empty, corners = true }: { light: boolean; children?: ReactNode; empty?: boolean; corners?: boolean }) => {
  const corner = (top: boolean, left: boolean): CSSProperties => ({
    position: 'absolute',
    width: 26,
    height: 26,
    [top ? 'top' : 'bottom']: 0,
    [left ? 'left' : 'right']: 0,
    borderColor: light ? 'var(--mantine-color-gray-4)' : 'white',
    borderStyle: 'solid',
    borderWidth: 0,
    [`border${top ? 'Top' : 'Bottom'}Width`]: 4,
    [`border${left ? 'Left' : 'Right'}Width`]: 4,
    [`border${top ? 'Top' : 'Bottom'}${left ? 'Left' : 'Right'}Radius`]: 8,
  })
  return (
    <Box p={corners ? 18 : 0} w={empty ? 280 : undefined} h={empty ? 110 : undefined} style={{ position: 'relative' }}>
      {corners && (
        <>
          <span style={corner(true, true)} aria-hidden />
          <span style={corner(true, false)} aria-hidden />
          <span style={corner(false, true)} aria-hidden />
          <span style={corner(false, false)} aria-hidden />
        </>
      )}
      {children}
    </Box>
  )
}

/** « Marque modèle · couleur » et l'Action : c'est l'Action qui départage deux plaques identiques. */
const VehicleLines = ({ vehicle }: { vehicle: Vehicle }) => (
  <>
    <Text size="sm" c="dimmed" truncate>{vehicle.brand} {vehicle.modele}{vehicle.color ? ` · ${vehicle.color}` : ''}</Text>
    {vehicle.action && (
      <Badge variant="light" color="gray" c="dark" tt="none" mt={3} leftSection={<IconBuilding size={12} aria-hidden />}>
        {vehicle.action.name}
      </Badge>
    )}
  </>
)

/** Bas d'écran posé sur l'image : carte du véhicule trouvé, ou « Aucun véhicule ». */
const BottomCard = ({ children, label }: { children: ReactNode; label: string }) => (
  <Paper shadow="md" radius="lg" p="md" role="region" aria-label={label} style={{ position: 'absolute', left: 8, right: 8, bottom: 8, zIndex: 4 }}>
    {children}
  </Paper>
)

/** Carte du véhicule trouvé (R6, C1) ; fiche du même type déjà ouverte : « Reprendre » (R8, R9). */
function FoundCard({ kind, vehicle, start, isCreating }: { kind: SheetKind; vehicle: Vehicle } & Omit<Props, 'kind'>) {
  const { resource, route, Icon, mantineColor, start: startLabel } = SHEET_KINDS[kind]
  const go = useGo()
  const { data: identity } = useGetIdentity<WhoAmI>()
  const { mutateAsync: remove } = useDelete()
  const [confirming, setConfirming] = useState(false)
  const [isAbandoning, setIsAbandoning] = useState(false)
  const [abandonError, setAbandonError] = useState<string | null>(null)
  // La liste des contrôles masque déjà les fiches expirées
  const { data, isLoading } = useList<InspectionSheet | InterventionSheet>({
    resource,
    filters: [
      { field: 'vehicle', operator: 'eq', value: vehicle.id },
      { field: 'status', operator: 'eq', value: 'open' },
    ],
    pagination: { pageSize: 1 },
  })
  const open = data?.data?.[0]
  // Identité pas encore chargée : on ne sait pas si la fiche est d'un collègue, rien n'est nommé
  const author = open && identity && open.created_by?.id !== identity.id ? humanizeFirstName(open.created_by?.first_name) : undefined

  const abandon = async () => {
    if (!open) return
    setIsAbandoning(true)
    setAbandonError(null)
    try {
      await remove({ resource, id: open.id, successNotification: false, errorNotification: false })
      setConfirming(false)
      await start({ vehicleId: vehicle.id, imat: vehicle.imat })
    } catch {
      setAbandonError("Impossible d'abandonner la fiche. Réessayez.")
    } finally {
      setIsAbandoning(false)
    }
  }

  return (
    <BottomCard label="Véhicule trouvé">
      <Stack gap="sm">
        <Group gap="sm" wrap="nowrap">
          <VehicleAvatar vehicle={vehicle} size={60} radius="md" />
          <Box style={{ minWidth: 0 }}>
            <Text fw={800} fz={21} ff="monospace" className="sentry-mask">{vehicle.imat}</Text>
            <VehicleLines vehicle={vehicle} />
          </Box>
        </Group>
        {open ? (
          <>
            <Group gap={8} wrap="nowrap" bg="cyan.0" c="cyan.9" p={8} style={{ borderRadius: 10 }}>
              <IconPlayerPause size={20} aria-hidden style={{ flexShrink: 0 }} />
              <Text size="sm" fw={600}>{alreadyStartedLabel(kind, open, identity?.id)}</Text>
            </Group>
            <Button size="lg" h={60} fullWidth color={mantineColor} style={BIG_BUTTON} leftSection={<IconPlayerPlay size={24} />} onClick={() => go({ to: `${route}/${open.id}` })}>
              Reprendre
            </Button>
            {kind === 'inspection' && (
              <Button variant="default" c="red.8" mih={52} fullWidth leftSection={<IconTrash size={20} />} onClick={() => setConfirming(true)}>
                Abandonner et créer une nouvelle
              </Button>
            )}
            <AbandonSheetConfirm
              opened={confirming}
              imat={vehicle.imat}
              author={author}
              isAbandoning={isAbandoning || isCreating}
              error={abandonError}
              onCancel={() => { setConfirming(false); setAbandonError(null) }}
              onConfirm={() => void abandon()}
            />
          </>
        ) : (
          <Button
            size="lg"
            h={60}
            fullWidth
            color={mantineColor}
            style={BIG_BUTTON}
            leftSection={<Icon size={24} />}
            loading={isLoading || isCreating}
            onClick={() => void start({ vehicleId: vehicle.id, imat: vehicle.imat })}
          >
            {startLabel}
          </Button>
        )}
      </Stack>
    </BottomCard>
  )
}

/** « Aucun véhicule » (C5) ; en vue clavier, le même message remplace la liste. */
const NoVehicle = ({ onClear }: { onClear: () => void }) => (
  <Stack gap={10} align="center" ta="center" role="status">
    <Box w={60} h={60} bg="red.0" c="red.8" style={{ borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <IconCarOff size={34} aria-hidden />
    </Box>
    <Text fw={700} fz={17}>Aucun véhicule</Text>
    <Text size="sm" c="dimmed">Vérifiez la plaque. Un véhicule archivé n'apparaît pas.</Text>
    <Button variant="default" mih={52} fullWidth leftSection={<IconEraser size={20} />} onMouseDown={(event) => event.preventDefault()} onClick={onClear}>
      Effacer et retaper
    </Button>
  </Stack>
)

/** La recherche a échoué (réseau, serveur) : ce n'est pas « Aucun véhicule ». */
const SearchFailed = ({ onRetry }: { onRetry: () => void }) => (
  <Stack gap={10} align="center" ta="center" role="alert">
    <IconAlertCircle size={34} color="var(--mantine-color-red-8)" aria-hidden />
    <Text fw={700} fz={17}>Recherche impossible</Text>
    <Text size="sm" c="dimmed">Vérifiez la connexion.</Text>
    <Button variant="default" mih={52} fullWidth leftSection={<IconRefresh size={20} />} onMouseDown={(event) => event.preventDefault()} onClick={onRetry}>
      Réessayer
    </Button>
  </Stack>
)

/**
 * Démarrer une fiche par la plaque (story 9.1, R4 à R9) : l'image de la caméra arrière (elle ne lit rien en 9.1), la plaque
 * en bas ; la toucher ouvre la vue clavier et la liste des véhicules ; plaque complète d'un seul véhicule, ou ligne
 * touchée : la carte.
 */
export function StartByPlate({ kind, start, isCreating }: Props) {
  const { color } = SHEET_KINDS[kind]
  const inputRef = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState('')
  const [focused, setFocused] = useState(false)
  // Véhicule choisi en touchant une ligne : même suite qu'une plaque complète (la carte), décidé par Simon le 22/12
  const [picked, setPicked] = useState<Vehicle | null>(null)
  const [debounced] = useDebouncedValue(value, 200)
  const typed = normalizePlate(value)
  const searched = normalizePlate(debounced)
  const { videoRef, state: camera } = useRearCamera(!focused)

  const { data, isFetched, isError, refetch } = useList<Vehicle>({
    resource: 'vehicle',
    filters: [
      { field: 'plate', operator: 'eq', value: searched },
      { field: 'archived', operator: 'eq', value: 0 },
    ],
    pagination: { pageSize: 20 },
    sorters: [{ field: 'imat', order: 'asc' }],
    queryOptions: { enabled: searched.length >= MIN_CHARS },
    errorNotification: false,
  })
  // Résultats de la saisie actuelle seulement (pas ceux de la frappe précédente). Un rechargement en arrière-plan (retour
  // dans l'application) garde les résultats affichés : la carte et sa confirmation ne disparaissent pas
  const fresh = typed.length >= MIN_CHARS && searched === typed && isFetched
  const failed = fresh && isError && !data
  const vehicles = fresh ? data?.data ?? [] : []
  const total = data?.total ?? vehicles.length
  const exact = vehicles.filter((vehicle) => isExactPlate(value, vehicle.imat))
  const found = focused ? null : picked ?? (exact.length === 1 ? exact[0] : null)
  const none = fresh && !failed && vehicles.length === 0

  // Plaque complète d'un seul véhicule : le clavier se ferme et la carte apparaît, une fois par plaque tapée (AC 12)
  const closedFor = useRef('')
  useEffect(() => {
    if (exact.length === 1 && closedFor.current !== typed) {
      closedFor.current = typed
      inputRef.current?.blur()
    }
  }, [exact.length, typed])

  const type = (text: string) => {
    setPicked(null)
    setValue(text)
  }

  const pick = (vehicle: Vehicle) => {
    setPicked(vehicle)
    setValue(vehicle.imat)
    closedFor.current = normalizePlate(vehicle.imat)
    inputRef.current?.blur()
  }

  const clear = () => {
    type('')
    inputRef.current?.focus()
  }

  // Chrome Android ne réduit pas la page quand le clavier s'ouvre : la vue clavier suit la partie visible (visualViewport)
  const rootRef = useRef<HTMLDivElement>(null)
  const [visibleHeight, setVisibleHeight] = useState<number | null>(null)
  useEffect(() => {
    const viewport = window.visualViewport
    if (!focused || !viewport) {
      setVisibleHeight(null)
      return
    }
    const fit = () => {
      const top = rootRef.current?.getBoundingClientRect().top ?? 0
      setVisibleHeight(Math.max(viewport.height + viewport.offsetTop - top - 4, 220))
    }
    fit()
    viewport.addEventListener('resize', fit)
    return () => viewport.removeEventListener('resize', fit)
  }, [focused])

  // L'input garde le focus quand on touche une ligne ou un bouton : sinon la vue changerait sous le doigt
  const keepFocus = (event: MouseEvent) => event.preventDefault()
  const light = camera === 'unavailable'
  const raised = !!found || (!focused && (none || failed))
  // Le champ reste le même élément dans toutes les vues (sinon il perdrait le focus, et le clavier se fermerait) :
  // seule la place de son conteneur change
  const platePlace: CSSProperties = focused
    ? { top: '50%', transform: 'translateY(-50%)', left: 56 }
    : raised ? { top: '30%', transform: 'translateY(-50%)' } : { bottom: 18 }

  return (
    <Stack ref={rootRef} gap={0} h={PAGE_HEIGHT} mah={visibleHeight ?? undefined} onBlur={(event) => { if (event.target === inputRef.current) setFocused(false) }}>
      <Box
        h={focused ? 80 : undefined}
        bg={light ? 'gray.0' : 'dark.8'}
        style={{ flex: focused ? 'none' : 1, position: 'relative', overflow: 'hidden', borderRadius: 12 }}
      >
        {/* Toujours montée (cachée sans caméra) : une autorisation donnée plus tard trouve où afficher l'image */}
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          aria-hidden
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', display: light ? 'none' : undefined }}
        />
        <KindChip kind={kind} compact={focused} />
        {!focused && !raised && (
          <Box style={{ position: 'absolute', left: 0, right: 0, top: '42%', transform: 'translateY(-50%)', zIndex: 2, display: 'flex', justifyContent: 'center' }}>
            <Aim light={light} empty />
          </Box>
        )}
        <Stack gap={10} align="center" style={{ position: 'absolute', left: 12, right: 12, zIndex: 2, ...platePlace }}>
          {!focused && !raised && (
            <Group gap={8} bg={light ? 'white' : ON_IMAGE} c={light ? 'dimmed' : 'white'} px={14} py={7} style={{ borderRadius: 20 }}>
              <IconArrowDown size={20} aria-hidden />
              <Text size="sm" fw={600} inherit>Ou tapez la plaque</Text>
            </Group>
          )}
          <Aim light={light} corners={raised}>
            <PlateInput
              ref={inputRef}
              value={value}
              onChange={type}
              onFocus={() => setFocused(true)}
              state={none ? 'none' : focused ? 'focus' : 'idle'}
              small={focused}
            />
          </Aim>
          {light && !focused && !raised && (
            <Group gap={6} c="dimmed">
              <IconCameraOff size={18} aria-hidden />
              <Text size="sm" inherit>Appareil photo indisponible</Text>
            </Group>
          )}
        </Stack>
        {found && <FoundCard kind={kind} vehicle={found} start={start} isCreating={isCreating} />}
        {!focused && none && <BottomCard label="Aucun véhicule"><NoVehicle onClear={clear} /></BottomCard>}
        {!focused && failed && <BottomCard label="Recherche impossible"><SearchFailed onRetry={() => void refetch()} /></BottomCard>}
      </Box>
      {focused && (
        <ScrollArea style={{ flex: 1 }} bg="white">
          {failed ? (
            <Box p="md"><SearchFailed onRetry={() => void refetch()} /></Box>
          ) : none ? (
            <Box p="md"><NoVehicle onClear={clear} /></Box>
          ) : (
            <>
              {vehicles.length > 1 && <Text size="sm" c="dimmed" fw={600} px="sm" pt={8} pb={4}>{total} véhicules</Text>}
              {vehicles.map((vehicle) => (
                <UnstyledButton
                  key={vehicle.id}
                  w="100%"
                  mih={72}
                  px="sm"
                  py={8}
                  onMouseDown={keepFocus}
                  onClick={() => pick(vehicle)}
                  style={{ display: 'flex', alignItems: 'center', gap: 12, borderBottom: '1px solid var(--mantine-color-gray-3)' }}
                >
                  <VehicleAvatar vehicle={vehicle} size={48} radius="md" />
                  <Box style={{ flex: 1, minWidth: 0 }}>
                    <PlateText imat={vehicle.imat} search={value} fw={800} fz={18} ff="monospace" display="block" />
                    <VehicleLines vehicle={vehicle} />
                  </Box>
                  <IconCircleArrowRight size={30} color={color} aria-hidden style={{ flexShrink: 0 }} />
                </UnstyledButton>
              ))}
            </>
          )}
        </ScrollArea>
      )}
    </Stack>
  )
}
