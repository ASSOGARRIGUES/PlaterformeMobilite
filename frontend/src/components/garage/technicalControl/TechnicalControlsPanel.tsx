import { ReactNode } from 'react'
import { Badge, Box, Button, Group, Paper, Skeleton, Stack, Text, ThemeIcon, useMantineTheme } from '@mantine/core'
import { useMediaQuery } from '@mantine/hooks'
import { useGo, useList } from '@refinedev/core'
import {
  IconCertificate, IconCertificateOff, IconCircleCheck, IconCloudX, IconCornerDownRight, IconEye, IconPencil, IconPlus, IconRefresh,
  IconRotateClockwise2,
} from '@tabler/icons-react'
import { DataTable, DataTableColumn } from 'mantine-datatable'
import { humanizeNumber, technicalControlResultCodeMap, technicalControlResultColorMap, technicalControlResultLabelMap } from '../../../constants'
import useAccessControl from '../../../hooks/useAccessControl'
import { TechnicalControl, VehicleTechnicalControl } from '../../../types/garage'
import { TechnicalControlKindEnum } from '../../../types/schema.d'
import { CT_ICONS, RESULT_ICON, SEVERITY_ICON } from './technicalControlIcons'
import {
  SEVERITY_COLOR, SEVERITY_ORDER, SEVERITY_WORDS, ctDate, ctStatusDisplay, defectCountsLabel, groupCounterVisits,
  technicalControlCreateRoute, technicalControlRoute,
} from './technicalControlUtils'
import { OfflineListNote } from '../../network/OfflineListNote'


/** Compteurs de défaillances par gravité (couleur, icône et texte, jamais la couleur seule). */
export function DefectCounts({ counts }: { counts: TechnicalControl['defect_counts'] }) {
  const present = SEVERITY_ORDER.filter((severity) => counts[severity] > 0)
  if (!present.length) {
    return <Badge variant="light" color="teal" size="sm" leftSection={<IconCircleCheck size={13} aria-hidden />}>Aucune défaillance</Badge>
  }
  return (
    <Group gap={6} aria-label={defectCountsLabel(counts)}>
      {present.map((severity) => {
        const Icon = SEVERITY_ICON[severity]
        const n = counts[severity]
        return (
          <Badge key={severity} variant="light" color={SEVERITY_COLOR[severity]} size="sm" leftSection={<Icon size={13} aria-hidden />}>
            {n} {SEVERITY_WORDS[severity][n > 1 ? 1 : 0]}
          </Badge>
        )
      })}
    </Group>
  )
}

export function KindBadge({ kind }: { kind: TechnicalControl['kind'] }) {
  const counterVisit = kind === TechnicalControlKindEnum.counter_visit
  return <Badge variant="light" color={counterVisit ? 'brand' : 'gray'} size="sm">{counterVisit ? 'Contre-visite' : 'CT'}</Badge>
}

/**
 * Onglet « CT » de la fiche véhicule (story 4.1) : carte de statut (calculé par le backend) puis historique,
 * du plus récent au plus ancien, chaque contre-visite indentée sous son CT d'origine.
 * Mobile : lignes ; desktop : tableau, la ligne entière ouvre le détail.
 */
