import { useEffect, useState } from 'react'
import { Navigate, useParams } from 'react-router-dom'
import { useGo } from '@refinedev/core'
import { Alert, Box, Button, Center, Group, Loader, Paper, Stack, Text, Textarea, Title } from '@mantine/core'
import { IconAlertTriangle, IconArrowRight, IconBulb, IconBulbOff, IconCheck, IconCircleCheck, IconCloudCheck, IconCloudUpload, IconHome, IconPencil, IconRefresh, IconRoad, IconTrash, IconWifiOff } from '@tabler/icons-react'
import dayjs from 'dayjs'
import relativeTime from 'dayjs/plugin/relativeTime'
import 'dayjs/locale/fr'
import { InterventionStepperShell } from '../../../components/garage/stepper/InterventionStepperShell'
import { StepMileage } from '../../../components/garage/stepper/StepMileage'
import { BinaryToggle } from '../../../components/garage/inspection/BinaryToggle'
import { DamageList } from '../../../components/garage/inspection/DamageList'
import { ExpiredSheetScreen } from '../../../components/garage/inspection/ExpiredSheetScreen'
import { InspectionProgress } from '../../../components/garage/inspection/InspectionProgress'
import { InspectionSummary } from '../../../components/garage/inspection/InspectionSummary'
import { LevelCheckGroup } from '../../../components/garage/inspection/LevelCheckGroup'
import { PlannedOpsStep } from '../../../components/garage/inspection/PlannedOpsStep'
import { SaveErrorAlert } from '../../../components/garage/inspection/SaveErrorAlert'
import { WearStepBody } from '../../../components/garage/inspection/WearStepBody'
import { useInspectionStepper } from '../../../hooks/garage/useInspectionStepper'
import { useSheetExit } from '../../../hooks/garage/useSheetExit'
import { SheetExitDialogs } from '../../../components/garage/start/SheetExitDialogs'
import { SheetGone } from '../../../components/garage/start/SheetGone'
import { useWearInput } from '../../../hooks/garage/useWearInput'
import { closeMaintenanceConfirmation, isMaintenanceConfirmationOpen } from '../../../hooks/garage/useBlockingPanel'
import { INSPECTION_STEP_COUNT, INSPECTION_STEP_LABELS, WEAR_STEP } from '../../../hooks/garage/inspectionStepperUtils'
import { NeedsNetwork } from '../../../components/network/NeedsNetwork'
import { OfflineBanner } from '../../../components/garage/OfflineBanner'
import { useWorksOffline } from '../../../components/network/NetworkGate'
import { OfflineRefusalScreen } from '../../../components/garage/inspection/OfflineRefusalScreen'
import { failureFields } from '../../../hooks/garage/useInspectionStepper'
import { withSheetLock } from '../../../hooks/garage/offlineInspection'

dayjs.extend(relativeTime)
dayjs.locale('fr')

const LAST_STEP = INSPECTION_STEP_COUNT - 1
const RESUME_TOAST_MS = 4000

const STEP_HINTS: Record<number, string> = {
  0: 'Relevez le compteur du véhicule.',
  1: 'État des niveaux moteur.',
  3: 'Feux, clignotants, stops.',
  4: 'Carrosserie, vitrage, intérieur.',
  5: 'Essai routier réalisé ?',
}

function StepHeading({ step }: { step: number }) {
  return (
    <Stack gap={4} mb="md">
      <Text fz={12} fw={700} tt="uppercase" c="brand">
        Étape {step + 1} sur {INSPECTION_STEP_COUNT}
      </Text>
      <Title order={3}>{INSPECTION_STEP_LABELS[step]}</Title>
      {STEP_HINTS[step] && <Text c="dimmed" size="sm">{STEP_HINTS[step]}</Text>}
    </Stack>
  )
}

/** Étape « l'un ou l'autre » sans réponse : « Suivant » est grisé (story 5.7). */
function AnswerHint() {
  return <Text c="dimmed" size="sm">Choisissez une réponse pour continuer.</Text>
}

