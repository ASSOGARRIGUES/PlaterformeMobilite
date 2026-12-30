import { CSSProperties, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useDelete, useGetIdentity, useGo, useList } from '@refinedev/core'
import { Box, Button, Group, ScrollArea, Stack, Text } from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { IconArrowDown, IconCamera, IconCameraOff, IconKeyboard, IconPlayerPause, IconPlayerPlay, IconTrash } from '@tabler/icons-react'
import { PAGE_HEIGHT } from '../../layout/PageBar'
import VehicleAvatar from '../../Vehicle/VehicleAvatar'
import { normalizePlate } from '../../Vehicle/plate'
import { Aim, ON_IMAGE, Viewfinder } from '../../Vehicle/plateScan/Aim'
import { BottomCard, keepFocus, NoVehicle, SamePlateCard, ScanAgainButton, SearchFailed, VehicleLines, VehicleRow } from '../../Vehicle/plateScan/PlateResults'
import { useRearCamera } from '../../../hooks/garage/useRearCamera'
import { usePlateScan } from '../../../hooks/vehicle/usePlateScan'
import { errorStatus } from '../../../hooks/garage/interventionStepperUtils'
import { NetworkFailure, networkFailure } from '../../../utils/networkError'
import { forgetOfflineSheet, withSheetLock } from '../../../hooks/garage/offlineInspection'
import { usePlateSearch } from '../../../hooks/vehicle/usePlateSearch'
import { humanizeFirstName } from '../../../constants'
import { Vehicle } from '../../../types/vehicle'
import { WhoAmI } from '../../../types/auth'
import { InspectionSheet, InterventionSheet } from '../../../types/garage'
import { PlateInput } from './PlateInput'
import { DeleteSheetConfirm } from './DeleteSheetConfirm'
import { alreadyStartedLabel, SHEET_KINDS, SheetKind } from './sheetKinds'

type Start = (target: { vehicleId: number; imat?: string }) => Promise<void>
type Props = { kind: SheetKind; start: Start; isCreating: boolean }

// Gros bouton de la carte (60 px) : « Commencer l'intervention » doit tenir sur 360 px de large
const BIG_BUTTON: CSSProperties = { paddingInline: 12 }
// Plus court que l'ouverture du clavier : la plaque est déjà en haut quand Chrome cherche à la garder visible
const SLIDE_MS = 180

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

/** Carte du véhicule trouvé (R6, C1) ; fiche du même type déjà ouverte : « Reprendre » (R8, R9). */
function FoundCard({ kind, vehicle, start, isCreating }: { kind: SheetKind; vehicle: Vehicle } & Omit<Props, 'kind'>) {
  const { resource, route, Icon, mantineColor, start: startLabel, the, validatedMeanwhile } = SHEET_KINDS[kind]
  const go = useGo()
  const { data: identity } = useGetIdentity<WhoAmI>()
  const { mutateAsync: remove } = useDelete()
  const [confirming, setConfirming] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [deleteFailure, setDeleteFailure] = useState<NetworkFailure | null>(null)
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

  const deleteAndStart = async () => {
    if (!open) return
    setIsDeleting(true)
    setDeleteError(null)
    setDeleteFailure(null)
    try {
      const removing = () => remove({ resource, id: open.id, successNotification: false, errorNotification: false })
      // Contrôle : on attend l'envoi en cours de ses saisies gardées sur le téléphone (story 6.1)
      await (kind === 'inspection' ? withSheetLock(removing) : removing())
    } catch (caught) {
      const status = errorStatus(caught)
      // 404 : déjà supprimée ailleurs, on peut commencer la nouvelle
      if (status !== 404) {
        // 400 : la liste relue n'a plus cette fiche, la fenêtre disparaît ; le motif reste dans une notification
        if (status === 400) {
          setConfirming(false)
          notifications.show({ color: 'orange', message: validatedMeanwhile })
        } else if (networkFailure(caught)) setDeleteFailure(networkFailure(caught) ?? null)
        else setDeleteError(`Impossible de supprimer ${the}. Réessayez.`)
        setIsDeleting(false)
        return
      }
    }
    if (kind === 'inspection') await forgetOfflineSheet(open.id)
    setConfirming(false)
    await start({ vehicleId: vehicle.id, imat: vehicle.imat })
    setIsDeleting(false)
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
                Supprimer et créer un nouveau
              </Button>
            )}
            <DeleteSheetConfirm
              opened={confirming}
              kind={kind}
              imat={vehicle.imat}
              content={'damages' in open ? { damages: open.damages, operations: open.tasks } : { tasks: open.tasks }}
              author={author}
              isDeleting={isDeleting || isCreating}
              error={deleteError}
              failure={deleteFailure}
              onCancel={() => { setConfirming(false); setDeleteError(null); setDeleteFailure(null) }}
              onConfirm={() => void deleteAndStart()}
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