export function TechnicalControlsPanel({ vehicleId, summary }: { vehicleId: number; summary: VehicleTechnicalControl | null | undefined }) {
  const theme = useMantineTheme()
  const isMobile = useMediaQuery(`(max-width: ${theme.breakpoints.sm})`, false, { getInitialValueInEffect: false })
  const go = useGo()
  const { isAuthorized } = useAccessControl()
  const canAdd = !!isAuthorized('garage.add_technicalcontrol')

  const { data, isLoading, isError, fetchStatus, refetch } = useList<TechnicalControl>({
    resource: 'garage/technical-control',
    filters: [{ field: 'vehicle', operator: 'eq', value: vehicleId }],
    pagination: { current: 1, pageSize: 100 },
  })
  const controls = groupCounterVisits(data?.data ?? [])

  const open = (control: TechnicalControl) => go({ to: technicalControlRoute(vehicleId, control.id) })
  const edit = (control: TechnicalControl) => go({ to: `${technicalControlRoute(vehicleId, control.id)}/edit` })
  const add = () => go({ to: technicalControlCreateRoute(vehicleId) })
  const display = ctStatusDisplay(summary)
  // Contre-visite : CT d'origine présélectionné (le CT de référence, ou son CT d'origine s'il est lui-même une contre-visite)
  const reference = controls.find((control) => control.id === summary?.id)
  const counterVisit = () => go({ to: technicalControlCreateRoute(vehicleId, reference?.original?.id ?? summary?.id ?? undefined) })

  // Une actualisation ratée garde les données : l'erreur ne s'affiche que s'il n'y a rien à montrer (story 5.5)
  if (isError && !data) {
    return (
      <StateBlock icon={<IconCloudX size={30} aria-hidden />} tone="red" title="Impossible de charger les contrôles techniques">
        <div role="alert"><Text fz={13.5} c="dimmed">La connexion au serveur a échoué.</Text></div>
        <Button variant="outline" mih={48} leftSection={<IconRefresh size={18} />} onClick={() => void refetch()}>Réessayer</Button>
      </StateBlock>
    )
  }
  // Sans réseau et rien en cache : un message court, jamais un chargement sans fin (story 6.2)
  if (isLoading && fetchStatus === 'paused') return <OfflineListNote query={{ fetchStatus }} />
  if (isLoading) {
    return (
      <Stack gap={8} aria-busy="true" aria-label="Chargement des contrôles techniques">
        {[0, 1].map((i) => <Skeleton key={i} h={96} radius="md" />)}
      </Stack>
    )
  }
  if (!controls.length) {
    return (
      <StateBlock icon={<IconCertificateOff size={30} aria-hidden />} title="Aucun contrôle technique enregistré">
        {summary?.status === 'not_required' && <Text fz={13.5} c="dimmed">CT non requis pour ce type de véhicule.</Text>}
        {canAdd && (
          <Button mih={isMobile ? 48 : undefined} fullWidth={!!isMobile} leftSection={<IconPlus size={18} />} onClick={add}>Ajouter un CT</Button>
        )}
      </StateBlock>
    )
  }

  const addButton = canAdd ? (
    <Button variant={display.cta === 'counter_visit' ? 'outline' : 'filled'} fullWidth={isMobile} mih={isMobile ? 48 : undefined}
      leftSection={<IconPlus size={18} />} onClick={add}>
      Ajouter un CT
    </Button>
  ) : null

  return (
    <Stack gap="sm">
      <StatusCard summary={summary} isMobile={!!isMobile} canAdd={canAdd} onAdd={add} onCounterVisit={counterVisit} />
      {isMobile ? (
        <Stack gap={8} role="list">
          {display.cta !== 'add' && addButton}
          <HistoryHeading count={controls.length} />
          {controls.map((control) => (
            <ControlRow key={control.id} control={control} onOpen={() => open(control)} onEdit={() => edit(control)} />
          ))}
        </Stack>
      ) : (
        <>
          <Group justify="space-between">
            <HistoryHeading count={controls.length} />
            {display.cta !== 'add' && addButton}
          </Group>
          <DesktopTable controls={controls} onOpen={open} onEdit={edit} />
        </>
      )}
    </Stack>
  )
}

function HistoryHeading({ count }: { count: number }) {
  return (
    <Group gap={6} mt={4}>
      <Text fz={12.5} fw={800} tt="uppercase" c="dimmed" style={{ letterSpacing: '0.06em' }}>Historique</Text>
      <Badge variant="light" color="gray" size="sm" circle>{count}</Badge>
    </Group>
  )
}

function StateBlock({ icon, tone = 'gray', title, children }: { icon: ReactNode; tone?: string; title: string; children?: ReactNode }) {
  return (
    <Stack align="center" gap={8} p="xl" ta="center" style={{ border: '1px solid var(--mantine-color-default-border)', borderRadius: 12 }}>
      <ThemeIcon size={56} radius="md" variant="light" color={tone}>{icon}</ThemeIcon>
      <Text fw={800} fz={16}>{title}</Text>
      {children}
    </Stack>
  )
}

