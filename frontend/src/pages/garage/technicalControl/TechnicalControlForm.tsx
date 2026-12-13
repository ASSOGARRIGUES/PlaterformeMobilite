import { ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useCreate, useGo, useInvalidate, useList, useOne, useUpdate } from '@refinedev/core'
import {
  ActionIcon, Alert, Anchor, Badge, Box, Button, Collapse, Center, FileButton, Group, Image, Loader, Modal, NumberInput, Paper, Radio, SegmentedControl,
  Select, SimpleGrid, Stack, Text, TextInput, ThemeIcon, Title, UnstyledButton, useMantineTheme,
} from '@mantine/core'
import { DatePickerInput } from '@mantine/dates'
import { Dropzone } from '@mantine/dropzone'
import { useHeadroom, useMediaQuery } from '@mantine/hooks'
import { showNotification } from '@mantine/notifications'
import {
  IconAlertTriangle, IconArrowLeft, IconCalculator, IconCamera, IconCertificate, IconDeviceFloppy, IconFileAlert,
  IconFileSearch, IconFileTypePdf, IconFileUpload, IconHistory, IconInfoCircle, IconLock, IconPencil, IconPlus, IconReplace,
  IconRotateClockwise2, IconTrash, IconCheck, IconEyeExclamation, IconArrowDown, IconCircleCheck, IconChevronDown, IconChevronUp,
} from '@tabler/icons-react'
import Compressor from 'compressorjs'
import dayjs from 'dayjs'
import * as Sentry from '@sentry/react'
import { ErrorComponent } from '../../../components/ErrorComponent'
import { ScanViewer } from '../../../components/garage/technicalControl/ScanViewer'
import { usePdfPages } from '../../../hooks/garage/usePdfPages'
import { MileageNotAppliedAlert } from '../../../components/garage/stepper/MileageNotAppliedAlert'
import { readAsBase64 } from '../../../components/garage/taskCardUtils'
import { SEVERITY_ICON } from '../../../components/garage/technicalControl/technicalControlIcons'
import {
  SCAN_PDF_MAX_BYTES, SEVERITY_COLOR, ctDate, defaultCtExpiry, expiryTooSoon, formatBytes, platesDiffer, technicalControlRoute,
} from '../../../components/garage/technicalControl/technicalControlUtils'
import {
  defectSeverityLabelMap, humanizeNumber, technicalControlResultCodeMap, technicalControlResultColorMap, technicalControlResultLabelMap,
} from '../../../constants'
import { useGarageConfig } from '../../../hooks/garage/useGarageConfig'
import { usePvReader } from '../../../hooks/garage/usePvReader'
import { PvReadingBanner, PvReadingProgress } from '../../../components/garage/technicalControl/PvReadingBanner'
import {
  NEW_SIGNALEMENT, SignalementDefect, signalementsPayload,
} from '../../../components/garage/technicalControl/signalementUtils'
import { buildPrefill, type CtFormField, type Prefill } from '../../../components/garage/technicalControl/pvPrefill'
import type { PvReading } from '../../../components/garage/technicalControl/pvParser'
import useAccessControl from '../../../hooks/useAccessControl'
import { MileageEntry, TechnicalControl, TechnicalControlPayload, TechnicalControlSaveResponse } from '../../../types/garage'
import { Vehicle } from '../../../types/vehicle'
import { DefectSeverityEnum, TechnicalControlKindEnum, TechnicalControlResultEnum } from '../../../types/schema.d'
import { useReturnTo } from '../../../hooks/useReturnTo'

const RESOURCE = 'garage/technical-control'
const RESULT_HINT: Record<TechnicalControlResultEnum, string> = {
  [TechnicalControlResultEnum.favorable]: 'Aucune défaillance majeure ni critique',
  [TechnicalControlResultEnum.major_defects]: 'Contre-visite dans les 2 mois, le véhicule peut rouler',
  [TechnicalControlResultEnum.critical_defects]: 'Interdit de circuler dès le lendemain du contrôle',
}
const SEVERITIES = [DefectSeverityEnum.minor, DefectSeverityEnum.major, DefectSeverityEnum.critical]

type Scan = { dataUrl?: string; previewUrl: string; kind: 'pdf' | 'image'; size: number | null; name?: string }
// Story 4.2 : signalements « à prévoir » (case cochée par défaut pour une majeure ou une critique, une tâche par signalement)
type LocalDefect = SignalementDefect & { id?: number; code: string }
/**
 * Règle de la 4.2 : une défaillance nouvelle qui devient majeure ou critique est proposée en signalement ; repasser en
 * mineure retire la proposition. Un choix fait entre majeure et critique est gardé, et une défaillance déjà enregistrée
 * (id) n'est jamais cochée d'office.
 */
const withSeverity = (defect: LocalDefect, severity: DefectSeverityEnum): LocalDefect => {
  if (defect.saved.length) return { ...defect, severity }
  if (severity === DefectSeverityEnum.minor) return { ...defect, severity, signalement: false, taskIds: [], free: false, freeName: '' }
  const wasMinor = defect.severity === DefectSeverityEnum.minor
  return { ...defect, severity, signalement: wasMinor && defect.id == null ? true : defect.signalement }
}
// Champ pré-rempli par la lecture du PV et à vérifier (maquette E2) : fond orange clair
const toCheckStyles = (base: { input: Record<string, unknown> }, on: boolean) =>
  on ? { input: { ...base.input, backgroundColor: 'var(--mantine-color-orange-0)', borderColor: 'var(--mantine-color-orange-6)' } } : base
type FieldErrors = Record<string, string>

// Champs de 48 px de haut (zone de tap) en gardant le texte de la taille md
const FIELD_48 = { input: { height: 48, minHeight: 48 } }
// Texte d'aide sous le champ (comme la maquette) : deux champs côte à côte restent alignés
const DESCRIPTION_BELOW: ('label' | 'input' | 'description' | 'error')[] = ['label', 'input', 'description', 'error']
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']

/** Type du fichier, ou son extension quand le sélecteur ne le donne pas (certains Android). */
const isPdfFile = (file: File) => file.type === 'application/pdf' || (!file.type && /\.pdf$/i.test(file.name))
const isImageFile = (file: File) => IMAGE_TYPES.includes(file.type) || (!file.type && /\.(jpe?g|png|webp|heic|heif)$/i.test(file.name))
const MONO_FIELD_48 = { input: { height: 48, minHeight: 48, fontFamily: 'monospace' } }

const toIso = (date: Date | null) => (date ? dayjs(date).format('YYYY-MM-DD') : null)
const fromIso = (iso: string | null | undefined) => (iso ? dayjs(iso).toDate() : null)

function compressPhoto(file: File): Promise<File> {
  return new Promise((resolve, reject) => {
    new Compressor(file, { maxWidth: 1600, quality: 0.7, mimeType: 'image/jpeg', success: (result) => resolve(result as File), error: reject })
  })
}

/** Erreurs de validation DRF ({champ: [messages]}) → un message par champ ; le reste sous `_`. */
function apiFieldErrors(error: unknown): FieldErrors {
  const data = (error as { response?: { data?: unknown } })?.response?.data
  if (!data || typeof data !== 'object') return { _: "L'enregistrement a échoué. Vérifiez la connexion et réessayez." }
  const errors: FieldErrors = {}
  for (const [field, value] of Object.entries(data as Record<string, unknown>)) {
    const message = Array.isArray(value) ? value.map((v) => (typeof v === 'string' ? v : JSON.stringify(v))).join(' ') : String(value)
    errors[field === 'non_field_errors' || field === 'detail' ? '_' : field] = message
  }
  return errors
}

