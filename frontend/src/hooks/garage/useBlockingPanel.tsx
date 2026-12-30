import { useState } from 'react'
import type { OpenNotificationParams } from '@refinedev/core'
import { closeModal, openModal } from '@mantine/modals'
import useAccessControl from '../useAccessControl'
import { BlockedAction, BlockingReasonPanel } from '../../components/garage/BlockingReasonPanel'
import { MaintenanceWarningModal } from '../../components/garage/MaintenanceWarningModal'
import { BlockingCondition, MaintenanceConfirmation } from '../../types/garage'
import { extractStepError } from './interventionStepperUtils'

const MODAL_ID = 'blocking-reasons'

/** Conditions d'un refus 400 `blocking_conditions` (story 4.3), undefined pour toute autre erreur. */
export function getBlockingConditions(error: unknown): BlockingCondition[] | undefined {
  const data = (error as { response?: { data?: { blocking_conditions?: BlockingCondition[] } } })?.response?.data
  return Array.isArray(data?.blocking_conditions) ? data?.blocking_conditions : undefined
}

/** Vrai pour le second envoi, celui qui porte la raison de l'outrepassement (valeurs à plat ou sous `values`). */
export function isRetry(values?: unknown): boolean {
  const payload = (values as { values?: { override_reason?: string } } | undefined)?.values ?? values
  return !!(payload as { override_reason?: string } | undefined)?.override_reason
}

/** `errorNotification` de Refine : pas de notification (du JSON brut) quand le panneau s'ouvre ou affiche déjà l'erreur.
 * Sinon `undefined`, que Refine remplace par sa notification par défaut (son type ne prévoit pas ce cas). */
export const silentIfBlocked = ((error: unknown, values?: unknown) =>
  isRetry(values) || getBlockingConditions(error) ? false : undefined
) as (error?: unknown, values?: unknown) => false | OpenNotificationParams

type Retry = (overrideReason: string) => Promise<unknown>

type DialogProps = { action: BlockedAction; initial: BlockingCondition[]; canOverride: boolean; retry: Retry; vehicleLabel?: string; forceLabel?: string }

export function BlockingDialog({ action, initial, canOverride, retry, vehicleLabel, forceLabel }: DialogProps) {
  const [conditions, setConditions] = useState(initial)
  const [error, setError] = useState<string>()
  const [loading, setLoading] = useState(false)

  const override = async (reason: string) => {
    setLoading(true)
    setError(undefined)
    try {
      await retry(reason)
      closeModal(MODAL_ID)
    } catch (failure) {
      const stillBlocking = getBlockingConditions(failure)
      if (stillBlocking) setConditions(stillBlocking)
      else setError(extractStepError(failure))
    } finally {
      setLoading(false)
    }
  }

  return (
    <BlockingReasonPanel
      action={action} conditions={conditions} canOverride={canOverride} vehicleLabel={vehicleLabel} forceLabel={forceLabel} error={error} loading={loading}
      onClose={() => closeModal(MODAL_ID)} onOverride={override}
    />
  )
}

/** Panneau des blocages (story 4.4). `openPanel` l'ouvre ; `openIfBlocked` seulement si l'erreur est un blocage ; `retry` refait l'action avec la raison ;
 * `vehicleLabel` (immatriculation), s'il est connu, complète « Un problème à régler sur … ». */
export function useBlockingPanel() {
  const { isAuthorized } = useAccessControl()
  const canOverride = !!isAuthorized('garage.override_maintenance_block')

  const openPanel = (conditions: BlockingCondition[], action: BlockedAction, retry: Retry, vehicleLabel?: string, forceLabel?: string) => {
    openModal({
      modalId: MODAL_ID,
      // Sans titre de modale : le panneau affiche le sien, qui change à l'étape de la raison (maquettes A2/A3)
      centered: true,
      zIndex: 300, // au-dessus de la modale de modification du contrat
      withCloseButton: false,
      padding: 'lg',
      closeOnClickOutside: false,
      closeOnEscape: false,
      children: <BlockingDialog action={action} initial={conditions} canOverride={canOverride} retry={retry} vehicleLabel={vehicleLabel} forceLabel={forceLabel} />,
    })
  }

  const openIfBlocked = (error: unknown, action: BlockedAction, retry: Retry, vehicleLabel?: string): boolean => {
    const conditions = getBlockingConditions(error)
    if (!conditions) return false
    openPanel(conditions, action, retry, vehicleLabel)
    return true
  }

  return { openPanel, openIfBlocked }
}

const WARNING_ID = 'maintenance-warning'

/** Ferme l'avertissement comme « Modifier la saisie » (rien n'est envoyé) : au démontage du stepper (retour Android). */
export const closeMaintenanceConfirmation = () => closeModal(WARNING_ID)

let warningOpen = false
let dismissed = false
/** Ferme l'avertissement sans réponse, « plus tard » (bouton retour du téléphone) : la promesse rend `null`. Un appelant
 * qui ne distingue pas ce cas le traite comme « Modifier la saisie » (`null` est faux). */
export const dismissMaintenanceConfirmation = () => {
  if (!warningOpen) return
  dismissed = true
  closeModal(WARNING_ID)
}
/** Vrai tant que l'avertissement est affiché : le retour du téléphone le ferme au lieu de reculer d'une étape (story 9.1). */
export const isMaintenanceConfirmationOpen = () => warningOpen

/** Réponse 200 de validate/ qui demande une confirmation au lieu de valider la fiche (story 4.6). */
export function isConfirmationRequest(data: unknown): data is MaintenanceConfirmation {
  return (data as Partial<MaintenanceConfirmation> | undefined)?.requires_confirmation === true
}

/** Avertissement à la validation d'une fiche (story 4.6) : vrai si le garagiste confirme, faux s'il revient à la saisie
 * (« Modifier la saisie », Échap), `null` s'il la ferme par le retour du téléphone (`dismissMaintenanceConfirmation`). */
export function askMaintenanceConfirmation(request: MaintenanceConfirmation, vehicleImat: string): Promise<boolean | null> {
  return new Promise((resolve) => {
    let confirmed = false
    warningOpen = true
    dismissed = false
    openModal({
      modalId: WARNING_ID,
      centered: true,
      withCloseButton: false,
      padding: 'lg',
      closeOnClickOutside: false,
      onClose: () => {
        warningOpen = false
        resolve(confirmed ? true : dismissed ? null : false)
        dismissed = false
      },
      children: (
        <MaintenanceWarningModal
          conditions={request.blocking_conditions}
          rented={request.vehicle_rented}
          vehicleImat={vehicleImat}
          onConfirm={() => {
            confirmed = true
            closeModal(WARNING_ID)
          }}
          onCancel={() => closeModal(WARNING_ID)}
        />
      ),
    })
  })
}
