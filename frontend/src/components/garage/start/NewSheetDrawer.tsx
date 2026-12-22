import { Alert, Box, Drawer, SimpleGrid, Stack, Text, UnstyledButton, VisuallyHidden } from '@mantine/core'
import { IconWifiOff } from '@tabler/icons-react'
import { SHEET_KINDS, SheetKind } from './sheetKinds'

type Props = {
  opened: boolean
  onClose: () => void
  /** Tuiles selon les droits : une seule = pleine largeur (R2, R3). */
  kinds: SheetKind[]
  online: boolean
  onPick: (kind: SheetKind) => void
}

/** Feuille du + (story 9.1, R1) : le type de fiche, un grand pictogramme et un seul mot par tuile. */
export function NewSheetDrawer({ opened, onClose, kinds, online, onPick }: Props) {
  return (
    <Drawer
      opened={opened}
      onClose={onClose}
      position="bottom"
      radius="lg"
      title={<VisuallyHidden>Nouvelle fiche</VisuallyHidden>}
      closeButtonProps={{ 'aria-label': 'Fermer', size: 'lg' }}
      styles={{ content: { flex: '0 0 auto', height: 'auto', width: '100%', borderBottomLeftRadius: 0, borderBottomRightRadius: 0 }, body: { paddingBottom: 'calc(var(--mantine-spacing-lg) + env(safe-area-inset-bottom))' } }}
    >
      <Stack gap="sm">
        {!online && (
          <Alert color="orange" icon={<IconWifiOff size={22} />} p="sm">
            <Text fw={600} size="sm" c="#a33b06">Pas de réseau : attendez qu'il revienne.</Text>
          </Alert>
        )}
        <SimpleGrid cols={kinds.length} spacing="sm">
          {kinds.map((kind) => {
            const { Icon, label, color, tint } = SHEET_KINDS[kind]
            return (
              <UnstyledButton
                key={kind}
                disabled={!online}
                onClick={() => onPick(kind)}
                bg={online ? tint : 'gray.1'}
                c={online ? undefined : 'dimmed'}
                mih={168}
                p="sm"
                style={{
                  borderRadius: 16,
                  border: `2px solid ${online ? color : 'var(--mantine-color-gray-3)'}`,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 12,
                  cursor: online ? 'pointer' : 'not-allowed',
                }}
              >
                <Box
                  w={76}
                  h={76}
                  bg={online ? color : 'gray.5'}
                  c="white"
                  style={{ borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                >
                  <Icon size={44} aria-hidden />
                </Box>
                <Text fw={700} fz={18}>{label}</Text>
              </UnstyledButton>
            )
          })}
        </SimpleGrid>
      </Stack>
    </Drawer>
  )
}