/**
 * Démarrer une fiche par la plaque (story 9.1, R4 à R9) : l'image de la caméra arrière, qui lit la plaque visée (story 9.3),
 * et la plaque en bas ; la toucher ouvre la vue clavier et la liste des véhicules ; plaque lue ou complète d'un seul
 * véhicule, ou ligne touchée : la carte.
 */
export function StartByPlate({ kind, start, isCreating }: Props) {
  const { color } = SHEET_KINDS[kind]
  const inputRef = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState('')
  const [focused, setFocused] = useState(false)
  // Véhicule choisi en touchant une ligne : même suite qu'une plaque complète (la carte), décidé par Simon le 22/12
  const [picked, setPicked] = useState<Vehicle | null>(null)
  const { typed, vehicles, exact, total, pending, failed, retry, isRetrying, ...search } = usePlateSearch(value)
  const { videoRef, state: camera } = useRearCamera(!focused)
  const found = focused ? null : picked ?? (exact.length === 1 ? exact[0] : null)
  const samePlate = !focused && !picked && exact.length > 1

  const scan = usePlateScan({
    videoRef,
    active: camera === 'live' && !focused && !found && !samePlate && !search.none && !failed && !pending,
    onConfirmed: (plate) => type(plate),
  })
  // Plaque lue en entier : un véhicule dont la plaque la contient seulement n'est pas le bon
  const none = search.none || (scan.status === 'read' && vehicles.length > 0 && exact.length === 0)
  const canScan = camera === 'live' && scan.status !== 'unavailable'

  // Plaque complète d'un seul véhicule : le clavier se ferme et la carte apparaît, une fois par plaque tapée (AC 12)
  const closedFor = useRef('')
  useEffect(() => {
    if (exact.length === 1 && closedFor.current !== typed) {
      closedFor.current = typed
      inputRef.current?.blur()
    }
  }, [exact.length, typed])

  // Lecture peu sûre mise dans le champ, pas encore retouchée
  const prefilled = useRef(false)
  const type = (text: string) => {
    prefilled.current = false
    setPicked(null)
    setValue(text)
  }

  const pick = (vehicle: Vehicle) => {
    prefilled.current = false
    setPicked(vehicle)
    setValue(vehicle.imat)
    closedFor.current = normalizePlate(vehicle.imat)
    inputRef.current?.blur()
  }

  const scanAgain = () => {
    type('')
    closedFor.current = ''
    inputRef.current?.blur()
    scan.restart()
  }

  // Passage appareil photo ↔ clavier : la bande et la plaque glissent de leur ancienne place à la nouvelle
  const bandRef = useRef<HTMLDivElement>(null)
  const plateRef = useRef<HTMLDivElement>(null)
  const before = useRef<{ height: number; plate: DOMRect } | null>(null)
  const switchView = (typing: boolean) => {
    if (bandRef.current && inputRef.current) {
      before.current = { height: bandRef.current.offsetHeight, plate: inputRef.current.getBoundingClientRect() }
    }
    setFocused(typing)
  }
  useLayoutEffect(() => {
    const [band, plate, from] = [bandRef.current, plateRef.current, before.current]
    before.current = null
    if (!from || !band?.animate || !plate || !inputRef.current || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const timing = { duration: SLIDE_MS, easing: 'ease-out' }
    const heights = [`${from.height}px`, `${band.offsetHeight}px`]
    band.animate({ minHeight: heights, maxHeight: heights }, timing)
    // Mesurée une fois la bande remise à sa hauteur de départ : la plaque est placée par rapport à elle
    const now = inputRef.current.getBoundingClientRect()
    plate.animate({ translate: [`${from.plate.left - now.left}px ${from.plate.top - now.top}px`, '0px 0px'] }, timing)
  }, [focused])

  const onFocus = () => {
    // La fiche est en train d'être créée : trop tard pour changer de véhicule
    if (isCreating) return inputRef.current?.blur()
    // Lecture pas assez sûre pour chercher toute seule : elle aide à taper. Le clavier reste ouvert même si elle
    // correspond à un véhicule
    const rejected = value === '' ? scan.rejectedPlate() : null
    if (rejected) {
      type(rejected)
      prefilled.current = true
      closedFor.current = normalizePlate(rejected)
    }
    scan.restart()
    switchView(true)
  }

  const onBlur = () => {
    // Refermé sans y toucher : une lecture peu sûre n'ouvre pas la carte toute seule, la visée reprend
    if (prefilled.current) {
      type('')
      closedFor.current = ''
    }
    switchView(false)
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
    // Retour Android : le clavier se ferme sans retirer le focus. Partie visible nettement agrandie : fin de la saisie
    let smallest = viewport.height
    const fit = () => {
      smallest = Math.min(smallest, viewport.height)
      if (viewport.height - smallest > 120) return inputRef.current?.blur()
      const top = rootRef.current?.getBoundingClientRect().top ?? 0
      setVisibleHeight(Math.max(viewport.height + viewport.offsetTop - top - 4, 220))
    }
    fit()
    viewport.addEventListener('resize', fit)
    return () => viewport.removeEventListener('resize', fit)
  }, [focused])

  const light = camera === 'unavailable'
  const unreadable = !light && scan.status === 'unavailable'
  const raised = !!found || samePlate || (!focused && (none || failed))
  const noVehicle = (
    <NoVehicle>
      {canScan && (
        <Button color="cyan.9" size="md" mih={56} fullWidth leftSection={<IconCamera size={24} />} onMouseDown={keepFocus} onClick={scanAgain}>
          Scanner à nouveau
        </Button>
      )}
    </NoVehicle>
  )
  // Le champ reste le même élément dans toutes les vues (sinon il perdrait le focus, et le clavier se fermerait) :
  // seule la place de son conteneur change
  const platePlace: CSSProperties = focused
    ? { top: '50%', transform: 'translateY(-50%)', left: 56 }
    : raised ? { top: '30%', transform: 'translateY(-50%)' } : { bottom: 18 }

  return (
    <Stack ref={rootRef} gap={0} h={PAGE_HEIGHT} mah={focused ? visibleHeight ?? undefined : undefined} onBlur={(event) => { if (event.target === inputRef.current) onBlur() }}>
      <Box
        ref={bandRef}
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
        {canScan && !isCreating && !focused && (found || samePlate || none) && <ScanAgainButton onClick={scanAgain} />}
        {!focused && !raised && !unreadable && <Viewfinder status={light || scan.status === 'unavailable' ? undefined : scan.status} />}
        <Stack ref={plateRef} gap={10} align="center" style={{ position: 'absolute', left: 12, right: 12, zIndex: 2, ...platePlace }}>
          {!focused && !raised && (
            <Group gap={8} wrap="nowrap" role={unreadable ? 'status' : undefined} bg={light ? 'white' : ON_IMAGE} c={light ? 'dimmed' : 'white'} px={14} py={7} style={{ borderRadius: 20 }}>
              {unreadable ? <IconKeyboard size={20} aria-hidden /> : <IconArrowDown size={20} aria-hidden />}
              <Text size="sm" fw={600} inherit>{unreadable ? 'Lecture indisponible : tapez la plaque' : 'Ou tapez la plaque'}</Text>
            </Group>
          )}
          <Aim color={light ? 'var(--mantine-color-gray-4)' : 'white'} corners={raised}>
            <PlateInput
              ref={inputRef}
              value={value}
              onChange={type}
              onFocus={onFocus}
              readOnly={isCreating}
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
        {samePlate && <SamePlateCard vehicles={exact} color={color} onPick={pick} />}
        {!focused && none && <BottomCard label="Aucun véhicule">{noVehicle}</BottomCard>}
        {!focused && failed && !found && <BottomCard label="Recherche impossible"><SearchFailed read={scan.status === 'read'} onRetry={retry} isRetrying={isRetrying} /></BottomCard>}
      </Box>
      {focused && (
        <ScrollArea style={{ flex: 1 }} bg="white">
          {failed ? (
            <Box p="md"><SearchFailed onRetry={retry} isRetrying={isRetrying} /></Box>
          ) : none ? (
            <Box p="md">{noVehicle}</Box>
          ) : (
            <>
              {vehicles.length > 1 && <Text size="sm" c="dimmed" fw={600} px="sm" pt={8} pb={4}>{total} véhicules</Text>}
              {vehicles.map((vehicle) => <VehicleRow key={vehicle.id} vehicle={vehicle} search={value} color={color} onClick={() => pick(vehicle)} />)}
            </>
          )}
        </ScrollArea>
      )}
    </Stack>
  )
}