/** Formulaire d'un contrôle technique : création (`/vehicle/:id/technical-control/create`) et édition (`…/:ctId/edit`). */
const TechnicalControlForm = () => {
  const { id: vehicleId, ctId } = useParams<{ id: string; ctId?: string }>()
  const editing = !!ctId
  const { data: vehicleData, isError: vehicleError } = useOne<Vehicle>({ resource: 'vehicle', id: vehicleId })
  const { data: controlData, isError: controlError } = useOne<TechnicalControl>({ resource: RESOURCE, id: ctId, queryOptions: { enabled: editing } })
  const { isAuthorized } = useAccessControl()
  const vehicle = vehicleData?.data
  const control = controlData?.data

  if (vehicleError) return <ErrorComponent errorMessage="Le véhicule n'existe pas ou n'est pas accessible" />
  if (editing && (controlError || (control && String(control.vehicle) !== vehicleId))) {
    return <ErrorComponent errorMessage="Le contrôle technique n'existe pas ou n'est pas accessible" />
  }
  if (!editing && isAuthorized('garage.add_technicalcontrol') === false) {
    return <ErrorComponent errorMessage="Vous n'avez pas la permission d'ajouter un contrôle technique" />
  }
  if (editing && control && !control.can_edit) {
    return <ErrorComponent errorMessage="Vous n'avez pas la permission de modifier ce contrôle technique" />
  }
  if (!vehicle || (editing && !control)) return <Center h="60vh"><Loader /></Center>
  return <FormContent key={ctId ?? 'create'} vehicle={vehicle} control={control} />
}

