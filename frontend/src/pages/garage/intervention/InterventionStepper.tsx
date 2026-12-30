import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { useGo, useList } from '@refinedev/core'
import { Button, Center, Loader, Stack, Text } from '@mantine/core'
import {
  IconArrowRight,
  IconCalendar,
  IconCalendarTime,
  IconListCheck,
  IconGauge,
  IconRefresh,
  IconTool,
  IconTrash,
} from '@tabler/icons-react'
import dayjs from 'dayjs'
import { useStepperView } from '../../../hooks/garage/useStepperView'
import { useInterventionStepper } from '../../../hooks/garage/useInterventionStepper'
import { StepMileage } from '../../../components/garage/stepper/StepMileage'
import { StepTasksDone } from '../../../components/garage/stepper/StepTasksDone'
import { StepTasksPlanned } from '../../../components/garage/stepper/StepTasksPlanned'
import { StepDatesValidate } from '../../../components/garage/stepper/StepDatesValidate'
import { InterventionStepperShell } from '../../../components/garage/stepper/InterventionStepperShell'
import { InterventionSidePanel } from '../../../components/garage/stepper/InterventionSidePanel'
import { SaveButton } from '../../../components/SaveButton'
import { InterventionShow } from './InterventionShow'
import { MileageEntry, PatchInterventionPayload } from '../../../types/garage'
import { useSheetExit } from '../../../hooks/garage/useSheetExit'
import { closeMaintenanceConfirmation, isMaintenanceConfirmationOpen } from '../../../hooks/garage/useBlockingPanel'
import { SheetExitDialogs } from '../../../components/garage/start/SheetExitDialogs'
import { SheetGone } from '../../../components/garage/start/SheetGone'
import { NeedsNetwork } from '../../../components/network/NeedsNetwork'

// Même découpage 5 étapes sur mobile et desktop (cf. story 2.8 + revue mobile/desktop) : "Récapitulatif"
// est une sous-vue locale de l'étape modèle 3 (cf. `recapView` ci-dessous) — le modèle persisté
// (current_step) reste sur 4 étapes.
const STEP_LABELS = ['Kilométrage', 'Tâches réalisées', 'À prévoir', 'Dates', 'Récapitulatif']
const STEP_ICONS = [IconGauge, IconTool, IconCalendar, IconCalendarTime, IconListCheck]

