import { Button, Stack, Text, Title } from '@mantine/core'
import { IconFileOff, IconHome } from '@tabler/icons-react'
import { SHEET_KINDS, SheetKind } from './sheetKinds'

/** Fiche ouverte par un lien ou un onglet alors qu'elle a été supprimée ailleurs (story 5.6). */
export function SheetGone({ kind, onHome }: { kind: SheetKind; onHome: () => void }) {
  return (
    <Stack align="center" justify="center" gap={14} px="lg" mih="60vh" ta="center">
      <IconFileOff size={48} color="var(--mantine-color-dimmed)" aria-hidden />
      <Title order={3}>{SHEET_KINDS[kind].gone}</Title>
      <Text c="dimmed">{SHEET_KINDS[kind].goneHint}</Text>
      <Button mih={48} leftSection={<IconHome size={18} />} onClick={onHome}>Retour au garage</Button>
    </Stack>
  )
}