function FormContent({ vehicle, control }: { vehicle: Vehicle; control?: TechnicalControl }) {
  const editing = !!control
  const theme = useMantineTheme()
  const isMobile = !!useMediaQuery(`(max-width: ${theme.breakpoints.sm})`, false, { getInitialValueInEffect: false })
  const go = useGo()
  const invalidate = useInvalidate()
  const { isAuthorized } = useAccessControl()
  const [searchParams] = useSearchParams()
  const { ctRules } = useGarageConfig()
  const rulesLoaded = ctRules !== undefined
  const rule = ctRules?.find((r) => r.vehicle_type === vehicle.type)

  // CT d'origine possibles : CT périodiques défavorables du véhicule, le plus récent d'abord
  const { data: controlsData } = useList<TechnicalControl>({
    resource: RESOURCE,
    filters: [{ field: 'vehicle', operator: 'eq', value: vehicle.id }],
    pagination: { current: 1, pageSize: 100 },
  })
  const origins = useMemo(() => (controlsData?.data ?? []).filter((c) =>
    c.kind === TechnicalControlKindEnum.periodic && c.result !== TechnicalControlResultEnum.favorable && c.id !== control?.id,
  ), [controlsData, control?.id])

  // Dernier relevé km : avertit si la saisie ne mettra pas à jour le kilométrage du véhicule (création seulement)
  const { data: mileageData } = useList<MileageEntry>({
    resource: `garage/mileage/${vehicle.id}`, pagination: { current: 1, pageSize: 1 }, queryOptions: { enabled: !editing },
  })
  const latestEntry = mileageData?.data?.[0]

  const counterVisitOf = Number(searchParams.get('counter_visit_of')) || null
  const [scan, setScanState] = useState<Scan | null>(control ? { previewUrl: control.scan.url, kind: control.scan.kind, size: control.scan.size } : null)
  // Aperçus `blob:` libérés au remplacement et en quittant la page
  const blobUrl = useRef<string | null>(null)
  const setScan = (next: Scan | null) => {
    if (blobUrl.current) URL.revokeObjectURL(blobUrl.current)
    blobUrl.current = next?.previewUrl.startsWith('blob:') ? next.previewUrl : null
    setScanState(next)
  }
  useEffect(() => () => { if (blobUrl.current) URL.revokeObjectURL(blobUrl.current) }, [])
  const [scanError, setScanError] = useState<string | null>(null)
  const [kind, setKind] = useState<TechnicalControlKindEnum>(control?.kind ?? (counterVisitOf ? TechnicalControlKindEnum.counter_visit : TechnicalControlKindEnum.periodic))
  const [originalId, setOriginalId] = useState<number | null>(control?.original?.id ?? counterVisitOf)
  const [date, setDate] = useState<Date | null>(fromIso(control?.date))
  const [mileage, setMileage] = useState<number | ''>(control?.mileage ?? '')
  const [result, setResult] = useState<TechnicalControlResultEnum | null>(control?.result ?? null)
  const [manualExpiry, setManualExpiry] = useState<Date | null>(control?.expiry_date_source === 'read' ? fromIso(control.expiry_date) : null)
  const [plate, setPlate] = useState(control?.plate_read ?? '')
  const [center, setCenter] = useState(control?.center ?? '')
  const [reportNumber, setReportNumber] = useState(control?.report_number ?? '')
  const nextKey = useRef(0)
  const [defects, setDefects] = useState<LocalDefect[]>(() => (control?.defects ?? []).map((d) => ({
    key: nextKey.current++, id: d.id, severity: d.severity, label: d.label, code: d.code ?? '',
    ...NEW_SIGNALEMENT,
    saved: (d.signalements ?? []).map((s) => ({
      id: s.id as number, catalogTaskId: s.catalog_task ?? null, name: s.catalog_task_name || s.name || '', dismissedAt: s.dismissed_at,
    })),
  })))
  const [errors, setErrors] = useState<FieldErrors>({})
  // Défaillances compactes (revue epic 4, maquette v2 C) : une ligne par défaillance, une seule ouverte à la fois
  const [openDefect, setOpenDefect] = useState<number | null>(null)
  const [defectLabelErrors, setDefectLabelErrors] = useState(false)

  // ── Lecture du PV (story 4.2) : à la création ; en modification, proposée par une modale quand le scan est remplacé
  // (décision de Simon du 2026-12-12). Une saisie de la personne n'est jamais écrasée (D6)
  const reader = usePvReader()
  const [rereading, setRereading] = useState(false)
  const [rereadFile, setRereadFile] = useState<File | null>(null)
  const readerOn = !editing || rereading
  const touched = useRef(new Set<CtFormField>(counterVisitOf ? ['kind', 'original'] : []))
  const [toCheck, setToCheck] = useState<Set<CtFormField>>(new Set())
  const [prefill, setPrefill] = useState<Pick<Prefill, 'filled' | 'expiryNote'> & { plate: boolean } | null>(null)
  const touch = (field: CtFormField) => {
    touched.current.add(field)
    setToCheck((prev) => { if (!prev.has(field)) return prev; const next = new Set(prev); next.delete(field); return next })
  }
  const checking = (field: CtFormField) => toCheck.has(field)
  const [confirmed, setConfirmed] = useState<Set<CtFormField>>(new Set())
  const confirmField = (field: CtFormField) => { touch(field); setConfirmed((prev) => new Set(prev).add(field)) }
  const preloadReader = reader.preload
  useEffect(() => { if (readerOn) preloadReader() }, [readerOn, preloadReader])
  const applied = useRef<PvReading | null>(null)
  // Champs remplis par la lecture : remis à vide si le scan est remplacé (sauf si la personne les a touchés depuis)
  const prefilled = useRef(new Set<CtFormField>())
  useEffect(() => {
    if (reader.status !== 'done' || !reader.reading || applied.current === reader.reading) return
    // Attendre les règles de CT et les CT d'origine : sans eux, la validité et le CT d'origine seraient mal rapprochés
    if (!rulesLoaded || !controlsData) return
    applied.current = reader.reading
    const p = buildPrefill(reader.reading, {
      touched: touched.current, origins, rule, current: { kind, date: toIso(date), result },
    })
    const v = p.values
    const filledFields: [unknown, CtFormField][] = [
      [v.kind, 'kind'], [v.originalId, 'original'], [v.date, 'date'], [v.mileage, 'mileage'], [v.result, 'result'],
      [v.manualExpiry, 'expiry_date'], [v.plate, 'plate'], [v.center, 'center'], [v.reportNumber, 'report_number'], [v.defects, 'defects'],
    ]
    prefilled.current = new Set(filledFields.filter(([value]) => value !== undefined).map(([, field]) => field))
    if (v.kind) setKind(v.kind as TechnicalControlKindEnum)
    if (v.originalId != null) setOriginalId(v.originalId)
    if (v.date) setDate(fromIso(v.date))
    if (v.mileage !== undefined) setMileage(v.mileage)
    if (v.result) setResult(v.result as TechnicalControlResultEnum)
    if (v.manualExpiry) setManualExpiry(fromIso(v.manualExpiry))
    if (v.plate) setPlate(v.plate)
    if (v.center) setCenter(v.center)
    if (v.reportNumber) setReportNumber(v.reportNumber)
    if (v.defects) {
      setDefects(v.defects.map((d) => ({
        key: nextKey.current++, severity: d.severity as DefectSeverityEnum, label: d.label, code: d.code,
        ...NEW_SIGNALEMENT, signalement: d.signalement,
      })))
    }
    setToCheck(new Set(p.toCheck))
    setPrefill({ filled: p.filled, expiryNote: p.expiryNote, plate: !!v.plate })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- appliqué une seule fois par lecture, avec les valeurs du moment
  }, [reader.status, reader.reading, origins, rule, rulesLoaded, controlsData])

  // Contre-visite sans CT d'origine valable (aucun choisi, ou lien vers un CT qui n'en est pas un) : le plus récent est présélectionné
  useEffect(() => {
    if (kind !== TechnicalControlKindEnum.counter_visit || !controlsData) return
    if (originalId == null || !origins.some((o) => o.id === originalId)) setOriginalId(origins[0]?.id ?? null)
  }, [kind, originalId, origins, controlsData])

  const original = kind === TechnicalControlKindEnum.counter_visit ? origins.find((o) => o.id === originalId) : undefined

  const computedExpiry = defaultCtExpiry({ kind, date: toIso(date), result, originalDate: original?.date, rule })
  // S et R : délai légal, toujours calculé ; seule la validité d'un A se corrige d'après le PV
  const expiryEditable = result === TechnicalControlResultEnum.favorable
  const expiry = (expiryEditable ? manualExpiry : null) ?? fromIso(computedExpiry)

  const { mutate: create, isLoading: creating } = useCreate<TechnicalControlSaveResponse>()
  const { mutate: update, isLoading: updating } = useUpdate<TechnicalControlSaveResponse>()
  const saving = creating || updating

  const returnTo = useReturnTo()
  const navigate = useNavigate()
  // Haut des éléments collants : sous l'en-tête de l'appli quand il est affiché (il se masque au défilement vers le bas),
  // sous l'encoche dans la PWA (pas d'en-tête)
  const headerPinned = useHeadroom({ fixedAt: 52 })
  const standalone = useMediaQuery('(display-mode: standalone)')
  const stickyTop = standalone && isMobile ? 'env(safe-area-inset-top)' : headerPinned ? '52px' : '0px'
  const back = () => returnTo(`/vehicle/${vehicle.id}?tab=technical-controls`)

  const pickScan = async (file: File | null, expected: 'image' | 'pdf') => {
    if (!file) return
    setScanError(null)
    if (expected === 'pdf') {
      if (!isPdfFile(file)) { setScanError('type'); return }
      if (file.size > SCAN_PDF_MAX_BYTES) { setScanError(`big:${formatBytes(file.size)}`); return }
      if (!editing) void reader.read(file)
      try {
        setScan({ dataUrl: await readAsBase64(file), previewUrl: URL.createObjectURL(file), kind: 'pdf', size: file.size, name: file.name })
        if (editing) setRereadFile(file)
      } catch {
        reader.cancel()
        setScanError('type')
      }
      return
    }
    if (!isImageFile(file)) { setScanError('type'); return }
    // OCR sur la photo d'origine : la version compressée (envoyée au serveur) se lit nettement moins bien (spike)
    if (!editing) void reader.read(file)
    let compressed: File
    try {
      compressed = await compressPhoto(file)
    } catch {
      setScanError('type')  // format que le navigateur ne sait pas décoder (HEIC…)
      reader.cancel()
      return
    }
    if (compressed.size > SCAN_PDF_MAX_BYTES) { reader.cancel(); setScanError(`bigphoto:${formatBytes(compressed.size)}`); return }
    const dataUrl = await readAsBase64(compressed)
    setScan({ dataUrl, previewUrl: dataUrl, kind: 'image', size: compressed.size })
    if (editing) setRereadFile(file)  // photo d'origine, comme à la création
  }
  /** Modification : lire le nouveau PV. Les défaillances déjà enregistrées, le genre et le CT d'origine ne changent pas. */
  const confirmReread = () => {
    if (!rereadFile) return
    for (const field of ['kind', 'original'] as CtFormField[]) touched.current.add(field)
    if (defects.some((d) => d.id != null)) touched.current.add('defects')
    setRereading(true)
    void reader.read(rereadFile)
    setRereadFile(null)
  }
  // Glisser-déposer (desktop) : PDF ou photo selon le fichier
  const dropScan = (file: File | undefined) => { if (file) void pickScan(file, isPdfFile(file) ? 'pdf' : 'image') }
  /** Nouveau scan : la lecture du précédent et tout ce qu'elle a rempli (sans retouche de la personne) sont oubliés. */
  const replaceScan = () => {
    reader.cancel()
    setScan(null)
    for (const field of prefilled.current) {
      if (touched.current.has(field)) continue
      if (field === 'kind') setKind(TechnicalControlKindEnum.periodic)
      if (field === 'original') setOriginalId(null)
      if (field === 'date') setDate(null)
      if (field === 'mileage') setMileage('')
      if (field === 'result') setResult(null)
      if (field === 'expiry_date') setManualExpiry(null)
      if (field === 'plate') setPlate('')
      if (field === 'center') setCenter('')
      if (field === 'report_number') setReportNumber('')
      if (field === 'defects') setDefects([])
    }
    prefilled.current = new Set()
    applied.current = null
    setToCheck(new Set())
    setPrefill(null)
  }

  // Lecture en cours : champs verrouillés, enregistrement impossible (revue epic 4, maquette v2 A)
  const readingNow = readerOn && reader.status === 'reading'
  const counterVisitInvalid = kind === TechnicalControlKindEnum.counter_visit && !original
  const plateMissing = !plate.trim()
  const plateWrong = platesDiffer(plate, vehicle.imat)
  const expiryIncoherent = result === TechnicalControlResultEnum.favorable && expiryEditable && manualExpiry !== null
    && expiryTooSoon(toIso(manualExpiry), toIso(date))
  const canSave = !!scan && !!date && !!result && mileage !== '' && !counterVisitInvalid && !plateMissing && !plateWrong
    && !expiryIncoherent && !readingNow && !saving

  const save = () => {
    // Champs « à vérifier » restants : on y conduit la personne au lieu d'enregistrer
    if (toCheck.size) {
      document.querySelector('[data-to-check]')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      return
    }
    const isoDate = toIso(date)
    if (!isoDate || !result) return
    const unnamed = defects.find((d) => !d.label.trim())
    if (unnamed) { setDefectLabelErrors(true); setOpenDefect(unnamed.key); return }
    setDefectLabelErrors(false)
    const payload: Partial<TechnicalControlPayload> = {
      kind,
      original: kind === TechnicalControlKindEnum.counter_visit ? originalId : null,
      date: isoDate,
      result,
      expiry_date: toIso(expiry),
      plate_read: plate.trim(),
      center: center.trim(),
      report_number: reportNumber.trim(),
      defects: defects.map((d) => ({
        ...(editing && d.id != null ? { id: d.id } : {}),
        severity: d.severity, label: d.label.trim(), code: d.code.trim(), signalements: signalementsPayload(d),
      })),
    }
    if (scan?.dataUrl) payload.scan = scan.dataUrl
    const onSuccess = ({ data }: { data: TechnicalControlSaveResponse }) => {
      // Lecture automatique ratée : retrouver depuis Sentry le scan et les valeurs saisies à la main
      if (reader.status === 'failed') {
        Sentry.captureMessage('CT enregistré après un échec de lecture du PV', {
          level: 'warning',
          tags: { feature: 'pv-reading', technical_control: data.id, vehicle: vehicle.id },
          extra: { url: `${window.location.origin}${technicalControlRoute(vehicle.id, data.id)}` },
        })
      }
      invalidate({ resource: 'vehicle', invalidates: ['list', 'detail'], id: vehicle.id })
      // Toute la ressource : le détail du CT d'origine doit aussi voir sa contre-visite
      invalidate({ resource: RESOURCE, invalidates: ['all'] })
      const warning = data.warnings?.find((w) => w.code === 'mileage_not_applied')
      if (warning) showNotification({ color: 'orange', title: 'Kilométrage du véhicule non mis à jour', message: warning.message, autoClose: 10000 })
      // Étape 2 (revue epic 4) : impacter le suivi d'entretien, s'il y a une défaillance majeure ou critique sans
      // signalement. Remplace le formulaire dans l'historique : le retour arrière ne ramène pas au formulaire rempli.
      const toSignal = data.defects.some((d) => d.severity !== DefectSeverityEnum.minor && !(d.signalements ?? []).length)
      if (toSignal) navigate(`${technicalControlRoute(vehicle.id, data.id)}/signalements`, { replace: true })
      else back()
    }
    const onError = (error: unknown) => setErrors(apiFieldErrors(error))
    const notifications = {
      successNotification: () => ({ type: 'success' as const, message: editing ? 'Contrôle technique modifié' : 'Contrôle technique enregistré' }),
      errorNotification: false as const,
    }
    setErrors({})
    if (control) {
      update({ resource: RESOURCE, id: control.id, values: payload, mutationMode: 'pessimistic', ...notifications }, { onSuccess, onError })
    } else {
      create({ resource: RESOURCE, values: { ...payload, vehicle: vehicle.id, mileage }, ...notifications }, { onSuccess, onError })
    }
  }

  const title = editing
    ? 'Modifier le contrôle technique'
    : kind === TechnicalControlKindEnum.counter_visit ? 'Enregistrer une contre-visite' : 'Ajouter un contrôle technique'
  const saveLabel = editing ? 'Enregistrer les modifications' : kind === TechnicalControlKindEnum.counter_visit ? 'Enregistrer la contre-visite' : 'Enregistrer le CT'
  const plateDiffers = plateWrong
  const plateAlertOnTop = !!prefill?.plate && plateDiffers  // plaque lue sur le PV : alerte en haut du formulaire (AC 10)
  const checkCount = toCheck.size
  const plateAlert = (
    <Alert color="orange" variant="light" icon={<IconAlertTriangle size={18} />} role="alert">
      L'immatriculation lue (<Text component="span" ff="monospace" fw={700} inherit className="sentry-mask">{plate}</Text>) ne correspond pas à celle du
      véhicule (<Text component="span" ff="monospace" fw={700} inherit className="sentry-mask">{vehicle.imat}</Text>). <b>Ce PV ne peut pas être enregistré pour ce véhicule</b> : vérifiez que c'est le bon PV, ou corrigez l'immatriculation si elle a été mal lue.
    </Alert>
  )
  // Champ « à vérifier » (revue epic 4, maquette v2 B) : l'état est sur le champ, l'action « Confirmer » SOUS le champ,
  // pour que deux libellés côte à côte restent alignés. Le bloc porte la cible du bouton « Suivant ».
  const withCheck = (field: CtFormField, text: string, control: ReactNode) => (
    <Box data-to-check={checking(field) || undefined} style={{ minWidth: 0 }}>
      {control}
      {checking(field) ? (
        <Group gap={8} mt={6} wrap="wrap">
          <Group gap={4} wrap="nowrap"><IconEyeExclamation size={15} color="var(--mantine-color-orange-8)" aria-hidden /><Text fz={12.5} fw={600} c="orange.9">Lu sur le PV, à vérifier</Text></Group>
          <Button size="compact-sm" variant="outline" color="orange" leftSection={<IconCheck size={14} />} onClick={() => confirmField(field)}
            aria-label={`${text} : confirmer la valeur lue`}>Confirmer</Button>
        </Group>
      ) : confirmed.has(field) && (
        <Group gap={4} mt={6} wrap="nowrap"><IconCircleCheck size={14} color="var(--mantine-color-teal-8)" aria-hidden /><Text fz={12.5} fw={600} c="teal.8">Valeur lue confirmée</Text></Group>
      )}
    </Box>
  )
  const nextToCheck = () => document.querySelector('[data-to-check]')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  const checkSummary = checkCount > 0 ? (
    <Paper radius="md" p={8} pl={12} bg="orange.0" style={{ border: '1px solid var(--mantine-color-orange-6)' }}>
      <Group gap={8} wrap="nowrap">
        <IconEyeExclamation size={18} color="var(--mantine-color-orange-8)" aria-hidden />
        <Text fz={13.5} fw={600} c="orange.9" style={{ flex: 1 }}>{checkCount} champ{checkCount > 1 ? 's' : ''} lu{checkCount > 1 ? 's' : ''} sur le PV à vérifier</Text>
        <Button size="compact-md" variant="outline" color="orange" rightSection={<IconArrowDown size={16} />} onClick={nextToCheck}>Suivant</Button>
      </Group>
    </Paper>
  ) : prefill && confirmed.size > 0 ? (
    <Paper radius="md" p={8} pl={12} bg="teal.0" style={{ border: '1px solid var(--mantine-color-teal-3)' }}>
      <Group gap={8} wrap="nowrap"><IconCircleCheck size={18} color="var(--mantine-color-teal-8)" aria-hidden /><Text fz={13.5} fw={600} c="teal.9">Tous les champs lus sont vérifiés.</Text></Group>
    </Paper>
  ) : null
  const showMileageWarning = !editing && !!latestEntry && !!date && dayjs(latestEntry.date).isAfter(dayjs(date), 'day')

  const rereadModal = (
    <Modal opened={rereadFile != null} onClose={() => setRereadFile(null)} title="Lire le nouveau PV ?" centered>
      <Stack gap="md">
        <Text fz={14}>
          Les champs du formulaire seront remplacés par les valeurs lues sur le nouveau PV, à vérifier avant
          d’enregistrer. Ce que vous avez modifié sur cette page est gardé
          {defects.some((d) => d.id != null) ? ', ainsi que les défaillances déjà enregistrées' : ''}.
        </Text>
        <Group justify="flex-end" gap="sm">
          <Button variant="default" mih={44} onClick={() => setRereadFile(null)}>Non, garder les valeurs</Button>
          <Button mih={44} leftSection={<IconFileSearch size={18} />} onClick={confirmReread}>Lire le PV</Button>
        </Group>
      </Stack>
    </Modal>
  )
  const scanSection = (
    <FormSection n={1} title="Scan du PV" hint={editing ? undefined : 'obligatoire'}>
      {isMobile ? (
        !scan && <ScanChoice onPick={pickScan} />
      ) : (
        scan ? (
          <DesktopScanPreview scan={scan} onReplace={replaceScan}
            overlay={readingNow ? <PvReadingProgress state={reader} onCancel={reader.cancel} /> : null} />
        ) : <DesktopScanDrop onDrop={dropScan} onReject={() => setScanError('type')} />
      )}
      {readerOn && !scan && (
        <Text fz={12.5} c="dimmed">Le formulaire se remplit tout seul à partir du PV. Pour une photo : PV à plat, bien éclairé, cadré sur la page.</Text>
      )}
      {readerOn && !readingNow && (
        <PvReadingBanner state={reader} filled={prefill?.filled ?? 0} toCheck={checkCount} onCancel={reader.cancel} withSummary={!isMobile} />
      )}
      {scanError && <ScanError error={scanError} />}
      {errors.scan && <Text c="red.8" fz={13} fw={600}>{errors.scan}</Text>}
      {rereadModal}
    </FormSection>
  )

  const fields = (
    <>
      {checkSummary}
      {plateAlertOnTop && plateAlert}
      <FormSection n={2} title="Contrôle">
        {withCheck('kind', 'Genre du contrôle', <SegmentedControl
          fullWidth size="md" value={kind}
          onChange={(value) => {
            touch('kind'); setKind(value as TechnicalControlKindEnum)
            // CT périodique : le champ « CT d'origine » disparaît, il ne doit plus rester à vérifier (revue de code)
            if (value === TechnicalControlKindEnum.periodic) { setOriginalId(null); touch('original') }
          }}
          data={[
            { value: TechnicalControlKindEnum.periodic, label: <Group gap={6} justify="center" wrap="nowrap" mih={40}><IconCertificate size={18} />CT périodique</Group> },
            { value: TechnicalControlKindEnum.counter_visit, label: <Group gap={6} justify="center" wrap="nowrap" mih={40}><IconRotateClockwise2 size={18} />Contre-visite</Group> },
          ]}
        />)}
        {kind === TechnicalControlKindEnum.counter_visit && withCheck('original', "CT d'origine", (
          <Select
            label={"CT d'origine"} required size="md" styles={toCheckStyles(FIELD_48, checking('original'))}
            placeholder={origins.length ? 'Choisir le CT défavorable' : 'Aucun CT défavorable enregistré'}
            data={origins.map((o) => ({ value: String(o.id), label: `${ctDate(o.date)} · ${technicalControlResultCodeMap[o.result]} · ${technicalControlResultLabelMap[o.result].replace('Défavorable — ', '')}` }))}
            value={originalId != null ? String(originalId) : null}
            onChange={(value) => { touch('original'); setOriginalId(value ? Number(value) : null) }}
            error={errors.original} inputWrapperOrder={DESCRIPTION_BELOW}
            description={<Group gap={4} component="span" wrap="nowrap"><IconInfoCircle size={14} />La validité d'une contre-visite favorable part de la date du CT d'origine.</Group>}
          />
        ))}
        <SimpleGrid cols={isMobile ? 1 : 2} spacing="sm">
          {withCheck('date', 'Date du contrôle', <DatePickerInput
            label={'Date du contrôle'} aria-label="Date du contrôle" required size="md" styles={toCheckStyles(FIELD_48, checking('date'))} valueFormat="DD/MM/YYYY" placeholder="jj/mm/aaaa"
            value={date} onChange={(value) => { touch('date'); setDate(value) }} maxDate={new Date()} minDate={original ? fromIso(original.date) ?? undefined : undefined}
            error={errors.date}
          />)}
          {withCheck('mileage', 'Kilométrage relevé', <NumberInput
            label={'Kilométrage relevé'} required size="md" styles={toCheckStyles(FIELD_48, checking('mileage'))} thousandSeparator=" " rightSection={<Text fz={14} c="dimmed" pr={8}>km</Text>}
            rightSectionWidth={44} min={0} allowDecimal={false} placeholder="Ex. 140 500" disabled={editing}
            value={mileage} onChange={(value) => { touch('mileage'); setMileage(value === '' ? '' : Number(value)) }}
            error={errors.mileage} inputWrapperOrder={DESCRIPTION_BELOW}
            description={editing ? (
              <>Pour corriger le kilométrage, passez par l'historique kilométrique{isAuthorized('garage.correct_mileage') && <>{' '}(<Anchor fz="inherit" onClick={() => go({ to: `/vehicle/${vehicle.id}`, query: { tab: 'mileage' } })}>ouvrir</Anchor>)</>}.</>
            ) : (
              <Group gap={4} component="span" wrap="nowrap"><IconHistory size={14} />Dernier relevé : {humanizeNumber(vehicle.kilometer)} km</Group>
            )}
          />)}
        </SimpleGrid>
        {showMileageWarning && latestEntry && <MileageNotAppliedAlert moreRecentEntry={latestEntry} />}
      </FormSection>

      <FormSection n={3} title="Résultat">
        {withCheck('result', 'Résultat', <Radio.Group value={result} onChange={(value) => { touch('result'); setResult(value as TechnicalControlResultEnum) }} error={errors.result}>
          <Stack gap={8}>
            {Object.values(TechnicalControlResultEnum).map((value) => {
              const color = technicalControlResultColorMap[value]
              const selected = result === value
              return (
                <Radio.Card key={value} value={value} radius="md" p="sm"
                  style={{ borderWidth: 2, borderColor: selected ? `var(--mantine-color-${color}-6)` : undefined, background: selected ? `var(--mantine-color-${color}-0)` : undefined }}>
                  <Group gap={10} wrap="nowrap">
                    <ThemeIcon size={36} radius="md" variant={selected ? 'white' : 'light'} color={color}>
                      <Text ff="monospace" fw={800} fz={17}>{technicalControlResultCodeMap[value]}</Text>
                    </ThemeIcon>
                    <Box style={{ flex: 1 }}>
                      <Text fz={14.5} fw={700}>{technicalControlResultLabelMap[value]}</Text>
                      <Text fz={12.5} c="dimmed">{RESULT_HINT[value]}</Text>
                    </Box>
                    <Radio.Indicator color={color} />
                  </Group>
                </Radio.Card>
              )
            })}
          </Stack>
        </Radio.Group>)}
        {withCheck('expiry_date', 'Date limite de validité', <DatePickerInput
          label={'Date limite de validité'} aria-label="Date limite de validité" size="md" styles={toCheckStyles(FIELD_48, checking('expiry_date'))} valueFormat="DD/MM/YYYY" placeholder="jj/mm/aaaa"
          leftSection={result && !expiryEditable ? <IconLock size={18} /> : <IconCalculator size={18} />}
          readOnly={!expiryEditable} minDate={date ?? undefined}
          value={expiry} onChange={(value) => { touch('expiry_date'); setManualExpiry(value) }} error={errors.expiry_date} inputWrapperOrder={DESCRIPTION_BELOW}
          description={<ExpiryHint manual={expiryEditable && manualExpiry !== null} computed={computedExpiry} result={result} kind={kind} months={rule?.periodicity_months}
            rulesLoaded={rulesLoaded} vehicleTypeLabel={vehicle.type === 'scouter' ? 'scooter' : 'voiture'}
            readFromPv={!!prefill?.expiryNote?.kept && toIso(manualExpiry) === prefill.expiryNote.read}
            onReset={() => { touch('expiry_date'); setManualExpiry(null) }} />}
        />)}
        {expiryIncoherent && !checking('expiry_date') && (
          <Text fz={13} c="red.7">Incohérente pour un CT favorable (moins de 6 mois après le contrôle) : vérifiez la date du PV ou utilisez la date calculée.</Text>
        )}
        {prefill?.expiryNote && !prefill.expiryNote.kept && expiryEditable && (
          <Alert color="orange" variant="light" icon={<IconAlertTriangle size={18} />}>
            Le PV indique une validité au {ctDate(prefill.expiryNote.read)}, incohérente pour un CT favorable (moins de 6 mois
            après le contrôle) : la date calculée est retenue. Vérifiez la date du contrôle et celle lue sur le PV.
          </Alert>
        )}
        {prefill?.expiryNote && !prefill.expiryNote.kept && !expiryEditable && (
          <Alert color="blue" variant="light" icon={<IconInfoCircle size={18} />}>
            Le PV indique une validité au {ctDate(prefill.expiryNote.read)} ; la date retenue est le délai légal
            {computedExpiry ? ` (${ctDate(computedExpiry)})` : ''}. Un écart signale souvent une erreur de lecture : vérifiez la date et le résultat.
          </Alert>
        )}
      </FormSection>

      <FormSection n={4} title="Défaillances" hint={defects.length ? `${defects.length} défaillance${defects.length > 1 ? 's' : ''}` : 'aucune'}>
        {defects.length > 0 && <DefectCounts defects={defects} />}
        {defects.length > 0 && (
          <Paper withBorder radius="md" style={{ overflow: 'hidden' }}>
            {defects.map((defect, index) => (
              <DefectRow
                key={defect.key} index={index} defect={defect} isMobile={isMobile} labelError={defectLabelErrors && !defect.label.trim()}
                opened={openDefect === defect.key} onToggle={() => setOpenDefect(openDefect === defect.key ? null : defect.key)}
                onChange={(patch) => {
                  touch('defects')
                  setDefects(defects.map((d) => (d.key !== defect.key ? d : patch.severity ? withSeverity({ ...d, ...patch }, patch.severity) : { ...d, ...patch })))
                }}
                onRemove={() => { touch('defects'); setOpenDefect(null); setDefects(defects.filter((d) => d.key !== defect.key)) }}
              />
            ))}
          </Paper>
        )}
        {errors.defects && <Text c="red.8" fz={13} fw={600}>{errors.defects}</Text>}
        <Button variant="default" fullWidth mih={48} leftSection={<IconPlus size={18} />} style={{ borderStyle: 'dashed' }}
          onClick={() => {
            touch('defects')
            const key = nextKey.current++
            setDefects([...defects, { key, severity: DefectSeverityEnum.major, label: '', code: '', ...NEW_SIGNALEMENT, signalement: true }])
            setOpenDefect(key)
          }}>
          Ajouter une défaillance
        </Button>
      </FormSection>

      <FormSection n={5} title="Informations du PV">
        {withCheck('plate', 'Immatriculation lue sur le PV', <TextInput label={'Immatriculation lue sur le PV'} required size="md" placeholder="Ex. AB-123-CD" value={plate}
          onChange={(e) => { touch('plate'); setPlate(e.currentTarget.value) }}
          error={errors.plate_read || (plateDiffers ? 'Différente de celle du véhicule' : undefined)} styles={toCheckStyles(MONO_FIELD_48, checking('plate'))} className="sentry-mask" />)}
        {plateDiffers && !plateAlertOnTop && plateAlert}
        <SimpleGrid cols={isMobile ? 1 : 2} spacing="sm">
          {withCheck('center', 'Centre de contrôle', <TextInput label={'Centre de contrôle'} size="md" styles={toCheckStyles(FIELD_48, checking('center'))} placeholder="Nom du centre" value={center} className="sentry-mask"
            onChange={(e) => { touch('center'); setCenter(e.currentTarget.value) }} error={errors.center} />)}
          {withCheck('report_number', 'Numéro de PV', <TextInput label={'Numéro de PV'} size="md" placeholder="N° du procès-verbal" value={reportNumber} className="sentry-mask"
            onChange={(e) => { touch('report_number'); setReportNumber(e.currentTarget.value) }}
            error={errors.report_number} styles={toCheckStyles(MONO_FIELD_48, checking('report_number'))} />)}
        </SimpleGrid>
      </FormSection>
    </>
  )

  // Pendant la lecture, les champs sont grisés et verrouillés (fieldset désactivé) : on ne saisit pas une valeur que la
  // lecture remplacerait. « Saisir à la main » reste hors du fieldset.
  const lockedFields = readingNow ? (
    <Box pos="relative">
      {/* Sur mobile, le bandeau collé du scan dit déjà que la lecture est en cours */}
      {!isMobile && (
        <Center pos="sticky" top={`calc(${stickyTop} + 16px)`} mb={-44} style={{ zIndex: 4, pointerEvents: 'none' }}>
          <Group gap={8} bg="dark.7" c="white" px={14} py={8} style={{ borderRadius: 99, boxShadow: '0 6px 18px rgba(0,0,0,.18)' }}>
            <IconLock size={16} aria-hidden /><Text fz={13} fw={600}>Lecture du PV en cours…</Text>
          </Group>
        </Center>
      )}
      <Box component="fieldset" disabled m={0} p={0} style={{ border: 0, minWidth: 0, opacity: 0.4, filter: 'grayscale(.4)' }} aria-busy>
        <Stack gap="lg">{fields}</Stack>
      </Box>
    </Box>
  ) : fields
  // Mobile, une fois le scan ajouté : il vit dans le bandeau collé ; restent ici les messages et la modale de relecture
  const scanSectionExtras = (
    <>
      {readerOn && !readingNow && <PvReadingBanner state={reader} filled={prefill?.filled ?? 0} toCheck={checkCount} onCancel={reader.cancel} withSummary={false} />}
      {scanError && <ScanError error={scanError} />}
      {errors.scan && <Text c="red.8" fz={13} fw={600}>{errors.scan}</Text>}
      {rereadModal}
    </>
  )

  const generalError = errors._ || errors.vehicle
  // Ce qui empêche d'enregistrer, dit en clair à côté du bouton (revue epic 4) : toutes les raisons, pas seulement la première
  const blockReasons = [
    !scan && 'ajoutez le scan du PV',
    readingNow && 'attendez la fin de la lecture du PV',
    !date && 'saisissez la date du contrôle',
    mileage === '' && 'saisissez le kilométrage',
    !result && 'choisissez le résultat',
    counterVisitInvalid && "choisissez le CT d'origine",
    expiryIncoherent && 'corrigez la date limite de validité',
    plateMissing && "saisissez l'immatriculation lue sur le PV",
    plateWrong && "l'immatriculation du PV ne correspond pas au véhicule",
    checkCount > 0 && `validez ${checkCount > 1 ? `les ${checkCount} champs` : 'le champ'} « à vérifier »`,
  ].filter(Boolean) as string[]
  const blockHint = blockReasons.length
    ? `Pour enregistrer : ${blockReasons.join(' ; ')}.`
    : null
  const saveBar = (
    <Stack gap={6}>
      {generalError && <Alert color="red" variant="light" icon={<IconFileAlert size={18} />}>{generalError}</Alert>}
      <Group justify="flex-end" wrap="nowrap">
        {!isMobile && blockHint && <Text fz={13} c="orange.8" fw={600} mr="auto">{blockHint}</Text>}
        {!isMobile && <Button variant="default" onClick={back}>Annuler</Button>}
        {checkCount > 0 ? (
          // Champs « à vérifier » restants : le bouton y conduit au lieu d'enregistrer (maquette v2 B2)
          <Button color="orange" fullWidth={isMobile} size={isMobile ? 'md' : 'sm'} mih={isMobile ? 48 : undefined}
            leftSection={<IconEyeExclamation size={18} />} onClick={nextToCheck}>
            Vérifier {checkCount} champ{checkCount > 1 ? 's' : ''}
          </Button>
        ) : (
          // Mobile : pas de texte sous le bouton (trop de place, revue epic 4) ; le bouton grisé reste touchable et dit
          // pourquoi l'enregistrement est impossible
          <Button color="cyan" fullWidth={isMobile} size={isMobile ? 'md' : 'sm'} mih={isMobile ? 48 : undefined} loading={saving}
            disabled={!canSave && !(isMobile && blockHint)} data-disabled={!canSave || undefined} aria-disabled={!canSave}
            leftSection={<IconDeviceFloppy size={18} />}
            onClick={canSave ? save : () => showNotification({ color: 'orange', title: 'Enregistrement impossible', message: blockHint })}>
            {saveLabel}
          </Button>
        )}
      </Group>
    </Stack>
  )

  const header = (
    <Paper shadow={isMobile ? undefined : 'sm'} p={isMobile ? 'xs' : 'md'} style={isMobile ? { borderBottom: '1px solid var(--mantine-color-default-border)' } : undefined}>
      <Group gap="sm" wrap="nowrap">
        <ActionIcon variant="subtle" size={isMobile ? 48 : 44} ml={isMobile ? -8 : 0} aria-label="Retour à l'onglet CT" onClick={back}><IconArrowLeft size={22} /></ActionIcon>
        <Box style={{ minWidth: 0 }}>
          <Title order={isMobile ? 2 : 1} fz={isMobile ? 19 : 22}>{title}</Title>
          <Text fz={13} c="dimmed">
            {vehicle.brand} {vehicle.modele} · <Text component="span" ff="monospace" fz={12.5} className="sentry-mask">{vehicle.imat}</Text>
            {control ? ` · saisi par ${`${control.created_by.first_name} ${control.created_by.last_name}`.trim()} le ${ctDate(control.created_at)}` : ''}
          </Text>
        </Box>
      </Group>
    </Paper>
  )

  if (isMobile) {
    return (
      <Stack gap={0} style={{ minWidth: 0 }}>
        {header}
        {scan && (
          <MobileScanStrip scan={scan} top={stickyTop} reader={readerOn ? reader : null} filled={prefill?.filled ?? 0} toCheck={checkCount}
            onNext={nextToCheck} onReplace={replaceScan} />
        )}
        <Stack gap="lg" p="sm" pb={24}>{scan ? scanSectionExtras : scanSection}{lockedFields}</Stack>
        <Paper p="sm" shadow="md" style={{ position: 'sticky', bottom: 0, zIndex: 5, borderTop: '1px solid var(--mantine-color-default-border)' }}>{saveBar}</Paper>
      </Stack>
    )
  }
  return (
    <Stack gap="md">
      {header}
      <Box style={{ display: 'grid', gridTemplateColumns: 'minmax(340px, 5fr) minmax(0, 7fr)', gap: 14, alignItems: 'start' }}>
        <Paper shadow="sm" p="md" style={{ position: 'sticky', top: `calc(${stickyTop} + 8px)`, transition: 'top 150ms' }}>{scanSection}</Paper>
        <Paper shadow="sm" p="md"><Stack gap="lg">{lockedFields}{saveBar}</Stack></Paper>
      </Box>
    </Stack>
  )
}

