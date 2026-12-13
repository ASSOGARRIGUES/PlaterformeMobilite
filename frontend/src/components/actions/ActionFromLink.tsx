import { ReactNode, useEffect, useRef } from 'react'
import { Center, Loader } from '@mantine/core'
import { useSearchParams } from 'react-router-dom'
import { useUserActions } from '../../context/UserActionsProvider'

/** Liens des e-mails (story 4.5) : `?action=<id>` change d'Action avant d'afficher la page, dont l'API filtre sur l'Action
 * active. Le paramètre est ensuite retiré de l'adresse. Une Action inconnue de l'utilisateur est ignorée. */
export function ActionFromLink({ children }: { children: ReactNode }) {
  const [params, setParams] = useSearchParams()
  const { actions, current_action, changeCurrentAction, isFetching } = useUserActions()
  const requested = params.get('action')
  const handled = useRef<string | null>(null)

  useEffect(() => {
    if (requested === null) {
      handled.current = null
      return
    }
    if (isFetching || handled.current === requested) return
    handled.current = requested
    const show = () => setParams((current) => {
      current.delete('action')
      return current
    }, { replace: true })
    const id = Number(requested)
    if (id !== current_action?.id && actions?.some((action) => action.id === id)) changeCurrentAction(id, show, show)
    else show()
  }, [requested, isFetching, actions, current_action, changeCurrentAction, setParams])

  if (requested !== null) return <Center p="xl"><Loader /></Center>
  return <>{children}</>
}
