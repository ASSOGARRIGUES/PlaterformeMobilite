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
import { NetworkFailure, networkFailure } from '../../utils/networkError'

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
  /** Contrôle (story 6.1) : la saisie est gardée sur le téléphone, ✕ sans question l'écrit aussi avant de sortir. */
  saveOnQuietClose?: boolean
  /** Contrôle : la suppression attend que l'envoi en cours soit fini (sinon il recevrait un 404 et afficherait un refus). */
  withLock?: <T>(fn: () => Promise<T>) => Promise<T | undefined>
  /** Après la suppression (204 ou 404) : effacer la copie gardée sur le téléphone. Tout autre échec la garde. */
  onDeleted?: () => Promise<void>
}

/**
 * Sortir d'une fiche en cours, contrôle ou intervention (story 5.6) : la croix demande « Garder pour plus tard » ou
 * « Supprimer » ; « Supprimer » est aussi à la première étape. On supprime AVANT de quitter : un échec laisse la fiche à
 * l'écran, avec les saisies pas encore envoyées.
 *
 * `isDeleting` vit dans l'écran : le hook de la fiche s'en sert pour ne plus la relire (404).
 */
export function useSheetExit({
  kind, sheetId, sheet, editing, isBusy, canGoBack, goBack, save, reload, isDeleting, setIsDeleting, saveOnQuietClose = false,
  withLock = (fn) => fn(), onDeleted,
}: Options) {
  const { resource, permKey, the, validatedMeanwhile } = SHEET_KINDS[kind]
  const go = useGo()
  const invalidate = useInvalidate()
  const { isAuthorized, isKnown: rightsKnown } = useAccessControl()
  const { data: identity } = useGetIdentity<WhoAmI>()
  const { mutateAsync: remove } = useDelete()
  const [view, setView] = useState<'leave' | 'delete' | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Échec réseau de « Garder » ou « Supprimer » : affiché par NetworkErrorAlert dans la fenêtre (story 6.2)
  const [failure, setFailure] = useState<NetworkFailure | null>(null)
  const [isKeeping, setIsKeeping] = useState(false)
  // Un seul envoi : un second toucher avant le nouveau rendu enverrait un second DELETE
  const sendingRef = useRef(false)

  // Droits pas encore lus ou introuvables (hors ligne, story 6.2) : la question s'ouvre quand même, sans « Supprimer »
  const canDelete = editing && rightsKnown && !!isAuthorized(permKey)
  const imat = sheet?.vehicle.imat
  // Identité pas encore chargée : on ne sait pas si la fiche est d'un collègue, rien n'est nommé
  const author = sheet && identity && sheet.created_by?.id !== identity.id ? humanizeFirstName(sheet.created_by?.first_name) : undefined

  const open = (next: 'leave' | 'delete') => {
    hideStarted()
    hideKept()
    setError(null)
    setFailure(null)
    setView(next)
  }
  const dismiss = () => {
    if (isKeeping || isDeleting) return
    setError(null)
    setFailure(null)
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
    if (canDelete || (editing && !rightsKnown)) {
      if (!isBusy) open('leave')
    } else if (editing && saveOnQuietClose) {
      // Sans le droit de supprimer : ✕ quitte sans question, la saisie est gardée (une description manquante retient)
      if (!isBusy) void save().then((result) => result === 'saved' && exitKept())
    } else if (editing) exitKept()
    else leave(() => go({ to: '/garage' }))
  }

  const keep = async () => {
    if (sendingRef.current) return
    sendingRef.current = true
    setError(null)
    setFailure(null)
    setIsKeeping(true)
    const result = await save()
    sendingRef.current = false
    setIsKeeping(false)
    // « Réponse non reçue » : recommencer pourrait créer un dégât ou une photo en double, pas d'invitation à réessayer
    if (result === 'not_sent' || result === 'unknown') {
      setFailure(result)
      return
    }
    if (result === 'partial') {
      setError("Pas de réseau. Une partie de la fiche est enregistrée, le reste n'est pas parti. Réessayez quand il revient.")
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
    setFailure(null)
    setIsDeleting(true)
    try {
      await withLock(() => remove({ resource, id: sheetId, successNotification: false, errorNotification: false }))
    } catch (caught) {
      const status = errorStatus(caught)
      if (status !== 404) {
        sendingRef.current = false
        setIsDeleting(false)
        if (status === 400) {
          setView(null)
          notifications.show({ color: 'orange', message: validatedMeanwhile })
          reload()
        } else {
          // Recommencer est sans risque (un 404 y est un succès) : « Réessayez » même si la réponse est perdue
          const network = networkFailure(caught)
          if (network) setFailure(network)
          else setError(`Impossible de supprimer ${the}. Réessayez.`)
        }
        return
      }
      // Déjà supprimée ailleurs : Refine n'a rien retiré des listes
      invalidate({ resource, invalidates: ['list'] })
    }
    await onDeleted?.()
    // `isDeleting` reste vrai : la fiche n'est plus relue jusqu'à la sortie
    leave(() => go({ to: '/garage', type: 'replace' }))
    if (imat) showDeletedNotification(kind, imat)
  }

  // Sortie vers l'accueil qui retire l'entrée posée et remplace la fiche : le retour du téléphone n'y ramène pas
  const leaveHome = () => leave(() => go({ to: '/garage', type: 'replace' }))

  return { view, error, failure, author, isKeeping, isDeleting, canDelete, close, askDelete: () => open('delete'), dismiss, keep, confirmDelete, leaveHome }
}

export type SheetExit = ReturnType<typeof useSheetExit>