function FormSection({ n, title, hint, children }: { n: number; title: string; hint?: string; children: ReactNode }) {
  return (
    <Stack gap="sm" component="section" aria-label={title}>
      <Group gap={8}>
        <ThemeIcon size={22} radius="xl" color="cyan.8"><Text fz={12} fw={800}>{n}</Text></ThemeIcon>
        <Text fz={12.5} fw={800} tt="uppercase" c="dimmed" style={{ letterSpacing: '0.06em' }}>{title}</Text>
        {hint && <Text fz={12.5} c="dimmed" ml="auto">{hint}</Text>}
      </Group>
      {children}
    </Stack>
  )
}

function ScanChoice({ onPick }: { onPick: (file: File | null, expected: 'image' | 'pdf') => void }) {
  const choice = (icon: ReactNode, label: string, sub: string, props: { onClick: () => void }) => (
    <UnstyledButton {...props} h={96} style={{ border: '2px dashed var(--mantine-color-gray-4)', borderRadius: 14, background: 'white' }}>
      <Stack gap={4} align="center">
        {icon}
        <Text fz={14} fw={700}>{label}</Text>
        <Text fz={11.5} c="dimmed">{sub}</Text>
      </Stack>
    </UnstyledButton>
  )
  return (
    <SimpleGrid cols={2} spacing="sm">
      <FileButton accept="image/*" capture="environment" onChange={(file) => void onPick(file, 'image')}>
        {(props) => choice(<IconCamera size={30} color="var(--mantine-color-cyan-8)" aria-hidden />, 'Prendre en photo', 'Appareil photo', props)}
      </FileButton>
      <FileButton accept="application/pdf" onChange={(file) => void onPick(file, 'pdf')}>
        {(props) => choice(<IconFileUpload size={30} color="var(--mantine-color-cyan-8)" aria-hidden />, 'Importer un PDF', '2 Mo maximum', props)}
      </FileButton>
    </SimpleGrid>
  )
}

