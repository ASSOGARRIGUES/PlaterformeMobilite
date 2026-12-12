import { ReactNode, useState } from 'react'
import { useParams } from 'react-router-dom'
import { useGo, useOne, useShow } from '@refinedev/core'
import {
  ActionIcon, Alert, Badge, Box, Button, Center, Code, Group, Image, Loader, Paper, SimpleGrid, Stack, Text, ThemeIcon, Title,
  UnstyledButton, useMantineTheme,
} from '@mantine/core'
import { useMediaQuery } from '@mantine/hooks'
import {
  IconAlertTriangle, IconArrowLeft, IconChevronRight, IconCircleCheck, IconCornerDownRight, IconFileTypePdf,
  IconListCheck, IconPencil, IconRotateClockwise2,
} from '@tabler/icons-react'
import { ErrorComponent } from '../../../components/ErrorComponent'
import { ScanViewer } from '../../../components/garage/technicalControl/ScanViewer'
import {
  defectSeverityLabelMap, humanizeNumber, technicalControlResultCodeMap, technicalControlResultColorMap, technicalControlResultLabelMap,
} from '../../../constants'
import { SEVERITY_ICON } from '../../../components/garage/technicalControl/technicalControlIcons'
import {
  SEVERITY_COLOR, ctDate, ctTitle, formatBytes, platesDiffer, sortDefectsBySeverity, technicalControlRoute,
} from '../../../components/garage/technicalControl/technicalControlUtils'
import { TechnicalControl } from '../../../types/garage'
import { Vehicle } from '../../../types/vehicle'
import { DefectSeverityEnum, TechnicalControlResultEnum } from '../../../types/schema.d'
import { useReturnTo } from '../../../hooks/useReturnTo'

const RESULT_HINT: Record<TechnicalControlResultEnum, string> = {
  [TechnicalControlResultEnum.favorable]: 'Aucune défaillance majeure ni critique',
  [TechnicalControlResultEnum.major_defects]: 'Contre-visite dans les 2 mois, le véhicule peut rouler',
  [TechnicalControlResultEnum.critical_defects]: 'Interdit de circuler dès le lendemain du contrôle',
}

const authorName = (control: TechnicalControl) => `${control.created_by.first_name} ${control.created_by.last_name}`.trim()