/** Carte de statut en tête d'onglet, même source que la ligne des Informations (AC 13). */
function StatusCard({ summary, isMobile, canAdd, onAdd, onCounterVisit }: {
  summary: VehicleTechnicalControl | null | undefined; isMobile: boolean; canAdd: boolean; onAdd: () => void; onCounterVisit: () => void
}) {
  if (!summary) return null
  const display = ctStatusDisplay(summary)
  const Icon = CT_ICONS[display.icon]
  const cta = canAdd && display.cta ? (
    display.cta === 'counter_visit'
      ? <Button size={isMobile ? 'md' : 'sm'} mih={isMobile ? 48 : undefined} fullWidth={isMobile} leftSection={<IconRotateClockwise2 size={18} />} onClick={onCounterVisit}>Enregistrer la contre-visite</Button>
      : <Button size={isMobile ? 'md' : 'sm'} mih={isMobile ? 48 : undefined} fullWidth={isMobile} leftSection={<IconCertificate size={18} />} onClick={onAdd}>Ajouter un CT</Button>
  ) : null
  const alert = display.color === 'orange' || display.color === 'red'
  return (
    <Paper withBorder radius="md" p="sm" bg={alert ? `${display.color}.0` : undefined}
      style={alert ? { borderColor: `var(--mantine-color-${display.color}-3)` } : undefined} role={alert ? 'status' : undefined}>
      <Group gap={12} wrap={isMobile ? 'wrap' : 'nowrap'} align="center">
        <ThemeIcon size={40} radius="md" variant={alert ? 'white' : 'light'} color={display.color}><Icon size={22} aria-hidden /></ThemeIcon>
        <Box style={{ flex: 1, minWidth: 0 }}>
          <Text fw={800} fz={15} c={alert ? `${display.color}.8` : undefined}>{display.title}</Text>
          {display.sub && <Text fz={13} c="dimmed">{display.sub}</Text>}
        </Box>
        {cta}
      </Group>
    </Paper>
  )
}

function ResultLine({ result, short = false }: { result: TechnicalControl['result']; short?: boolean }) {
  const label = technicalControlResultLabelMap[result]
  return (
    <Text fz={13.5} fw={700} c={`${technicalControlResultColorMap[result]}.8`}>
      <Text component="span" ff="monospace" fw={800} inherit>{technicalControlResultCodeMap[result]}</Text>
      {' · '}{short ? label.replace('Défavorable — ', '') : label}
    </Text>
  )
}

function ControlRow({ control, onOpen, onEdit }: { control: TechnicalControl; onOpen: () => void; onEdit: () => void }) {
  const Icon = RESULT_ICON[control.result]
  const counterVisit = control.kind === TechnicalControlKindEnum.counter_visit
  return (
    <Paper role="listitem" withBorder radius="md" p="sm" ml={counterVisit ? 18 : 0} pos="relative">
      {counterVisit && (
        // Trait qui relie la contre-visite à son CT d'origine, juste au-dessus (maquette : .ct-row.cv::before)
        <Box aria-hidden pos="absolute" left={-12} top={-8} bottom="50%" w={10}
          style={{ borderLeft: '2px solid var(--mantine-color-gray-4)', borderBottom: '2px solid var(--mantine-color-gray-4)', borderBottomLeftRadius: 8 }} />
      )}
      <Stack gap={10}>
        <Group gap={12} wrap="nowrap" align="flex-start">
          <ThemeIcon size={40} radius="md" variant="light" color={technicalControlResultColorMap[control.result]}><Icon size={22} aria-hidden /></ThemeIcon>
          <Stack gap={3} style={{ flex: 1, minWidth: 0 }}>
            <Group gap={6}><Text fz={15} fw={700}>{ctDate(control.date)}</Text><KindBadge kind={control.kind} /></Group>
            <ResultLine result={control.result} />
            <Text fz={12.5} c="dimmed">
              Validité : {ctDate(control.expiry_date)} · <Text component="span" ff="monospace" inherit>{humanizeNumber(control.mileage)} km</Text>
            </Text>
            {control.original && (
              <Group gap={5} c="dimmed" wrap="nowrap"><IconCornerDownRight size={14} color="var(--mantine-color-brand-filled)" aria-hidden style={{ flexShrink: 0 }} />
                <Text fz={12.5}>Contre-visite du CT du {ctDate(control.original.date)}</Text></Group>
            )}
          </Stack>
        </Group>
        <DefectCounts counts={control.defect_counts} />
        <Group gap={8} grow>
          <Button variant="default" mih={48} leftSection={<IconEye size={18} />} onClick={onOpen}>Voir le CT</Button>
          {control.can_edit && <Button variant="default" mih={48} leftSection={<IconPencil size={18} />} onClick={onEdit}>Modifier</Button>}
        </Group>
      </Stack>
    </Paper>
  )
}