const scanName = (scan: Scan) => scan.name ?? (scan.kind === 'pdf' ? 'PV (PDF)' : 'Photo du PV')

/** Mobile, une fois le scan ajouté (revue epic 4, maquette v2 A1/B1) : bandeau collé en haut, toujours visible. Il porte
 * la miniature (ouvre la visionneuse), la lecture en cours et son résultat, et l'action utile du moment. */
function MobileScanStrip({ scan, top, reader, filled, toCheck, onNext, onReplace }: {
  scan: Scan; top: string; reader: ReturnType<typeof usePvReader> | null; filled: number; toCheck: number
  onNext: () => void; onReplace: () => void
}) {
  const [zoom, setZoom] = useState(false)
  const reading = reader?.status === 'reading'
  const thumb = (
    <UnstyledButton onClick={() => setZoom(true)} aria-label="Afficher le PV" style={{ flexShrink: 0, alignSelf: 'flex-start' }}>
      {scan.kind === 'pdf'
        ? <ThemeIcon size={44} radius="md" variant="light" color="red"><IconFileTypePdf size={24} aria-hidden /></ThemeIcon>
        : <Image src={scan.previewUrl} alt="Photo du procès-verbal" w={40} h={52} radius="sm" fit="cover" />}
    </UnstyledButton>
  )
  let title: ReactNode = scanName(scan)
  let sub: ReactNode = `${scan.kind === 'pdf' ? 'PDF' : 'Photo compressée'}${scan.size ? ` · ${formatBytes(scan.size)}` : ''}`
  if (reader?.status === 'done') {
    // Libellés courts : à 360 px, le bandeau porte aussi « Vérifier » et « Remplacer »
    title = <Group gap={6} wrap="nowrap" component="span"><IconCircleCheck size={16} color="var(--mantine-color-teal-8)" aria-hidden />PV lu · {filled} champ{filled > 1 ? 's' : ''}</Group>
    sub = toCheck ? <Text component="span" fz={12.5} fw={700} c="orange.9">{toCheck} à vérifier</Text> : 'Tout est vérifié'
  } else if (reader?.status === 'failed') {
    title = 'PV non lu'
    sub = 'Champs à saisir à la main'
  }
  return (
    <Paper px="sm" py={8} radius={0} shadow="xs" style={{ position: 'sticky', top, zIndex: 6, borderBottom: '1px solid var(--mantine-color-default-border)', transition: 'top 150ms' }}>
      <Group gap={10} wrap="nowrap" align="center">
        {thumb}
        <Box style={{ flex: 1, minWidth: 0 }}>
          {reading && reader ? <PvReadingProgress state={reader} onCancel={reader.cancel} /> : (
            <>
              <Text component="div" fz={13.5} fw={700} truncate>{title}</Text>
              <Text component="div" fz={12.5} c="dimmed" truncate>{sub}</Text>
            </>
          )}
        </Box>
        {!reading && toCheck > 0 && (
          <>
            <Button variant="outline" color="orange" size="compact-md" mih={40} leftSection={<IconArrowDown size={16} />} onClick={onNext}>Vérifier</Button>
            {/* Remplacer reste accessible (ex. PV d'un autre véhicule) : en icône quand « Vérifier » prend la place */}
            <ActionIcon variant="default" size={40} aria-label="Remplacer le scan" onClick={onReplace}><IconReplace size={18} /></ActionIcon>
          </>
        )}
        {!reading && toCheck === 0 && (
          <Button variant="default" size="compact-md" mih={40} leftSection={<IconReplace size={16} />} onClick={onReplace}>Remplacer</Button>
        )}
      </Group>
      {zoom && <ScanViewer url={scan.previewUrl} kind={scan.kind} onClose={() => setZoom(false)} />}
    </Paper>
  )
}