/** Détail d'un contrôle technique (`/vehicle/:id/technical-control/:ctId`, AC 2 bis, maquette F). */
const TechnicalControlShow = () => {
  const { id: vehicleId, ctId } = useParams<{ id: string; ctId: string }>()
  const theme = useMantineTheme()
  const isMobile = !!useMediaQuery(`(max-width: ${theme.breakpoints.sm})`, false, { getInitialValueInEffect: false })
  const go = useGo()
  const returnTo = useReturnTo()
  const { queryResult } = useShow<TechnicalControl>({ resource: 'garage/technical-control', id: ctId })
  const { data: vehicleData } = useOne<Vehicle>({ resource: 'vehicle', id: vehicleId, queryOptions: { enabled: !!vehicleId } })
  const control = queryResult.data?.data
  const vehicle = vehicleData?.data

  const wrongVehicle = !!control && String(control.vehicle) !== vehicleId
  if (queryResult.error?.statusCode === 403) {
    return <ErrorComponent errorMessage="Vous n'avez pas la permission de voir ce contrôle technique" />
  }
  if (queryResult.error?.statusCode === 404 || wrongVehicle) {
    return <ErrorComponent errorMessage="Le contrôle technique n'existe pas ou n'est pas accessible" />
  }
  if (!control) {
    return queryResult.isError ? (
      <Stack align="center" gap="md" p="lg" ta="center">
        <Text>Impossible de charger le contrôle technique.</Text>
        <Button mih={48} onClick={() => void queryResult.refetch()}>Réessayer</Button>
      </Stack>
    ) : <Center h="60vh"><Loader /></Center>
  }

  const back = () => returnTo(`/vehicle/${vehicleId}?tab=technical-controls`)
  const edit = () => go({ to: `${technicalControlRoute(Number(vehicleId), control.id)}/edit` })
  const openOther = (otherId: number) => go({ to: technicalControlRoute(Number(vehicleId), otherId) })
  const vehicleLine = vehicle ? (
    <>{vehicle.brand} {vehicle.modele} · <Text component="span" ff="monospace" fz={12.5} className="sentry-mask">{vehicle.imat}</Text></>
  ) : null
  const editButton = control.can_edit ? (
    <Button variant="outline" color="cyan" mih={isMobile ? 48 : undefined} leftSection={<IconPencil size={18} />} onClick={edit}>Modifier</Button>
  ) : null

  const header = isMobile ? (
    <Stack gap={4} bg="white" p="xs" pb="sm" style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}>
      <Group gap={2} wrap="nowrap">
        <ActionIcon variant="subtle" size={48} ml={-8} aria-label="Retour à l'onglet CT" onClick={back}><IconArrowLeft size={22} /></ActionIcon>
        <Title order={2} fz={19}>{ctTitle(control)}</Title>
      </Group>
      <Group gap={10} wrap="nowrap" align="center">
        <Stack gap={1} style={{ flex: 1, minWidth: 0 }}>
          <Text fz={13} c="dimmed">{vehicleLine}</Text>
          <Text fz={13} c="dimmed">Saisi par {authorName(control)}</Text>
        </Stack>
        {editButton}
      </Group>
    </Stack>
  ) : (
    <Paper shadow="sm" p="md">
      <Group gap="sm" wrap="nowrap">
        <ActionIcon variant="subtle" size={44} aria-label="Retour au véhicule" onClick={back}><IconArrowLeft size={22} /></ActionIcon>
        <Box style={{ flex: 1 }}>
          <Title order={1} fz={22}>{ctTitle(control)}</Title>
          <Text fz={13} c="dimmed">{vehicleLine}{vehicleLine ? ' · ' : ''}saisi par {authorName(control)}</Text>
        </Box>
        {editButton}
      </Group>
    </Paper>
  )

  const result = <ResultSection control={control} onOpen={openOther} />
  const defects = <DefectsSection control={control} onSignalements={() => go({ to: `${technicalControlRoute(Number(vehicleId), control.id)}/signalements` })} />
  const report = <ReportSection control={control} vehicleImat={vehicle?.imat} />

  if (isMobile) {
    return (
      <Stack gap="sm" style={{ minWidth: 0 }}>
        {header}
        <Stack gap="sm" p="xs">{result}{defects}{report}</Stack>
      </Stack>
    )
  }
  return (
    <Stack gap="md">
      {header}
      <Box style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 340px', gap: 14, alignItems: 'start' }}>
        <Stack gap="sm">{result}{defects}</Stack>
        <Stack gap="sm">{report}</Stack>
      </Box>
    </Stack>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Paper component="section" withBorder radius="md" p="sm" aria-label={title}>
      <Stack gap="sm">
        <Title order={3} size="h5">{title}</Title>
        {children}
      </Stack>
    </Paper>
  )
}

function LinkRow({ icon, children, onClick }: { icon: ReactNode; children: ReactNode; onClick: () => void }) {
  return (
    <UnstyledButton onClick={onClick} mih={48} px="sm" py={6}
      style={{ border: '1px solid var(--mantine-color-default-border)', borderRadius: 8, background: 'white' }}>
      <Group gap={8} wrap="nowrap">
        {icon}
        <Text fz={13.5} style={{ flex: 1 }}>{children}</Text>
        <IconChevronRight size={18} color="var(--mantine-color-gray-5)" aria-hidden />
      </Group>
    </UnstyledButton>
  )
}

