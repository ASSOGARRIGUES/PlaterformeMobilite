/* Banc d'essai réseau (story 6.2) : le vrai Refine, le vrai cache, le vrai data provider et le vrai axios, avec un faux
 * serveur à la place du réseau. Sans lui, un Refine simulé ne met jamais rien en pause et ne rejoue jamais rien. */
import { ReactNode } from 'react'
import { Refine } from '@refinedev/core'
import { onlineManager } from '@tanstack/react-query'
import { AxiosError, AxiosResponse, InternalAxiosRequestConfig } from 'axios'
import { axiosInstance } from '../../providers/rest-data-provider/utils'
import { dataProvider } from '../../providers/rest-data-provider'
import { authProvider } from '../../providers/auth-provider'
import { queryClient } from '../../providers/queryClient'
import { API_URL } from '../../constants'

/** Réponse du faux serveur : un statut et un corps, ou `network` (requête partie, aucune réponse). */
export type Reply = { status: number; data?: unknown } | 'network'
type Handler = (config: InternalAxiosRequestConfig) => Reply | Promise<Reply>

export const server = {
  handler: (() => ({ status: 200, data: {} })) as Handler,
  /** Requêtes réellement parties (le refus hors ligne de l'intercepteur n'en fait pas partie). */
  requests: [] as InternalAxiosRequestConfig[],
  reset() {
    this.handler = () => ({ status: 200, data: {} })
    this.requests = []
  },
}

axiosInstance.defaults.adapter = async (config) => {
  server.requests.push(config)
  // Comme le vrai adaptateur : une requête coupée (`signal`) échoue tout de suite, quelle que soit la réponse attendue
  const signal = config.signal as AbortSignal | undefined
  const aborted = new Promise<never>((_, reject) => {
    const cancel = () => reject(new AxiosError('canceled', AxiosError.ERR_CANCELED, config))
    if (signal?.aborted) cancel()
    else signal?.addEventListener?.('abort', cancel, { once: true })
  })
  const reply = await Promise.race([server.handler(config), aborted])
  if (reply === 'network') throw new AxiosError('Network Error', AxiosError.ERR_NETWORK, config, {})
  const response: AxiosResponse = { data: reply.data, status: reply.status, statusText: '', headers: {}, config, request: {} }
  if (reply.status >= 400) throw new AxiosError(`Request failed with status code ${reply.status}`, AxiosError.ERR_BAD_REQUEST, config, {}, response)
  return response
}

/** Coupe ou rétablit le réseau pour axios (`navigator.onLine`) et pour React Query (`onlineManager`). */
export function setOnline(online: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online })
  onlineManager.setOnline(online)
}

export function NetworkHarness({ children }: { children: ReactNode }) {
  return (
    <Refine
      dataProvider={dataProvider(API_URL)}
      authProvider={authProvider}
      options={{ useNewQueryKeys: true, disableTelemetry: true, reactQuery: { clientConfig: queryClient, devtoolConfig: false } }}
    >
      {children}
    </Refine>
  )
}
