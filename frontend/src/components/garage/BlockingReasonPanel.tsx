import { ReactNode, useState } from 'react'
import { Button, Flex, Group, List, Paper, Stack, Text, Textarea, ThemeIcon, Title } from '@mantine/core'
import { IconArrowRight, IconBan, IconLock, IconShieldLock } from '@tabler/icons-react'
import { BlockingCondition } from '../../types/garage'

export type BlockedAction = 'set_available' | 'create' | 'extend' | 'renew'

export const BLOCKED_ACTIONS: Record<BlockedAction, { title: string; force: string }> = {
  set_available: { title: 'Remise en disponible impossible', force: 'Forcer la disponibilité' },
  create: { title: 'Création du contrat impossible', force: 'Créer le contrat malgré tout' },
  extend: { title: 'Report de la date de fin impossible', force: 'Reporter malgré tout' },
  renew: { title: 'Renouvellement impossible', force: 'Renouveler malgré tout' },
}

// Échap ferme toutes les modales ouvertes : sans cet attribut, le formulaire de contrat dessous se fermerait aussi.
const KEEP_FORM_OPEN = { 'data-mantine-stop-propagation': true }

// flex="none" : le texte n'est pas tronqué côte à côte, et la hauteur n'est pas écrasée une fois empilés (téléphone). px="md" : la paire la plus longue tient dans la modale de 440 px.
export const FOOTER_BUTTON = { ...KEEP_FORM_OPEN, flex: 'none', px: 'md', size: 'lg', fz: 'md' }

type Props = {
  action: BlockedAction
  conditions: BlockingCondition[]
  canOverride: boolean
  vehicleLabel?: string
  /** Libellé du bouton rouge, quand il ne fait pas encore l'action (étapes d'un contrat). */
  forceLabel?: string
  error?: string
  loading?: boolean
  onClose: () => void
  onOverride: (reason: string) => void
}

/** Raisons d'un blocage, puis raison de l'outrepassement, dans la même modale (story 4.4, ouverte par useBlockingPanel). */
export function BlockingReasonPanel({ action, conditions, canOverride, vehicleLabel, forceLabel = BLOCKED_ACTIONS[action].force, error, loading, onClose, onOverride }: Props) {
  const [step, setStep] = useState<'reasons' | 'override'>('reasons')
  const [reason, setReason] = useState('')
  const overridable = conditions.every((condition) => condition.overridable)

  // Les conditions peuvent avoir changé entre les deux envois : on revient aux raisons si l'une ne s'outrepasse plus.
  if (step === 'override' && overridable) return (
    <Stack>
      <Header icon={<IconShieldLock size={22} />} title="Outrepasser le blocage" />
      <Text size="sm">Vous prenez la responsabilité de cette décision. Elle vaut pour cette action seulement.</Text>
      <Textarea
        {...KEEP_FORM_OPEN}
        data-autofocus
        label="Raison"
        description="Enregistrée avec votre nom et la date."
        inputWrapperOrder={['label', 'input', 'description', 'error']}
        autosize
        minRows={3}
        value={reason}
        onChange={(event) => setReason(event.currentTarget.value)}
        error={error}
      />
      <Footer>
        <Button {...FOOTER_BUTTON} variant="default" disabled={loading} onClick={() => setStep('reasons')}>Retour</Button>
        <Button {...FOOTER_BUTTON} color="red.8" loading={loading} disabled={!reason.trim()} onClick={() => onOverride(reason.trim())}>
          {forceLabel}
        </Button>
      </Footer>
    </Stack>
  )

  return (
    <Stack>
      <Header icon={<IconLock size={22} />} title={BLOCKED_ACTIONS[action].title} />
      <Text size="sm" c="gray.7">
        {conditions.length > 1 ? `${conditions.length} problèmes à régler` : 'Un problème à régler'}
        {vehicleLabel ? <> sur <b>{vehicleLabel}</b></> : null} :
      </Text>
      <BlockingConditionList conditions={conditions} />
      <Group gap="xs" wrap="nowrap" align="flex-start">
        {overridable
          ? <IconShieldLock size={18} style={{ flexShrink: 0 }} aria-hidden />
          : <IconBan size={18} style={{ flexShrink: 0 }} aria-hidden />}
        <Text size="sm" c="gray.7">
          {!overridable
            ? `Ce blocage ne peut pas être outrepassé, même par un responsable.${action === 'renew' ? ' Pour récupérer le véhicule, clôturez le contrat.' : ''}`
            : canOverride
              ? 'En tant que responsable, vous pouvez outrepasser ce blocage en donnant une raison.'
              : 'Seul un responsable garagiste ou un responsable référents peut outrepasser ce blocage.'}
        </Text>
      </Group>
      <Footer>
        <Button {...FOOTER_BUTTON} data-autofocus variant="default" onClick={onClose}>Fermer</Button>
        {overridable && canOverride && (
          <Button {...FOOTER_BUTTON} color="red.8" onClick={() => setStep('override')}>{forceLabel}</Button>
        )}
      </Footer>
    </Stack>
  )
}

/** Conditions bloquantes : libellé, puis action recommandée (aussi dans MaintenanceWarningModal, story 4.6). */
export const BlockingConditionList = ({ conditions }: { conditions: BlockingCondition[] }) => (
  <List listStyleType="none" spacing="xs" styles={{ itemWrapper: { display: 'block' }, itemLabel: { display: 'block' } }}>
    {conditions.map((condition) => (
      <List.Item key={condition.key}>
        <Paper withBorder bg="red.0" p="sm" style={{ borderColor: 'var(--mantine-color-red-6)' }}>
          <Text size="sm" fw={700} c="red.9">{condition.label}</Text>
          <Group gap={6} wrap="nowrap" align="flex-start" mt={4}>
            <IconArrowRight size={16} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden />
            <Text size="sm">{condition.action}</Text>
          </Group>
        </Paper>
      </List.Item>
    ))}
  </List>
)

/** En-tête de la modale (icône et titre), qui change avec l'étape : la modale est ouverte sans titre. */
export const Header = ({ icon, title, color = 'red' }: { icon: ReactNode; title: string; color?: string }) => (
  <Group gap="sm" wrap="nowrap">
    <ThemeIcon size={40} radius="md" variant="light" color={color} aria-hidden>{icon}</ThemeIcon>
    <Title order={3} size="h4">{title}</Title>
  </Group>
)

/** Boutons empilés en pleine largeur sur téléphone (l'action en haut), alignés à droite au-delà. */
export const Footer = ({ children }: { children: ReactNode }) => (
  <Flex direction={{ base: 'column-reverse', xs: 'row' }} justify="flex-end" gap="xs">{children}</Flex>
)