function ResultSection({ control, onOpen }: { control: TechnicalControl; onOpen: (id: number) => void }) {
  const { original, counter_visit: follow } = control
  const color = technicalControlResultColorMap[control.result]
  const validity = control.result === TechnicalControlResultEnum.favorable
    ? { label: "Valide jusqu'au", value: ctDate(control.expiry_date) }
    : control.result === TechnicalControlResultEnum.major_defects
      ? { label: 'Contre-visite avant le', value: ctDate(control.expiry_date) }
      : { label: 'Validité', value: 'limitée au jour du contrôle' }
  return (
    <Paper component="section" aria-label="Résultat" withBorder radius="md" p="sm" style={{ borderLeft: `4px solid var(--mantine-color-${color}-6)` }}>
      <Stack gap="sm">
        <Group gap={12} wrap="nowrap">
          <ThemeIcon size={40} radius="md" variant="light" color={color}>
            <Text ff="monospace" fw={800} fz={18}>{technicalControlResultCodeMap[control.result]}</Text>
          </ThemeIcon>
          <Box>
            <Text fw={800} fz={15}>{technicalControlResultLabelMap[control.result]}</Text>
            <Text fz={13} c="dimmed">{RESULT_HINT[control.result]}</Text>
          </Box>
        </Group>
        <SimpleGrid cols={2} spacing="sm">
          <Box>
            <Text fz={12} c="dimmed">{validity.label}</Text>
            <Text fz={14} fw={700}>{validity.value}</Text>
            {control.expiry_date_source === 'read' && (
              <Group gap={4} c="dimmed"><IconPencil size={13} aria-hidden /><Text fz={12}>saisie à la main</Text></Group>
            )}
          </Box>
          <Box>
            <Text fz={12} c="dimmed">Kilométrage relevé</Text>
            <Text fz={14} fw={700} ff="monospace">{humanizeNumber(control.mileage)} km</Text>
          </Box>
        </SimpleGrid>
        {original && (
          <LinkRow icon={<IconCornerDownRight size={18} color="var(--mantine-color-cyan-8)" aria-hidden />} onClick={() => onOpen(original.id)}>
            Contre-visite du <b>CT du {ctDate(original.date)}</b> ({technicalControlResultCodeMap[original.result]}).
            {control.result === TechnicalControlResultEnum.favorable ? ' La validité part de cette date.' : ''}
          </LinkRow>
        )}
        {follow && (
          <LinkRow
            icon={follow.result === TechnicalControlResultEnum.favorable
              ? <IconCircleCheck size={18} color="var(--mantine-color-teal-7)" aria-hidden />
              : <IconRotateClockwise2 size={18} color="var(--mantine-color-orange-7)" aria-hidden />}
            onClick={() => onOpen(follow.id)}
          >
            Contre-visite faite le <b>{ctDate(follow.date)}</b> : {technicalControlResultLabelMap[follow.result].toLowerCase()}.
          </LinkRow>
        )}
      </Stack>
    </Paper>
  )
}

