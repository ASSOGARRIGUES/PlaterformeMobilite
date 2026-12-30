import { useEffect, useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { useInvalidate, useOne, useUpdate } from '@refinedev/core'
import { Alert, Box, Button, Center, Group, Loader, Paper, Stack, Text, useMantineTheme } from '@mantine/core'
import { useMediaQuery } from '@mantine/hooks'
import { IconCertificate, IconChevronRight, IconCircleCheck, IconFileAlert, IconListCheck } from '@tabler/icons-react'
import { ErrorComponent } from '../../../components/ErrorComponent'
import { PageBar } from '../../../components/layout/PageBar'
import { SignalementStep } from '../../../components/garage/technicalControl/SignalementStep'
import {
  StepDefect, defectMatchKey, newSignalementCount, signalementError, stepPayload, toStepDefects,
} from '../../../components/garage/technicalControl/signalementUtils'
import { ctDate, ctTitle, technicalControlRoute } from '../../../components/garage/technicalControl/technicalControlUtils'
import useAccessControl from '../../../hooks/useAccessControl'
import { useReturnTo } from '../../../hooks/useReturnTo'
import { MaintenanceSummary, TechnicalControl } from '../../../types/garage'
import { Vehicle } from '../../../types/vehicle'
import { DefectSeverityEnum, MaintenanceSheetKindEnum } from '../../../types/schema.d'
import { networkFailure, networkFailureText } from '../../../utils/networkError'
import { NeedsNetwork } from '../../../components/network/NeedsNetwork'
import { RightsUnavailable } from '../../../components/network/RightsUnavailable'

const RESOURCE = 'garage/technical-control'
/**
 * Étape 2 de l'enregistrement d'un CT (revue epic 4, maquette « formulaire v2 », écrans D) : impacter le suivi
 * d'entretien. Ouverte après l'enregistrement d'un CT qui a des défaillances majeures ou critiques, et depuis le
 * détail du CT (« Gérer les signalements »). « Passer » n'envoie rien.
 */
const TechnicalControlSignalements = () => {
  const { id: vehicleId, ctId } = useParams<{ id: string; ctId: string }>()
  const theme = useMantineTheme()
  const isMobile = !!useMediaQuery(`(max-width: ${theme.breakpoints.sm})`, false, { getInitialValueInEffect: false })
  const returnTo = useReturnTo()
  const invalidate = useInvalidate()
  const { isAuthorized, isLoading: accessLoading, rightsFailure } = useAccessControl()
  const { data: controlData, isError } = useOne<TechnicalControl>({ resource: RESOURCE, id: ctId })
  const { data: vehicleData } = useOne<Vehicle>({ resource: 'vehicle', id: vehicleId })
  const control = controlData?.data
  const vehicle = vehicleData?.data
  const originalId = control?.original?.id

  // Contre-visite : une défaillance déjà signalée sur le CT d'origine, signalement encore ouvert, arrive décochée
  const { data: originalData, isError: originalError, fetchStatus: originalFetch } = useOne<TechnicalControl>({ resource: RESOURCE, id: originalId, queryOptions: { enabled: !!originalId } })
  const { data: maintenanceData, isError: maintenanceError, fetchStatus: maintenanceFetch } = useOne<MaintenanceSummary>({
    resource: 'garage/maintenance', id: vehicleId, queryOptions: { enabled: !!originalId && !!isAuthorized('garage.view_vehicle') },
  })
  const original = originalData?.data
  const openOnOriginal = useMemo(() => {
    const summary = maintenanceData?.data
    if (!original || !summary) return null
    const all = [...summary.signalements, ...summary.tasks.flatMap((t) => t.signalements)]
    const openIds = new Set(all.filter((sig) => sig.sheet_kind === MaintenanceSheetKindEnum.technical_control && sig.sheet_id === original.id).map((sig) => sig.task_id))
    return new Set(original.defects.filter((d) => (d.signalements ?? []).some((sig) => openIds.has(sig.id as number))).map(defectMatchKey))
  }, [maintenanceData, original])

  const [defects, setDefects] = useState<StepDefect[] | null>(null)
  useEffect(() => {
    if (!control || defects) return
    // Contre-visite : attendre les droits puis de quoi dédoublonner ; si une des lectures échoue, on continue sans
    // dédoublonner plutôt que de bloquer l'étape (revue de code)
    if (originalId && accessLoading) return
    if (originalId && isAuthorized('garage.view_vehicle') && openOnOriginal === null && !originalError && !maintenanceError) return
    setDefects(toStepDefects(control).map((d) => (
      d.signalement && openOnOriginal?.has(defectMatchKey(d)) ? { ...d, signalement: false, alreadySignaledOn: original?.date } : d
    )))
  }, [control, defects, originalId, openOnOriginal, original, isAuthorized, accessLoading, originalError, maintenanceError])

  const [showErrors, setShowErrors] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { mutate: update, isLoading: saving } = useUpdate<TechnicalControl>()

  if (controlData && control && String(control.vehicle) !== vehicleId) return <ErrorComponent errorMessage="Le contrôle technique n'existe pas ou n'est pas accessible" />
  if (isError) return <ErrorComponent errorMessage="Le contrôle technique n'existe pas ou n'est pas accessible" />
  const backToControl = () => returnTo(technicalControlRoute(Number(vehicleId), Number(ctId)))
  // Contre-visite sans réseau : de quoi dédoublonner manque. On attend (sinon des défaillances déjà signalées arriveraient
  // cochées), avec le message réseau au lieu d'un rond sans fin (story 6.2)
  const blocked = !!control && !defects && !!originalId
  // Droits pas lus : chaque cas son message (story 6.2) ; la page d'erreur d'un refus a sa propre barre
  if (blocked && rightsFailure === 'forbidden') return <RightsUnavailable failure={rightsFailure} />
  if (blocked && rightsFailure) return <><PageBar title="Suivi d'entretien" onBack={backToControl} refreshable={false} /><RightsUnavailable failure={rightsFailure} /></>
  const waitingForNetwork = blocked && ((originalFetch === 'paused' && !originalData) || (maintenanceFetch === 'paused' && !maintenanceData))
  if (waitingForNetwork) return <><PageBar title="Suivi d'entretien" onBack={backToControl} refreshable={false} /><NeedsNetwork /></>
  if (!control || !defects) return <><PageBar title="Suivi d'entretien" onBack={backToControl} refreshable={false} /><Center h="60vh"><Loader /></Center></>
  if (!control.can_edit) return <ErrorComponent errorMessage="Vous n'avez pas la permission de modifier ce contrôle technique" />

  const finish = () => returnTo(`/vehicle/${vehicleId}?tab=technical-controls`)
  const eligible = defects.filter((d) => d.severity !== DefectSeverityEnum.minor)
  const created = newSignalementCount(defects)
  const removed = control.defects.reduce((n, d) => n + (d.signalements?.length ?? 0), 0) - defects.reduce((n, d) => n + d.saved.length, 0)
  const changed = created > 0 || removed > 0
  const saveLabel = created > 0 ? `Créer ${created} signalement${created > 1 ? 's' : ''}` : 'Enregistrer'

  const save = () => {
    if (defects.some((d) => signalementError(d))) { setShowErrors(true); return }
    if (!changed) { finish(); return }
    setError(null)
    update({
      resource: RESOURCE, id: control.id, values: { defects: stepPayload(defects) }, mutationMode: 'pessimistic',
      successNotification: () => ({ type: 'success' as const, message: created > 0 ? `${created} signalement${created > 1 ? 's' : ''} créé${created > 1 ? 's' : ''}` : 'Signalements mis à jour' }),
      errorNotification: false,
    }, {
      onSuccess: () => {
        invalidate({ resource: 'vehicle', invalidates: ['list', 'detail'], id: control.vehicle })
        invalidate({ resource: 'garage/maintenance', invalidates: ['detail'], id: control.vehicle })
        invalidate({ resource: RESOURCE, invalidates: ['all'] })
        finish()
      },
      onError: (e: unknown) => {
        const failure = networkFailure(e)
        if (failure) {
          const { title, message } = networkFailureText(failure)
          setError(`${title}. ${message}`)
          return
        }
        const data = (e as { response?: { data?: Record<string, unknown> } })?.response?.data
        const first = data && Object.values(data)[0]
        setError(typeof first === 'string' ? first : Array.isArray(first) && typeof first[0] === 'string' ? first[0] : "L'enregistrement a échoué. Vérifiez la connexion et réessayez.")
      },
    })
  }

  const steps = (
    <Group gap={6} fz={12.5} fw={700}>
      <Group gap={4} c="teal.8"><IconCircleCheck size={15} aria-hidden />CT enregistré</Group>
      <IconChevronRight size={14} color="var(--mantine-color-dimmed)" aria-hidden />
      <Text fz={12.5} fw={700} c="brand">2 · Suivi d'entretien</Text>
    </Group>
  )
  const intro = (
    <Alert color="teal" variant="light" icon={<IconCertificate size={20} />}>
      <Text fz={13.5} fw={700}>{ctTitle(control)} enregistré{control.kind === 'counter_visit' ? 'e' : ''}.</Text>
      <Text fz={13.5}>
        {eligible.length
          ? `${eligible.length} défaillance${eligible.length > 1 ? 's' : ''} majeure${eligible.length > 1 ? 's' : ''} ou critique${eligible.length > 1 ? 's' : ''}.`
          : "Aucune défaillance majeure ni critique : rien à signaler dans l'onglet Entretien."}
      </Text>
    </Alert>
  )
  const actions = (
    <Stack gap={6}>
      {error && <Alert color="red" variant="light" icon={<IconFileAlert size={18} />}>{error}</Alert>}
      <Group justify="flex-end" wrap="nowrap" gap="sm" style={isMobile ? { flexDirection: 'column-reverse', alignItems: 'stretch' } : undefined}>
        {!isMobile && <Text fz={12.5} c="dimmed" mr="auto">Les défaillances mineures ne créent pas de signalement.</Text>}
        <Button variant="default" mih={isMobile ? 48 : undefined} onClick={finish} disabled={saving}>Passer</Button>
        <Button mih={isMobile ? 48 : undefined} loading={saving} leftSection={<IconListCheck size={18} />} onClick={save}>{saveLabel}</Button>
      </Group>
    </Stack>
  )
  const header = (
    <PageBar
      title="Suivi d'entretien"
      subtitle={<>
        {vehicle ? <>{vehicle.brand} {vehicle.modele} · <Text component="span" ff="monospace" inherit className="sentry-mask">{vehicle.imat}</Text> · </> : null}
        {ctTitle(control)}{control.original ? ` (CT d'origine du ${ctDate(control.original.date)})` : ''}
      </>}
      onBack={backToControl}
      backLabel="Retour au CT"
      refreshable={false}
    />
  )
  const body = (
    <Stack gap="md">
      {steps}
      {intro}
      <SignalementStep defects={defects} vehicleType={vehicle?.type ?? ''} showErrors={showErrors}
        onChange={(key, patch) => setDefects(defects.map((d) => (d.key === key ? { ...d, ...patch } : d)))} />
    </Stack>
  )

  if (isMobile) {
    return (
      <Stack gap={0} style={{ minWidth: 0 }}>
        {header}
        <Box p="sm" pb={24}>{body}</Box>
        <Paper p="sm" shadow="md" style={{ position: 'sticky', bottom: 0, zIndex: 5, borderTop: '1px solid var(--mantine-color-default-border)' }}>{actions}</Paper>
      </Stack>
    )
  }
  return (
    <Stack gap="md">
      {header}
      <Paper shadow="sm" p="md" maw={900}><Stack gap="lg">{body}{actions}</Stack></Paper>
    </Stack>
  )
}

export default TechnicalControlSignalements
