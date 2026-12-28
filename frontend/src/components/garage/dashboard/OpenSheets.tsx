import { Link } from 'react-router-dom'
import { useGetIdentity, useList } from '@refinedev/core'
import { Badge, Group, Paper, Stack, Text, ThemeIcon, UnstyledButton } from '@mantine/core'
import { IconAlertTriangle, IconChevronRight, IconClipboardCheck, IconClipboardList, IconClock, IconDeviceMobileCheck, IconTool } from '@tabler/icons-react'
import { WhoAmI } from '../../../types/auth'
import { InspectionSheet, InterventionSheet } from '../../../types/garage'
import useAccessControl from '../../../hooks/useAccessControl'
import { tokenUserId, useOfflineSheets } from '../../../hooks/garage/offlineInspection'
import { openSheetRows, OpenSheetRow } from './openSheetRows'

const PAGE = { pageSize: 20 }

const ROUTES = { inspection: '/garage/inspection', intervention: '/garage/intervention' }

function RowIcon({ row }: { row: OpenSheetRow }) {
  if (row.tone === 'attention') return <IconAlertTriangle size={14} aria-hidden />
  if (row.tone === 'waiting') return row.text.startsWith('Contrôle terminé') ? <IconClock size={14} aria-hidden /> : <IconDeviceMobileCheck size={14} aria-hidden />
  return null
}

/**
 * Accueil (story 6.1, E7-B) : un seul bloc « Fiches en cours » — contrôles gardés sur le téléphone et ouverts sur le
 * serveur, interventions ouvertes —, ce qui demande une action en premier. Remplace les deux bandeaux « en cours ».
 */
export function OpenSheets() {
  const { data: identity } = useGetIdentity<WhoAmI>()
  const { isAuthorized } = useAccessControl()
  // Le garagiste n'a souvent que `manage_inspection` : ses contrôles en cours doivent se voir aussi
  const canSeeInspections = !!isAuthorized('garage.view_inspectionsheet') || !!isAuthorized('garage.manage_inspection')
  const local = useOfflineSheets(tokenUserId())
  const mine = (resource: string, enabled: boolean) => ({
    resource,
    filters: [
      { field: 'status', operator: 'eq' as const, value: 'open' },
      { field: 'created_by', operator: 'eq' as const, value: identity?.id },
    ],
    pagination: PAGE,
    queryOptions: { enabled: identity?.id != null && enabled },
    errorNotification: false as const,
  })
  const { data: inspections } = useList<InspectionSheet>(mine('garage/inspection', canSeeInspections))
  const { data: interventions } = useList<InterventionSheet>(mine('garage/intervention', true))

  const rows = openSheetRows(canSeeInspections ? local ?? [] : [], inspections?.data, interventions?.data)
  if (!rows.length) return null

  return (
    <Stack gap="xs">
      <Group gap={6} c="dimmed">
        <IconClipboardList size={18} aria-hidden />
        <Text size="sm" fw={700}>Fiches en cours</Text>
        <Badge size="sm" variant="light" color="gray" circle>{rows.length}</Badge>
      </Group>
      <Paper withBorder radius="md">
        {rows.map((row, index) => (
          <UnstyledButton
            key={row.key}
            component={Link}
            to={`${ROUTES[row.kind]}/${row.id}`}
            display="block"
            px="md"
            py="xs"
            mih={48}
            style={index > 0 ? { borderTop: '1px solid var(--mantine-color-gray-3)' } : undefined}
          >
            <Group gap="sm" wrap="nowrap">
              <ThemeIcon variant="light" radius="xl" color={row.tone === 'attention' ? 'red' : 'brand'}>
                {row.kind === 'inspection' ? <IconClipboardCheck size={18} aria-hidden /> : <IconTool size={18} aria-hidden />}
              </ThemeIcon>
              <Stack gap={0} style={{ flex: 1, minWidth: 0 }}>
                <Text fw={700} ff="monospace" className="sentry-mask">{row.imat}</Text>
                <Group gap={4} wrap="nowrap" c={row.tone === 'attention' ? 'red.8' : 'dimmed'}>
                  <RowIcon row={row} />
                  <Text size="xs" inherit truncate>{row.text}</Text>
                </Group>
              </Stack>
              <IconChevronRight size={18} aria-hidden />
            </Group>
          </UnstyledButton>
        ))}
      </Paper>
    </Stack>
  )
}