function DesktopTable({ controls, onOpen, onEdit }: { controls: TechnicalControl[]; onOpen: (c: TechnicalControl) => void; onEdit: (c: TechnicalControl) => void }) {
  const theme = useMantineTheme()
  // Pas de défilement horizontal (revue epic 4) : « Modifier » disparaît d'abord (il est aussi sur la page du CT), puis
  // « Voir le CT » ; la ligne reste cliquable.
  const showEdit = useMediaQuery(`(min-width: ${theme.breakpoints.xl})`)
  const showOpen = useMediaQuery(`(min-width: ${theme.breakpoints.lg})`)
  const anyEdit = showEdit && controls.some((control) => control.can_edit)
  const columns: DataTableColumn<TechnicalControl>[] = [
    {
      accessor: 'date', title: 'Date', width: 140, render: (c) => c.original ? (
        // Contre-visite : indentée sous son CT d'origine
        <Group gap={6} pl={14} wrap="nowrap">
          <IconCornerDownRight size={16} color="var(--mantine-color-brand-filled)" aria-hidden style={{ flexShrink: 0 }} />
          <Text fw={700} fz={14}>{ctDate(c.date)}</Text>
        </Group>
      ) : <Text fw={700} fz={14}>{ctDate(c.date)}</Text>,
    },
    {
      accessor: 'kind', title: 'Type', width: 130, render: (c) => (
        <Stack gap={4}>
          <KindBadge kind={c.kind} />
          {c.original && <Group gap={4} c="dimmed"><IconCornerDownRight size={14} aria-hidden /><Text fz={12}>du {ctDate(c.original.date)}</Text></Group>}
        </Stack>
      ),
    },
    { accessor: 'result', title: 'Résultat', render: (c) => <ResultLine result={c.result} short /> },
    { accessor: 'expiry_date', title: 'Validité', width: 110, render: (c) => ctDate(c.expiry_date) },
    { accessor: 'mileage', title: 'Kilométrage', width: 120, render: (c) => <Text ff="monospace" fz={13}>{humanizeNumber(c.mileage)} km</Text> },
    { accessor: 'defects', title: 'Défaillances', render: (c) => <DefectCounts counts={c.defect_counts} /> },
    {
      accessor: 'actions', title: '', hidden: !showOpen, width: anyEdit ? 250 : 140, render: (c) => (
        <Group gap={6} justify="flex-end" wrap="nowrap" onClick={(event) => event.stopPropagation()}>
          <Button variant="default" size="xs" leftSection={<IconEye size={16} />} onClick={() => onOpen(c)}>Voir le CT</Button>
          {showEdit && c.can_edit && <Button variant="default" size="xs" leftSection={<IconPencil size={16} />} onClick={() => onEdit(c)}>Modifier</Button>}
        </Group>
      ),
    },
  ]
  return (
    <DataTable<TechnicalControl>
      withTableBorder
      borderRadius="md"
      verticalSpacing="sm"
      highlightOnHover
      records={controls}
      columns={columns}
      idAccessor="id"
      noRecordsText="Aucun contrôle technique"
      onRowClick={({ record }) => onOpen(record)}
      rowStyle={(record) => (record.original ? { background: 'var(--mantine-color-gray-0)' } : undefined)}
      customRowAttributes={(record) => ({
        tabIndex: 0,
        'aria-label': `${record.kind === 'counter_visit' ? 'Contre-visite' : 'CT'} du ${ctDate(record.date)}`,
        onKeyDown: (event: React.KeyboardEvent) => {
          if (event.key === 'Enter') onOpen(record)
        },
      })}
    />
  )
}