function DefectsSection({ control, onSignalements }: { control: TechnicalControl; onSignalements: () => void }) {
  const defects = sortDefectsBySeverity(control.defects)
  const signalable = control.can_edit && defects.some((d) => d.severity !== DefectSeverityEnum.minor)
  return (
    <Section title={`Défaillances${defects.length ? ` (${defects.length})` : ''}`}>
      {defects.length ? (
        <Stack gap={8} component="ul" m={0} p={0} style={{ listStyle: 'none' }}>
          {defects.map((defect) => {
            const Icon = SEVERITY_ICON[defect.severity]
            return (
              <Group key={defect.id} component="li" gap={8} wrap="nowrap" align="flex-start">
                <Badge variant="light" color={SEVERITY_COLOR[defect.severity]} leftSection={<Icon size={13} aria-hidden />} style={{ flexShrink: 0 }}>
                  {defectSeverityLabelMap[defect.severity]}
                </Badge>
                <Box style={{ flex: 1 }}>
                  <Text fz={14}>{defect.label}</Text>
                  {(defect.signalements ?? []).length > 0 && (
                    // Story 4.2 : signalements « à prévoir » issus de la défaillance (onglet Entretien), un par tâche
                    <Group gap={4} mt={4}>
                      {(defect.signalements ?? []).map((sig) => (
                        <Badge key={sig.id} size="sm" variant="outline" color={sig.dismissed_at ? 'gray' : 'orange'} tt="none">
                          {sig.dismissed_at ? 'Signalement écarté' : 'Signalement'} · {sig.catalog_task_name || sig.name}
                        </Badge>
                      ))}
                    </Group>
                  )}
                </Box>
                {defect.code && <Code>{defect.code}</Code>}
              </Group>
            )
          })}
        </Stack>
      ) : (
        <Group gap={6} c="teal.8"><IconCircleCheck size={18} aria-hidden /><Text fz={14}>Aucune défaillance relevée.</Text></Group>
      )}
      {signalable && (
        // Étape « suivi d'entretien » (revue epic 4) : ajouter ou retirer des signalements après coup
        <Button variant="default" mih={44} leftSection={<IconListCheck size={18} />} style={{ alignSelf: 'flex-start' }} onClick={onSignalements}>
          Gérer les signalements
        </Button>
      )}
    </Section>
  )
}

function ReportSection({ control, vehicleImat }: { control: TechnicalControl; vehicleImat: string | undefined }) {
  const isPdf = control.scan.kind === 'pdf'
  const [viewing, setViewing] = useState(false)
  const rows: [string, ReactNode][] = [
    ['Centre', control.center || <Text component="span" c="dimmed" inherit>non renseigné</Text>],
    ['N° de PV', control.report_number ? <Text component="span" ff="monospace" inherit>{control.report_number}</Text> : <Text component="span" c="dimmed" inherit>non renseigné</Text>],
    ['Immatriculation lue', control.plate_read
      ? <Text component="span" ff="monospace" className="sentry-mask" inherit>{control.plate_read}</Text>
      : <Text component="span" c="dimmed" inherit>non renseignée</Text>],
  ]
  return (
    <Section title="Procès-verbal">
      <UnstyledButton onClick={() => setViewing(true)} aria-label="Afficher le PV">
        <Group gap={12} wrap="nowrap">
          {isPdf ? (
            <ThemeIcon size={72} radius="md" variant="light" color="red"><IconFileTypePdf size={34} aria-hidden /></ThemeIcon>
          ) : (
            <Image src={control.scan.url} alt="Photo du procès-verbal" w={72} h={92} radius="md" fit="cover" />
          )}
          <Box style={{ minWidth: 0 }}>
            <Text fz={14} fw={700}>{isPdf ? 'PV (PDF)' : 'Photo du PV'}</Text>
            <Text fz={12.5} c="dimmed">{formatBytes(control.scan.size)}</Text>
            <Text fz={12.5} c="cyan.8" fw={600}>Afficher</Text>
          </Box>
        </Group>
      </UnstyledButton>
      {viewing && <ScanViewer url={control.scan.url} kind={control.scan.kind} onClose={() => setViewing(false)} />}
      <Stack gap={8}>
        {rows.map(([label, value]) => (
          <Box key={label}>
            <Text fz={12} c="dimmed">{label}</Text>
            <Text fz={13.5} fw={600}>{value}</Text>
          </Box>
        ))}
      </Stack>
      {vehicleImat && platesDiffer(control.plate_read, vehicleImat) && (
        <Alert color="orange" variant="light" icon={<IconAlertTriangle size={18} />}>
          Ne correspond pas à l'immatriculation du véhicule (<Text component="span" ff="monospace" fw={700} inherit className="sentry-mask">{vehicleImat}</Text>).
        </Alert>
      )}
    </Section>
  )
}

export default TechnicalControlShow