/** Desktop, avant l'ajout : grande zone où glisser le PV (ou cliquer pour le choisir). */
function DesktopScanDrop({ onDrop, onReject }: { onDrop: (file: File | undefined) => void; onReject: () => void }) {
  return (
    <Dropzone
      onDrop={(files) => onDrop(files[0])} onReject={onReject} multiple={false}
      accept={['application/pdf', ...IMAGE_TYPES]} radius="md" mih={360}
      style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', borderWidth: 2 }}
    >
      <Stack gap={6} align="center" ta="center" style={{ pointerEvents: 'none' }}>
        <IconFileUpload size={44} color="var(--mantine-color-cyan-8)" aria-hidden />
        <Text fz={16} fw={700}>Glissez le PV ici</Text>
        <Text fz={13.5} c="dimmed">ou cliquez pour choisir le fichier</Text>
        <Text fz={12.5} c="dimmed" mt={6}>PDF (2 Mo maximum) ou photo (JPEG, PNG, WebP)</Text>
      </Stack>
    </Dropzone>
  )
}

/** Desktop, après l'ajout : grand aperçu du PV à lire pendant la saisie (1re page pour un PDF) ; il s'agrandit au clic. */
function DesktopScanPreview({ scan, onReplace, overlay }: { scan: Scan; onReplace: () => void; overlay?: ReactNode }) {
  const [zoom, setZoom] = useState(false)
  const pdf = usePdfPages(scan.kind === 'pdf' ? scan.previewUrl : null)
  // Toute la colonne (aperçu, nom, messages de lecture) tient dans l'écran, même en 1366 × 768 (revue epic 4)
  const previewHeight = 'calc(100vh - 400px)'
  const image = scan.kind === 'image' ? scan.previewUrl : pdf.pages?.[0]
  const preview: ReactNode = image ? (
    <Image src={image} alt="Procès-verbal" mah={previewHeight} mih={240} fit="contain" radius="md" bg="gray.1" />
  ) : (
    <Center h={240} bg="red.0" style={{ borderRadius: 8 }}>
      <Stack gap={6} align="center">
        {pdf.error ? <IconFileTypePdf size={44} color="var(--mantine-color-red-7)" aria-hidden /> : <Loader size="sm" color="red" />}
        <Text fz={13} c="dimmed">{pdf.error ? 'PV (PDF)' : 'Affichage du PV…'}</Text>
      </Stack>
    </Center>
  )
  return (
    <Stack gap={10}>
      <Box pos="relative">
        <UnstyledButton onClick={() => setZoom(true)} aria-label="Afficher le PV" style={{ display: 'block', width: '100%', cursor: 'zoom-in' }}>
          {preview}
        </UnstyledButton>
        {overlay && (
          <Paper withBorder radius="md" p="sm" shadow="md" pos="absolute" left={10} right={10} bottom={10} style={{ borderColor: 'var(--mantine-color-cyan-3)' }}>
            {overlay}
          </Paper>
        )}
      </Box>
      {zoom && <ScanViewer url={scan.previewUrl} kind={scan.kind} onClose={() => setZoom(false)} />}
      <Group gap={8} wrap="nowrap" justify="space-between">
        <Box style={{ minWidth: 0 }}>
          <Text fz={14} fw={700} truncate>{scanName(scan)}</Text>
          <Text fz={12.5} c="dimmed">{scan.kind === 'pdf' ? 'PDF' : 'Photo compressée'}{scan.size ? ` · ${formatBytes(scan.size)}` : ''}</Text>
        </Box>
        <Group gap={8} wrap="nowrap">
          <Button variant="default" size="xs" h={36} leftSection={<IconReplace size={16} />} onClick={onReplace}>Remplacer</Button>
        </Group>
      </Group>
    </Stack>
  )
}

