import { useApiUrl, useCustomMutation, useInvalidate } from '@refinedev/core'
import { openConfirmModal } from '@mantine/modals'
import { Text } from '@mantine/core'
import { showNotification } from '@mantine/notifications'
import { MaintenanceSignalement } from '../../types/garage'
import { MaintenanceSheetKindEnum } from '../../types/schema.d'
import { networkErrorNotification } from '../../utils/networkError'

/** « Écarter » un signalement (story 2.13 ; intervention, contrôle ou CT selon sheet_kind, story 4.2) : confirmation, POST …/dismiss/, puis rechargement de la synthèse d'entretien (et de la ressource d'origine). */
export function dismissUrl(apiUrl: string, signalement: Pick<MaintenanceSignalement, 'sheet_kind' | 'sheet_id' | 'task_id'>): string {
  if (signalement.sheet_kind === MaintenanceSheetKindEnum.technical_control) {
    return `${apiUrl}/garage/technical-control/${signalement.sheet_id}/signalements/${signalement.task_id}/dismiss/`
  }
  return `${apiUrl}/garage/${signalement.sheet_kind}/${signalement.sheet_id}/tasks/${signalement.task_id}/dismiss/`
}

export function useDismissSignalement(vehicleId: number) {
  const apiUrl = useApiUrl()
  const invalidate = useInvalidate()
  const { mutateAsync } = useCustomMutation()

  const dismiss = async (signalement: MaintenanceSignalement) => {
    try {
      await mutateAsync({
        url: dismissUrl(apiUrl, signalement),
        method: 'post',
        values: {},
        successNotification: false,
        errorNotification: false,
      })
    } catch (error) {
      // Sans réseau : « Pas de réseau » ou « Réponse non reçue » (story 6.2)
      showNotification({ color: 'red', ...(networkErrorNotification(error) ?? { message: "Impossible d'écarter ce signalement" }) })
    } finally {
      invalidate({ resource: 'garage/maintenance', id: vehicleId, invalidates: ['detail'] })
      if (signalement.sheet_kind === MaintenanceSheetKindEnum.inspection) {
        // Statuts des fiches de contrôle (« RAS », « n à prévoir ») : les signalements écartés n'y comptent plus
        invalidate({ resource: 'garage/inspection', id: signalement.sheet_id, invalidates: ['list', 'detail'] })
      }
      if (signalement.sheet_kind === MaintenanceSheetKindEnum.technical_control) {
        // Détail du CT : la défaillance affiche son signalement écarté
        invalidate({ resource: 'garage/technical-control', invalidates: ['all'] })
      }
    }
  }

  const confirmDismiss = (signalement: MaintenanceSignalement) =>
    openConfirmModal({
      title: 'Écarter ce signalement ?',
      children: (
        <Text size="sm">
          À utiliser uniquement si ce signalement est une erreur (saisi par erreur, doublon). S&apos;il est réel,
          planifiez une intervention plutôt que de l&apos;écarter. Le signalement disparaîtra de « À prévoir ».
          L&apos;action est tracée (auteur et date).
        </Text>
      ),
      labels: { confirm: 'Écarter', cancel: 'Annuler' },
      onConfirm: () => dismiss(signalement),
    })

  return { confirmDismiss }
}
