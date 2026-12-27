import { useRef, useState } from 'react'
import { useDelete, useGetIdentity, useGo, useInvalidate } from '@refinedev/core'
import { notifications } from '@mantine/notifications'
import { humanizeFirstName } from '../../constants'
import { WhoAmI } from '../../types/auth'
import useAccessControl from '../useAccessControl'
import { SHEET_KINDS, SheetKind } from '../../components/garage/start/sheetKinds'
import { hideKept, hideStarted, showDeletedNotification, showKeptNotification } from '../../components/garage/start/startedNotification'
import { errorStatus } from './interventionStepperUtils'
import { SaveResult } from './sheetSave'
import { useStepBackButton } from './useStepBackButton'
import { NOT_SENT_MESSAGE, UNKNOWN_MESSAGE } from '../../utils/networkError'

type Options = {
  kind: SheetKind
  sheetId: number
  sheet?: { vehicle: { imat: string }; created_by?: { id?: number; first_name?: string } }
  /** Fiche ouverte, en cours de saisie : sinon la croix ferme sans question. */
  editing: boolean
  /** Envoi ou validation en cours : ni question, ni confirmation. */
  isBusy: boolean
  canGoBack: boolean
  goBack: () => void
  save: () => Promise<SaveResult>
  /** Relit la fiche, validée par quelqu'un d'autre. */
  reload: () => void
  isDeleting: boolean
  setIsDeleting: (value: boolean) => void
}

/**
 * Sortir d'une fiche en cours, contrôle ou intervention (story 5.6) : la croix demande « Garder pour plus tard » ou
 * « Supprimer » ; « Supprimer » est aussi à la première étape. On supprime AVANT de quitter : un échec laisse la fiche à
 * l'écran, avec les saisies pas encore envoyées.
 *
 * `isDeleting` vit dans l'écran : le hook de la fiche s'en sert pour ne plus la relire (404).
 */
export function useSheetExit({ kind, sheetId, sheet, editing, isBusy, canGoBack, goBack, save, reload, isDeleting, setIsDeleting }: Options) {
  const { resource, permKey, the, validatedMeanwhile } = SHEET_KINDS[kind]
  const go = useGo()
  const invalidate = useInvalidate()
  const { isAuthorized } = useAccessControl()
  const { data: identity } = useGetIdentity<WhoAmI>()
  const { mutateAsync: remove } = useDelete()
  const [view, setView] = useState<'leave' | 'delete' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isKeeping, setIsKeeping] = useState(false)
  // Un seul envoi : un second toucher avant le nouveau rendu enverrait un second DELETE
  const sendingRef = useRef(false)

  const canDelete = editing && !!isAuthorized(permKey)
  const imat = sheet?.vehicle.imat
  // Identité pas encore chargée : on ne sait pas si la fiche est d'un collègue, rien n'est nommé
  const author = sheet && identity && sheet.created_by?.id !== identity.id ? humanizeFirstName(sheet.created_by?.first_name) : undefined

  const open = (next: 'leave' | 'delete') => {
    hideStarted()
    hideKept()
    setError(null)
    setView(next)
  }
  const dismiss = () => {
    if (isKeeping || isDeleting) return
    setError(null)
    setView(null)
  }

  // Bouton retour du téléphone : ferme la fenêtre ouverte, sinon l'étape précédente
  const leave = useStepBackButton(editing && (canGoBack || view !== null), () => {
    if (view) dismiss()
    else goBack()
  })

  const exitKept = () => {
    leave(() => go({ to: '/garage' }))
    if (imat) showKeptNotification(kind, imat)
  }

  const close = () => {
    if (canDelete) {
      if (!isBusy) open('leave')
    } else if (editing) exitKept()
    else leave(() => go({ to: '/garage' }))
  }

  const keep = async () => {
    if (sendingRef.current) return
    sendingRef.current = true
    setError(null)
    setIsKeeping(true)
    const result = await save()
    sendingRef.current = false
    setIsKeeping(false)
    if (result === 'not_sent') {
      setError(NOT_SENT_MESSAGE)
      return
    }
    // Recommencer pourrait créer un dégât ou une photo en double : pas d'invitation à réessayer (story 6.2)
    if (result === 'unknown') {
      setError(UNKNOWN_MESSAGE)
      return
    }
    if (result === 'failed') {
      setError("Impossible d'enregistrer. Vérifiez la connexion et réessayez.")
      return
    }
    if (result === 'forbidden') {
      setError("Vous n'avez pas la permission d'enregistrer cette fiche.")
      return
    }
    // Saisie refusée : l'erreur est affichée sur la fiche
    setView(null)
    if (result === 'saved') exitKept()
  }

  const confirmDelete = async () => {
    if (sendingRef.current) return
    sendingRef.current = true
    setError(null)
    setIsDeleting(true)
    try {
      await remove({ resource, id: sheetId, successNotification: false, errorNotification: false })
    } catch (caught) {
      const status = errorStatus(caught)
      if (status !== 404) {
        sendingRef.current = false
        setIsDeleting(false)
        if (status === 400) {
          setView(null)
          notifications.show({ color: 'orange', message: validatedMeanwhile })
          reload()
        } else setError(`Impossible de supprimer ${the}. Réessayez.`)
        return
      }
      // Déjà supprimée ailleurs : Refine n'a rien retiré des listes
      invalidate({ resource, invalidates: ['list'] })
    }
    // `isDeleting` reste vrai : la fiche n'est plus relue jusqu'à la sortie
    leave(() => go({ to: '/garage', type: 'replace' }))
    if (imat) showDeletedNotification(kind, imat)
  }

  return { view, error, author, isKeeping, isDeleting, canDelete, close, askDelete: () => open('delete'), dismiss, keep, confirmDelete }
}

export type SheetExit = ReturnType<typeof useSheetExit>