function ScanError({ error }: { error: string }) {
  const big = error.startsWith('big:')
  const bigPhoto = error.startsWith('bigphoto:')
  return (
    <Alert color="red" variant="light" icon={<IconFileAlert size={20} />} role="alert">
      {big ? (
        <><b>Ce PDF fait {error.slice(4)}, la limite est de 2 Mo.</b><br />Prenez plutôt le PV en photo : elle est compressée automatiquement.</>
      ) : bigPhoto ? (
        <><b>Cette photo fait encore {error.slice(9)} une fois compressée, la limite est de 2 Mo.</b><br />Reprenez la photo en cadrant seulement le PV.</>
      ) : (
        <><b>Format non accepté.</b><br />Importez un PDF ou prenez le PV en photo (JPEG, PNG, WebP).</>
      )}
    </Alert>
  )
}

function ExpiryHint({ manual, computed, result, kind, months, rulesLoaded, vehicleTypeLabel, readFromPv = false, onReset }: {
  manual: boolean; computed: string | null; result: TechnicalControlResultEnum | null; kind: TechnicalControlKindEnum
  months: number | null | undefined; rulesLoaded: boolean; vehicleTypeLabel: string; readFromPv?: boolean; onReset: () => void
}) {
  if (manual) {
    return (
      <Group gap={4} component="span" wrap="wrap">
        <IconPencil size={14} />{readFromPv ? 'Lue sur le PV (différente du calcul).' : 'Modifiée à la main.'}
        {computed && <Anchor component="button" type="button" fz="inherit" onClick={onReset}>{readFromPv ? 'Utiliser la date calculée' : 'Revenir au calcul'} ({ctDate(computed)})</Anchor>}
      </Group>
    )
  }
  if (!computed) {
    if (result === TechnicalControlResultEnum.favorable && !rulesLoaded) return <>Calcul en attente des règles de contrôle technique…</>
    return result === TechnicalControlResultEnum.favorable && months == null
      ? <>CT non requis pour ce type de véhicule : saisissez la date du PV si besoin.</>
      : <>Calculée dès que la date et le résultat sont saisis.</>
  }
  if (result !== TechnicalControlResultEnum.favorable) {
    return result === TechnicalControlResultEnum.major_defects
      ? <>Délai légal de 2 mois pour faire la contre-visite (non modifiable).</>
      : <>Validité limitée au jour du contrôle (non modifiable).</>
  }
  const base = kind === TechnicalControlKindEnum.counter_visit ? "CT d'origine" : 'Date du contrôle'
  return <>{base} + {months} mois ({vehicleTypeLabel}). Modifiable si le PV indique autre chose.</>
}