const InspectionStepper = () => {
  const { id } = useParams<{ id: string }>()
  const sheetId = Number(id)
  const go = useGo()
  const { value: wearInput } = useWearInput()
  // Pagination de l'étape Usure, mesurée par WearStepBody (vide tant qu'elle n'est pas mesurée : une carte par page)
  const [wearPageSizes, setWearPageSizes] = useState<number[]>([])
  const [isDeleting, setIsDeleting] = useState(false)
  const s = useInspectionStepper(sheetId, wearPageSizes, { enabled: !isDeleting })
  const [toastVisible, setToastVisible] = useState(false)
  // Envoi refusé pour de bon : « Relire mes saisies » montre le récapitulatif, sans modification (E6)
  const [reviewing, setReviewing] = useState(false)
  // Fiche gardée sur le téléphone : elle se rouvre sans réseau, l'écran « a besoin du réseau » ne la remplace pas
  useWorksOffline(s.worksOffline)

  useEffect(() => {
    if (s.resumedFromStep == null) return
    setToastVisible(true)
    const timer = setTimeout(() => setToastVisible(false), RESUME_TOAST_MS)
    return () => clearTimeout(timer)
  }, [s.resumedFromStep])

  const exit = useSheetExit({
    kind: 'inspection',
    sheetId,
    sheet: s.sheet ?? (s.vehicle ? { vehicle: { imat: s.vehicle.imat } } : undefined),
    editing: (s.sheet ? s.sheet.status === 'open' : s.worksOffline) && !s.isDone && !s.isExpired && !s.definitiveFailure
      && !(s.finishedAt && !s.failure),
    isBusy: s.isBusy,
    canGoBack: s.recapView || s.activeStep > 0,
    // Bouton retour du téléphone : l'étape précédente, pas la sortie de la fiche (revue de Simon, 22/12)
    goBack: () => {
      // Avertissement d'entretien ouvert : le retour le ferme comme un « plus tard » (rien n'est annulé ; « Terminer »
      // garde son heure et la fenêtre se rouvrira, décision de Simon du 2026-12-30), l'étape ne bouge pas sous la modale
      if (isMaintenanceConfirmationOpen()) closeMaintenanceConfirmation()
      else if (!s.isBusy) void s.goBack()
    },
    save: s.saveAll,
    reload: s.reload,
    isDeleting,
    setIsDeleting,
    saveOnQuietClose: true,
    withLock: withSheetLock,
    onDeleted: s.forgetLocal,
  })
  // « Plus tard » sur la maintenance à confirmer : sortir sans laisser la fiche derrière l'accueil dans l'historique
  s.leaveHomeRef.current = exit.leaveHome

  if (s.notFound) return <SheetGone kind="inspection" onHome={s.goHome} />

  if (s.loadFailed) {
    return (
      <Stack align="center" gap="md" p="lg" ta="center">
        <Text>Impossible de charger la fiche de contrôle. Vérifiez la connexion.</Text>
        <Button mih={48} leftSection={<IconRefresh size={18} />} onClick={s.reload}>Réessayer</Button>
        <Button mih={48} variant="default" onClick={s.goHome}>Retour au garage</Button>
      </Stack>
    )
  }

  if (s.isLoading && !s.isExpired) {
    if (s.waitingForNetwork) return <NeedsNetwork slow={s.waitingForNetwork === 'slow'} />
    return (
      <Center h="60vh">
        <Loader />
      </Center>
    )
  }

  // Terminé sans réseau (E4-2) : la validation partira seule, on peut ranger le téléphone
  if (s.finishedAt && !s.failure && !s.isDone) {
    return (
      <>
      <OfflineBanner inline message="Hors ligne : gardé sur le téléphone" />
      <Stack align="center" justify="center" gap={14} px="lg" mih="60vh" ta="center">
        <Box c="teal.7"><IconCloudCheck size={72} aria-hidden /></Box>
        <Title order={2}>Contrôle terminé</Title>
        <Text c="dimmed" maw={300}>
          {s.isOnline ? 'Validation en cours.' : 'Il sera validé tout seul au retour du réseau.'} Vous pouvez ranger le téléphone.
        </Text>
        <Button mih={48} leftSection={<IconHome size={18} />} onClick={s.goHome}>
          Retour à l&apos;accueil
        </Button>
        {!s.finishedTooLateToEdit && (
          <>
            <Button mih={48} variant="default" leftSection={<IconPencil size={18} />} disabled={s.validationUnknown} onClick={() => void s.reopenFinished()}>
              Modifier
            </Button>
            {s.validationUnknown && (
              <Text size="sm" c="dimmed" maw={300}>
                {s.isOnline ? 'Validation peut-être passée : vérification en cours.' : 'Validation peut-être passée : attendez le retour du réseau.'}
              </Text>
            )}
          </>
        )}
      </Stack>
      </>
    )
  }

  if (s.isDone) {
    return (
      <Stack align="center" justify="center" gap={14} px="lg" mih="60vh" ta="center">
        <Box c="teal.7"><IconCircleCheck size={72} aria-hidden /></Box>
        <Title order={2}>Fiche enregistrée</Title>
        <Text c="dimmed" maw={300}>La fiche a été envoyée et ajoutée à l&apos;historique du véhicule.</Text>
        <Button mih={48} leftSection={<IconHome size={18} />} onClick={s.goHome}>
          Retour à l&apos;accueil
        </Button>
      </Stack>
    )
  }

  if (s.definitiveFailure && s.vehicle && s.config) {
    const vehicleId = s.vehicle.id
    const photoCount = s.damages.reduce((count, damage) => count + damage.photos.length, 0)
      + s.plannedTasks.reduce((count, task) => count + task.photos.length, 0)
    if (reviewing) {
      return (
        <Stack gap="md" p="md" maw={640} mx="auto">
          <Title order={3}>Vos saisies</Title>
          <Text c="dimmed" size="sm">Elles sont encore sur ce téléphone et ne peuvent plus être envoyées.</Text>
          <InspectionSummary
            draft={s.draft}
            tasks={s.measurableTasks}
            damages={s.damages}
            damageChoice={s.damageChoice}
            plannedTasks={s.plannedTasks}
            config={s.config}
            input={wearInput}
            moreRecentEntry={null}
          />
          <Button mih={48} variant="default" onClick={() => setReviewing(false)}>Retour</Button>
        </Stack>
      )
    }
    return (
      <OfflineRefusalScreen
        failure={s.definitiveFailure}
        imat={s.vehicle.imat}
        photoCount={photoCount}
        onReview={() => setReviewing(true)}
        onDrop={s.dropLocal}
        onSeeValidated={() => go({ to: `/vehicle/${vehicleId}/inspection/${sheetId}` })}
      />
    )
  }

  // Une fiche validée se consulte (et se corrige) depuis la fiche du véhicule : plus de cul-de-sac « déjà validée » (story 3.3).
  if (s.sheet?.status === 'validated') {
    return <Navigate to={`/vehicle/${s.sheet.vehicle.id}/inspection/${s.sheet.id}`} replace />
  }

  if (s.isExpired && s.vehicle && s.createdAt) {
    return (
      <ExpiredSheetScreen
        imat={s.vehicle.imat}
        openedAt={dayjs(s.createdAt).fromNow()}
        onNew={() => go({ to: '/garage/inspection/create' })}
      />
    )
  }

  const { vehicle, config, draft, activeStep, viewStep } = s
  if (!vehicle || !config) return null

  const onWearStep = s.activeStep === WEAR_STEP && !s.recapView
  const showRecap = s.recapView
  const retryable = s.stepError?.retryable === true
  // Sans réseau, ou des saisies pas encore reçues : « Terminer », la validation part avec l'envoi (PR 2)
  const finishing = !s.canValidate && s.worksOffline && !s.failure && !s.localExpired
  const offlineOnRecap = showRecap && !s.isOnline && !finishing
  const sendingOnRecap = showRecap && s.isOnline && s.pendingSend && !s.failure && !finishing
  // Refus d'une valeur arrivé après « Suivant » (envoi en retard) : même alerte que pendant la saisie (E5)
  const failureAlert = !s.stepError && s.failure?.code === 'invalid'
    ? { message: s.failure.message, retryable: false, fields: failureFields(s.failure) } : null
  const missingMileage = activeStep === 0 && !showRecap && (draft.startMileage == null || draft.startMileage < 0)

  const nextLabel = retryable ? 'Réessayer' : activeStep === LAST_STEP && !showRecap ? 'Vérifier' : 'Suivant'

  const footer = (
    <>
      {s.activeStep === 0 && !showRecap ? exit.canDelete && (
        <Button variant="default" c="red.8" mih={48} leftSection={<IconTrash size={18} />} onClick={exit.askDelete} disabled={s.isBusy}>
          Supprimer
        </Button>
      ) : (
        <Button variant="default" mih={48} onClick={() => void s.goBack()} disabled={s.isBusy}>Retour</Button>
      )}
      {showRecap ? (
        <Button
          mih={48}
          style={{ flex: 2 }}
          leftSection={<IconCheck size={18} />}
          disabled={!(s.canValidate || finishing) || s.isBusy}
          aria-disabled={!(s.canValidate || finishing) || s.isBusy}
          loading={s.isBusy}
          onClick={() => void (s.canValidate ? s.validateSheet() : s.finishSheet())}
        >
          {s.canValidate || s.isOnline ? 'Valider la fiche' : 'Terminer'}
        </Button>
      ) : (
        <Button
          mih={48}
          style={{ flex: 2 }}
          rightSection={retryable ? <IconRefresh size={16} /> : <IconArrowRight size={16} />}
          disabled={missingMileage || (s.missingAnswer && !retryable) || s.isBusy}
          loading={s.isBusy}
          onClick={() => void (retryable ? s.retry() : s.goNext())}
        >
          {nextLabel}
        </Button>
      )}
    </>
  )

  const footerAlert = (
    <>
      {s.stepError && <SaveErrorAlert error={s.stepError} compact={onWearStep} onFix={s.jumpToStep} />}
      {failureAlert && <SaveErrorAlert error={failureAlert} compact={onWearStep} onFix={s.jumpToStep} />}
      {s.failure?.code === 'refused' && (
        <Alert color="red" icon={<IconAlertTriangle size={18} />} mx="md" mb={10} style={{ flexShrink: 0 }}>
          <Stack gap={8}>
            <Text size="sm"><b>Envoi refusé.</b> {s.failure.message} Vos saisies restent sur le téléphone.</Text>
            <Group gap="sm">
              <Button size="xs" variant="default" leftSection={<IconRefresh size={14} />} onClick={() => void s.retrySend()}>Réessayer</Button>
              {exit.canDelete && (
                <Button size="xs" variant="default" c="red.8" leftSection={<IconTrash size={14} />} onClick={exit.askDelete}>Supprimer</Button>
              )}
            </Group>
          </Stack>
        </Alert>
      )}
      {s.sessionEnded && (
        <Alert color="orange" icon={<IconAlertTriangle size={18} />} mx="md" mb={10} style={{ flexShrink: 0 }}>
          <b>Session terminée.</b> Reconnectez-vous pour envoyer vos saisies : elles restent sur le téléphone.
        </Alert>
      )}
      {showRecap && finishing && !s.isOnline && (
        <Alert color="gray" icon={<IconWifiOff size={18} />} mx="md" mb={10} style={{ flexShrink: 0 }}>
          <b>Hors ligne.</b> « Terminer » garde le contrôle sur le téléphone ; il sera validé tout seul au retour du réseau.
        </Alert>
      )}
      {offlineOnRecap && (
        <Alert color="gray" icon={<IconWifiOff size={18} />} mx="md" mb={10} style={{ flexShrink: 0 }}>
          <b>Validation impossible hors ligne.</b> Vos saisies sont gardées sur le téléphone ; reconnectez-vous pour valider la fiche.
        </Alert>
      )}
      {sendingOnRecap && (
        <Alert color="blue" icon={<IconCloudUpload size={18} />} mx="md" mb={10} style={{ flexShrink: 0 }}>
          <b>Envoi des saisies en cours.</b> Vous pourrez valider dès qu&apos;elles seront toutes reçues.
        </Alert>
      )}
    </>
  )

  return (
    <>
      <InterventionStepperShell
        title="Contrôle"
        subtitle={<>{vehicle.brand} {vehicle.modele} · <Text component="span" ff="monospace" inherit className="sentry-mask">{vehicle.imat}</Text></>}
        onClose={exit.close}
        offlineMessage="Hors ligne : gardé sur le téléphone"
        stepError={null}
        progress={<InspectionProgress step={viewStep} total={INSPECTION_STEP_COUNT} saveState={s.saveState} />}
        footerAlert={footerAlert}
        footer={footer}
      >
        {showRecap && (
          <InspectionSummary
            draft={draft}
            tasks={s.measurableTasks}
            damages={s.damages}
            damageChoice={s.damageChoice}
            plannedTasks={s.plannedTasks}
            config={config}
            input={wearInput}
            moreRecentEntry={s.moreRecentEntry}
          />
        )}

        {!showRecap && !onWearStep && <StepHeading step={activeStep} />}

        {!showRecap && activeStep === 0 && (
          <StepMileage
            vehicle={vehicle}
            value={draft.startMileage ?? ''}
            onChange={(value) => s.setDraft((current) => ({ ...current, startMileage: value === '' ? null : value }))}
            startDate={null}
            onStartDate={() => undefined}
            moreRecentEntry={s.moreRecentEntry}
            hideDate
            onSubmit={() => {
              if (!missingMileage && !s.isBusy) void s.goNext()
            }}
          />
        )}

        {!showRecap && activeStep === 1 && (
          <LevelCheckGroup
            values={{ oil: draft.oil, coolant: draft.coolant, washer: draft.washer }}
            onChange={(key, value) => s.setDraft((current) => ({ ...current, [key]: value }))}
          />
        )}

        {onWearStep && (
          <WearStepBody
            tasks={s.measurableTasks}
            values={draft.wear}
            onSet={(taskId, value) =>
              s.setDraft((current) => {
                const wear = { ...current.wear }
                if (value == null) delete wear[taskId]
                else wear[taskId] = value
                return { ...current, wear }
              })
            }
            page={s.wearPage}
            pageSizes={wearPageSizes}
            onPageSizes={setWearPageSizes}
            input={wearInput}
            config={config}
            last={s.lastWear}
            vehicleStatus={vehicle.status}
          />
        )}

        {!showRecap && activeStep === 3 && (
          <Stack gap="md">
            <BinaryToggle
              label="Éclairage"
              value={draft.lightsOk}
              onChange={(value) => s.setDraft((current) => ({ ...current, lightsOk: value, lightsNotes: value ? '' : current.lightsNotes }))}
              okIcon={IconBulb}
              koIcon={IconBulbOff}
            />
            {draft.lightsOk === false && (
              <Textarea
                aria-label="Défaut constaté (optionnel)"
                placeholder="Quel défaut ? (optionnel)"
                value={draft.lightsNotes}
                onChange={(event) => s.setDraft((current) => ({ ...current, lightsNotes: event.currentTarget.value }))}
                minRows={2}
                autosize
              />
            )}
            {s.missingAnswer && <AnswerHint />}
          </Stack>
        )}

        {!showRecap && activeStep === 4 && (
          <Stack gap="md">
            <BinaryToggle
              label="Dégâts"
              value={s.damageChoice === null ? null : s.damageChoice === 'none'}
              onChange={(value) => s.setDamageChoice(value ? 'none' : 'report')}
              okLabel="Aucun"
              koLabel="À signaler"
              koIcon={IconAlertTriangle}
            />
            {s.damageChoice === 'report' && (
              <DamageList items={s.damages} onChange={s.setDamages} invalidIndex={s.invalidDamageIndex} />
            )}
            {s.missingAnswer && <AnswerHint />}
          </Stack>
        )}

        {!showRecap && activeStep === 5 && (
          <Stack gap="md">
            <BinaryToggle
              label="Essai routier"
              value={draft.roadTestDone}
              onChange={(value) => s.setDraft((current) => ({ ...current, roadTestDone: value }))}
              okLabel="Réalisé"
              koLabel="Non réalisé"
              okIcon={IconRoad}
            />
            {draft.roadTestDone === true && (
              <Textarea
                aria-label="Observations (optionnel)"
                placeholder="Observations (optionnel)…"
                value={draft.roadTestNotes}
                onChange={(event) => s.setDraft((current) => ({ ...current, roadTestNotes: event.currentTarget.value }))}
                minRows={2}
                autosize
              />
            )}
            {s.missingAnswer && <AnswerHint />}
          </Stack>
        )}

        {!showRecap && activeStep === LAST_STEP && (
          <PlannedOpsStep
            vehicle={vehicle}
            tasks={s.plannedTasks}
            isMutating={s.isBusy}
            onAdd={s.addPlanned}
            onChange={s.updatePlanned}
            onRemove={(localId) => void s.removePlanned(localId)}
            offlineCatalog={s.catalog}
          />
        )}
      </InterventionStepperShell>

      {toastVisible && s.resumedFromStep != null && (
        <Paper
          role="status"
          bg="gray.8"
          c="white"
          radius="md"
          p="sm"
          shadow="md"
          style={{ position: 'fixed', left: 16, right: 16, bottom: 'calc(96px + env(safe-area-inset-bottom))', zIndex: 300 }}
        >
          <Group gap={10} wrap="nowrap">
            <IconCloudCheck size={19} color="var(--mantine-color-teal-5)" aria-hidden />
            <Text fz={13.5}>Fiche reprise à l&apos;étape {s.resumedFromStep}</Text>
          </Group>
        </Paper>
      )}

      <SheetExitDialogs
        exit={exit}
        kind="inspection"
        imat={vehicle.imat}
        content={{ damages: s.damageChoice === 'none' ? [] : s.damages, operations: s.plannedTasks }}
      />
    </>
  )
}

export default InspectionStepper
