import { Alert, Button, Group, Loader, Progress, Stack, Text } from '@mantine/core'
import { IconAlertTriangle, IconCircleCheck, IconHandStop, IconInfoCircle } from '@tabler/icons-react'
import type { PvWarning } from './pvParser'
import type { PvReaderState } from '../../../hooks/garage/usePvReader'

const STEP_LABEL: Record<string, string> = {
  loading: 'Préparation du lecteur…',
  text: 'Lecture du texte du PDF…',
  ocr: 'Reconnaissance du texte sur l’image…',
}

const WARNING_LABEL: Record<PvWarning, string> = {
  voluntary: 'Ce document est un contrôle volontaire, pas un contrôle technique réglementaire.',
  heavy_vehicle: 'Ce PV concerne un poids lourd : vérifiez que c’est le bon document.',
  old_format: 'PV d’avant le 20/05/2018 : les gravités mineure / majeure / critique n’y figurent pas.',
  not_a_report: 'Ce document ne ressemble pas à un procès-verbal de contrôle technique.',
}

/**
 * Bandeau de lecture du PV sous le scan (story 4.2) : maquette E1 (lecture en cours), puis résumé, échec ou
 * avertissements (états non maquettés, à revoir avec la maquette).
 */
export function PvReadingBanner({ state, filled, toCheck, onCancel }: {
  state: Pick<PvReaderState, 'status' | 'step' | 'progress' | 'reading'>
  filled: number
  toCheck: number
  onCancel: () => void
}) {
  const warnings = state.reading?.warnings ?? []
  const warningList = warnings.length > 0 && (
    <Stack gap={2} mt={4}>{warnings.map((w) => <Text key={w} fz={13}>• {WARNING_LABEL[w]}</Text>)}</Stack>
  )

  if (state.status === 'reading') {
    const ocr = state.step === 'ocr'
    return (
      <Alert color="blue" variant="light" icon={<Loader size={18} />} role="status" aria-live="polite" title="Lecture du PV en cours…">
        <Stack gap={6}>
          <Text fz={13}>{STEP_LABEL[state.step ?? 'loading']}{ocr ? ` ${Math.round(state.progress * 100)} %` : ''}</Text>
          {ocr && <Progress value={state.progress * 100} size="sm" aria-label="Progression de la lecture" />}
          <Text fz={12.5} c="dimmed">Vous pouvez déjà remplir les champs : vos saisies ne seront pas remplacées.</Text>
          <Group>
            <Button variant="subtle" size="compact-sm" mih={44} leftSection={<IconHandStop size={16} />} onClick={onCancel}>Saisir à la main</Button>
          </Group>
        </Stack>
      </Alert>
    )
  }
  if (state.status === 'done') {
    return (
      <Alert color={warnings.length ? 'orange' : 'teal'} variant="light" icon={warnings.length ? <IconAlertTriangle size={18} /> : <IconCircleCheck size={18} />} role="status">
        <Text fz={13.5} fw={700}>
          {filled === 0
            ? 'PV lu : les champs étaient déjà remplis, rien n’a été remplacé.'
            : `PV lu : ${filled} champ${filled > 1 ? 's' : ''} rempli${filled > 1 ? 's' : ''}${toCheck ? `, ${toCheck} à vérifier` : ''}.`}
        </Text>
        <Text fz={13}>Relisez le formulaire avant d’enregistrer : rien n’est enregistré sans votre confirmation.</Text>
        {warningList}
      </Alert>
    )
  }
  if (state.status === 'failed') {
    return (
      <Alert color="orange" variant="light" icon={<IconAlertTriangle size={18} />} role="alert">
        <Text fz={13.5} fw={700}>Le PV n’a pas pu être lu automatiquement.</Text>
        <Text fz={13}>Saisissez les informations à la main. Le scan est bien conservé.</Text>
        {warningList}
      </Alert>
    )
  }
  if (state.status === 'unsupported') {
    return (
      <Alert color="gray" variant="light" icon={<IconInfoCircle size={18} />}>
        Lecture automatique indisponible pour ce document : saisissez les champs.
      </Alert>
    )
  }
  return null
}