/** Résumé des défaillances par gravité (icône et texte, pas seulement la couleur). */
function DefectCounts({ defects }: { defects: LocalDefect[] }) {
  return (
    <Group gap={6}>
      {SEVERITIES.slice().reverse().map((severity) => {
        const n = defects.filter((d) => d.severity === severity).length
        if (!n) return null
        const Icon = SEVERITY_ICON[severity]
        return (
          <Badge key={severity} variant="light" color={SEVERITY_COLOR[severity]} leftSection={<Icon size={13} aria-hidden />} tt="none">
            {n} {defectSeverityLabelMap[severity].toLowerCase()}{n > 1 ? 's' : ''}
          </Badge>
        )
      })}
    </Group>
  )
}

/** Une défaillance sur une ligne de 48 px (gravité, libellé, code) ; toucher la ligne l'ouvre pour la modifier en place. */
function DefectRow({ index, defect, isMobile, labelError, opened, onToggle, onChange, onRemove }: {
  index: number; defect: LocalDefect; isMobile: boolean; labelError: boolean; opened: boolean
  onToggle: () => void; onChange: (patch: Partial<LocalDefect>) => void; onRemove: () => void
}) {
  const Icon = SEVERITY_ICON[defect.severity]
  return (
    <Box style={{ borderTop: index ? '1px solid var(--mantine-color-default-border)' : undefined }}>
      <UnstyledButton onClick={onToggle} aria-expanded={opened} w="100%" mih={48} px={10} py={6}
        aria-label={`Défaillance ${index + 1} : ${defect.label || 'sans libellé'}`}>
        <Group gap={8} wrap="nowrap">
          <Badge variant="light" color={SEVERITY_COLOR[defect.severity]} leftSection={<Icon size={13} aria-hidden />} tt="none" style={{ flexShrink: 0 }}>
            {defectSeverityLabelMap[defect.severity]}
          </Badge>
          <Text fz={14} truncate style={{ flex: 1 }} c={defect.label ? undefined : labelError ? 'red.7' : 'dimmed'}>
            {defect.label || (labelError ? 'Libellé manquant' : 'Nouvelle défaillance')}
          </Text>
          {defect.code && !isMobile && <Text ff="monospace" fz={12} c="dimmed" style={{ flexShrink: 0 }}>{defect.code}</Text>}
          {opened ? <IconChevronUp size={18} aria-hidden /> : <IconChevronDown size={18} aria-hidden />}
        </Group>
      </UnstyledButton>
      <Collapse in={opened}>
        <Stack gap={8} p="sm" bg="gray.0" style={{ borderTop: '1px solid var(--mantine-color-default-border)' }}>
          <SegmentedControl
            fullWidth value={defect.severity} onChange={(value) => onChange({ severity: value as DefectSeverityEnum })}
            color={SEVERITY_COLOR[defect.severity]} aria-label="Gravité"
            data={SEVERITIES.map((severity) => {
              const SeverityIcon = SEVERITY_ICON[severity]
              return {
                value: severity, disabled: defect.saved.length > 0 && severity === DefectSeverityEnum.minor,
                label: <Group gap={4} justify="center" wrap="nowrap" mih={40}><SeverityIcon size={15} />{defectSeverityLabelMap[severity]}</Group>,
              }
            })}
          />
          <SimpleGrid cols={isMobile ? 1 : 2} spacing={8} style={isMobile ? undefined : { gridTemplateColumns: 'minmax(0, 1fr) 160px' }}>
            <TextInput placeholder="Libellé (obligatoire)" aria-label="Libellé" size="md" styles={FIELD_48} value={defect.label} onChange={(e) => onChange({ label: e.currentTarget.value })}
              error={labelError ? 'Le libellé est obligatoire.' : undefined} />
            <TextInput placeholder="Code (facultatif)" aria-label="Code" size="md" value={defect.code} onChange={(e) => onChange({ code: e.currentTarget.value })}
              styles={MONO_FIELD_48} />
          </SimpleGrid>
          <Group justify="space-between">
            <Button variant="outline" color="red" size="sm" mih={40} leftSection={<IconTrash size={16} />} onClick={onRemove}
              aria-label={`Supprimer la défaillance ${index + 1}`}>Supprimer</Button>
            <Button size="sm" mih={40} leftSection={<IconCheck size={16} />} onClick={onToggle}>OK</Button>
          </Group>
        </Stack>
      </Collapse>
    </Box>
  )
}

export default TechnicalControlForm
