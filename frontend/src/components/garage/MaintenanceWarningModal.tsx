import { Button, Stack, Text } from '@mantine/core'
import { IconAlertTriangle } from '@tabler/icons-react'
import { BlockingCondition } from '../../types/garage'
import { BlockingConditionList, Footer, FOOTER_BUTTON, Header } from './BlockingReasonPanel'

type MaintenanceWarningModalProps = {
  conditions: BlockingCondition[]
  /** Véhicule loué : il passera en maintenance à son retour, pas à la validation. */
  rented: boolean
  vehicleImat: string
  onConfirm: () => void
  onCancel: () => void
}

/** Avertissement avant qu'une fiche validée mette le véhicule en maintenance (story 4.6, maquettes D3 à D5).
 * Contenu de la modale ouverte par `askMaintenanceConfirmation` ; rien n'est enregistré avant « Confirmer et valider ». */
export function MaintenanceWarningModal({ conditions, rented, vehicleImat, onConfirm, onCancel }: MaintenanceWarningModalProps) {
  const imat = <Text component="span" fw={700} inherit className="sentry-mask">{vehicleImat}</Text>
  return (
    <Stack>
      <Header
        color="orange"
        icon={<IconAlertTriangle size={22} />}
        title={rented ? 'Maintenance au retour du véhicule' : 'Passage en maintenance'}
      />
      <BlockingConditionList conditions={conditions} />
      <Text size="sm" c="gray.7">
        {rented
          ? <>Le véhicule {imat} est loué : il passera en maintenance à son retour. Le référent et les garagistes seront prévenus.</>
          : <>En validant, le véhicule {imat} passera en maintenance. Aucun contrat ne pourra être créé tant qu&apos;il n&apos;est pas remis en disponible.</>}
      </Text>
      <Footer>
        <Button {...FOOTER_BUTTON} data-autofocus variant="default" onClick={onCancel}>Modifier la saisie</Button>
        <Button {...FOOTER_BUTTON} color="orange.9" onClick={onConfirm}>Confirmer et valider</Button>
      </Footer>
    </Stack>
  )
}