const InterventionStepper = () => {
  const { id } = useParams<{ id: string }>()
  const sheetId = Number(id)
  const go = useGo()
  const [isDeleting, setIsDeleting] = useState(false)
  const {
    sheet,
    vehicle,
    isLoading,
    waitingForNetwork,
    slowServer,
    retrySlow,
    notFound,
    loadFailed,
    reload,
    isMutating,
    isSavingStep,
    isValidating,
    doneTasks,
    plannedTasks,
    suggestions,
    maintenanceSummary,
    suggestionsState,
    history,
    catalogById,
    activeStep,
    goToStep,
    saveAll,
    addTask,
    updateTask,
    removeTask,
    validateSheet,
    stepError,
  } = useInterventionStepper(sheetId, { enabled: !isDeleting })

  const [mileage, setMileage] = useState<number | ''>('')
  const [startDate, setStartDate] = useState<Date | null>(null)
  const [endDate, setEndDate] = useState<Date | null>(null)
  const [maxReachedStep, setMaxReachedStep] = useState(activeStep)
  // Sous-vue locale de l'étape modèle 3 (Dates/Récapitulatif) — `current_step` persisté
  // ne dépasse jamais 4 (cf. commentaire STEP_LABELS ci-dessus)
  const { viewStep, setRecapView } = useStepperView(activeStep, 3)

  // Préremplissage des champs à partir de la fiche chargée (une fois).
  // La date de départ est par défaut la date de création de la fiche.
  useEffect(() => {
    if (!sheet) return
    setMileage(sheet.start_mileage ?? '')
    setStartDate(dayjs(sheet.start_date ?? sheet.created_at).toDate())
    setEndDate(sheet.end_date ? dayjs(sheet.end_date).toDate() : null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheet?.id])

  useEffect(() => {
    setMaxReachedStep((prev) => Math.max(prev, activeStep))
  }, [activeStep])

  // Dernier relevé du véhicule (le modèle est trié par -date, -id) : si sa date est postérieure
  // à la date de début, le relevé créé à la validation ne mettra pas à jour Vehicle.kilometer.
  const { data: latestMileageData } = useList<MileageEntry>({
    resource: `garage/mileage/${vehicle?.id}`,
    pagination: { pageSize: 1 },
    queryOptions: { enabled: !!vehicle },
  })
  const latestMileageEntry = latestMileageData?.data[0]
  const moreRecentEntry =
    latestMileageEntry && startDate && dayjs(latestMileageEntry.date).isAfter(startDate, 'day')
      ? latestMileageEntry
      : null

  // « Garder pour plus tard » : les champs de la fiche modifiés à l'écran, s'ils sont remplis
  const unsavedSheetValues = () => {
    const values: PatchInterventionPayload = {}
    if (!sheet) return values
    const day = (date: Date | null) => (date ? dayjs(date).format('YYYY-MM-DD') : null)
    const start = day(startDate)
    if (mileage !== '' && mileage !== sheet.start_mileage) values.start_mileage = Number(mileage)
    if (start && start !== dayjs(sheet.start_date ?? sheet.created_at).format('YYYY-MM-DD')) values.start_date = start
    if (day(endDate) !== (sheet.end_date ?? null)) values.end_date = day(endDate)
    return values
  }

  const isBusy = isSavingStep || isMutating
  const exit = useSheetExit({
    kind: 'intervention',
    sheetId,
    sheet,
    editing: sheet?.status === 'open',
    isBusy: isBusy || isValidating,
    canGoBack: viewStep > 0,
    // Bouton retour du téléphone : l'étape précédente, pas la sortie de la fiche (revue de Simon, 22/12)
    goBack: () => {
      // Avertissement d'entretien ouvert : le retour le ferme (« Modifier la saisie »), l'étape ne bouge pas sous la modale
      if (isMaintenanceConfirmationOpen()) {
        closeMaintenanceConfirmation()
        return
      }
      if (isBusy || isValidating) return
      if (viewStep === 4) setRecapView(false)
      else void goToStep(activeStep - 1)
    },
    save: async () => {
      const result = await saveAll(unsavedSheetValues())
      if (result === 'invalid') setRecapView(false) // l'erreur se corrige à son étape
      return result
    },
    reload,
    isDeleting,
    setIsDeleting,
  })

  if (notFound) return <SheetGone kind="intervention" onHome={() => go({ to: '/garage' })} />

  // Serveur lent ou injoignable, réseau présent : jamais la fiche du cache, jamais un rond sans fin (story 6.2)
  if (slowServer) return <NeedsNetwork slow onRetry={retrySlow} />

  if (loadFailed) {
    return (
      <Stack align="center" gap="md" p="lg" ta="center">
        <Text>Impossible de charger la fiche d&apos;intervention. Vérifiez la connexion.</Text>
        <Button mih={48} leftSection={<IconRefresh size={18} />} onClick={reload}>Réessayer</Button>
        <Button mih={48} variant="default" onClick={() => go({ to: '/garage' })}>Retour au garage</Button>
      </Stack>
    )
  }

  if (isLoading || !sheet || !vehicle) {
    if (waitingForNetwork) return <NeedsNetwork slow={waitingForNetwork === 'slow'} />
    return (
      <Center h="60vh">
        <Loader />
      </Center>
    )
  }

  if (sheet.status === 'validated') {
    return <InterventionShow sheetId={sheetId} />
  }

  const mileageInvalid = mileage === '' || mileage < 0 || !startDate

  // Bouton « Suivant » de l'étape Kilométrage et touche « Suivant » du clavier (même garde)
  const submitMileage = () => {
    if (mileageInvalid || isBusy) return
    void goToStep(1, { start_mileage: Number(mileage), start_date: dayjs(startDate).format('YYYY-MM-DD') })
  }

  const validateWithDates = () =>
    validateSheet({
      start_date: dayjs(startDate).format('YYYY-MM-DD'),
      // `null` seulement pour effacer une date déjà enregistrée par « Garder »
      end_date: endDate ? dayjs(endDate).format('YYYY-MM-DD') : sheet.end_date ? null : undefined,
    })

  const footer = (
    <>
      {viewStep > 0 ? (
        <Button
          variant="default"
          style={{ minHeight: 48 }}
          disabled={isBusy || isValidating}
          onClick={() => (viewStep === 4 ? setRecapView(false) : goToStep(activeStep - 1))}
        >
          Retour
        </Button>
      ) : exit.canDelete ? (
        <Button
          variant="default"
          c="red.8"
          mih={48}
          leftSection={<IconTrash size={18} />}
          disabled={isBusy || isValidating}
          onClick={exit.askDelete}
        >
          Supprimer
        </Button>
      ) : (
        <span />
      )}

      {viewStep === 0 && (
        <Button
          style={{ minHeight: 48 }}
          rightSection={<IconArrowRight size={16} />}
          disabled={mileageInvalid || isBusy}
          loading={isBusy}
          onClick={submitMileage}
        >
          Suivant
        </Button>
      )}
      {(viewStep === 1 || viewStep === 2) && (
        <Button
          style={{ minHeight: 48 }}
          rightSection={<IconArrowRight size={16} />}
          disabled={isBusy}
          loading={isBusy}
          onClick={() => goToStep(activeStep + 1)}
        >
          Suivant
        </Button>
      )}
      {viewStep === 3 && (
        <Button
          style={{ minHeight: 48 }}
          rightSection={<IconArrowRight size={16} />}
          disabled={isBusy}
          loading={isBusy}
          onClick={() => setRecapView(true)}
        >
          Vérifier
        </Button>
      )}
      {viewStep === 4 && (
        <SaveButton
          disabled={!startDate || isBusy || isValidating}
          loading={isBusy || isValidating}
          onClick={validateWithDates}
        >
          Valider l&apos;intervention
        </SaveButton>
      )}
    </>
  )

  const sidePanel = (
    <InterventionSidePanel
      vehicle={vehicle}
      plannedTasks={plannedTasks}
      suggestions={suggestions}
      history={history}
      catalogById={catalogById}
      activeStep={viewStep}
    />
  )

  return (
    <>
      <InterventionStepperShell
        title="Fiche d'intervention"
        subtitle={<>{vehicle.brand} {vehicle.modele} · <Text component="span" ff="monospace" inherit className="sentry-mask">{vehicle.imat}</Text></>}
        onClose={exit.close}
        stepError={stepError}
        stepLabels={STEP_LABELS}
        stepIcons={STEP_ICONS}
        activeStep={viewStep}
        onStepClick={(step) => {
          if (isSavingStep || isMutating) return
          if (activeStep === 0 && mileageInvalid) return
          if (step === 4) {
            if (maxReachedStep < 3) return
            setRecapView(true)
            if (activeStep !== 3) goToStep(3)
            return
          }
          if (step > maxReachedStep) return
          setRecapView(false)
          if (step !== activeStep) goToStep(step)
        }}
        isStepLoading={(step) => step === viewStep && isSavingStep}
        footer={footer}
        sidePanel={sidePanel}
      >
        {viewStep === 0 && (
          <StepMileage
            vehicle={vehicle}
            value={mileage}
            onChange={setMileage}
            startDate={startDate}
            onStartDate={setStartDate}
            moreRecentEntry={moreRecentEntry}
            onSubmit={submitMileage}
          />
        )}

        {viewStep === 1 && (
          <StepTasksDone
            vehicle={vehicle}
            tasks={doneTasks}
            suggestionBlock={maintenanceSummary ? { suggestions, maintenanceSummary, catalogById } : undefined}
            suggestionsState={suggestionsState}
            onAddTask={(task) => addTask(task, 'done')}
            onUpdateTask={(task) => updateTask(task.localId, task, 'done')}
            onRemoveTask={(localId) => removeTask(localId, 'done')}
            isMutating={isMutating}
          />
        )}

        {viewStep === 2 && (
          <StepTasksPlanned
            vehicle={vehicle}
            tasks={plannedTasks}
            onAddTask={(task) => addTask(task, 'planned')}
            onUpdateTask={(task) => updateTask(task.localId, task, 'planned')}
            onRemoveTask={(localId) => removeTask(localId, 'planned')}
            isMutating={isMutating}
          />
        )}

        {viewStep === 3 && (
          <StepDatesValidate
            startDate={startDate}
            endDate={endDate}
            onStartDate={setStartDate}
            onEndDate={setEndDate}
            vehicleImat={vehicle.imat}
            startMileage={sheet.start_mileage ?? (mileage === '' ? null : mileage)}
            doneTasks={doneTasks}
            plannedTasks={plannedTasks}
            mode="dates"
            moreRecentEntry={moreRecentEntry}
          />
        )}

        {viewStep === 4 && (
          <StepDatesValidate
            startDate={startDate}
            endDate={endDate}
            onStartDate={setStartDate}
            onEndDate={setEndDate}
            vehicleImat={vehicle.imat}
            startMileage={sheet.start_mileage ?? (mileage === '' ? null : mileage)}
            doneTasks={doneTasks}
            plannedTasks={plannedTasks}
            mode="recap"
            moreRecentEntry={moreRecentEntry}
          />
        )}
      </InterventionStepperShell>

      <SheetExitDialogs
        exit={exit}
        kind="intervention"
        imat={vehicle.imat}
        content={{ tasks: [...doneTasks, ...plannedTasks] }}
      />
    </>
  )
}

export default InterventionStepper
