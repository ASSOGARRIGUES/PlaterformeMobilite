// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/no-empty-function */
import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import type { ReactNode } from 'react'
import { AppNotification } from '../types/notification'

// ── Faux Refine : la liste, le compteur et les envois sont pilotés par chaque test ──
const mutate = vi.fn()
const invalidate = vi.fn()
const refetch = vi.fn()
let notifications: AppNotification[] = []
let unread = 0
let total: number | undefined
let state: { isLoading?: boolean; isError?: boolean } = {}
const listCalls: { pagination: { pageSize: number }; queryOptions: Record<string, unknown> }[] = []
vi.mock('@refinedev/core', () => ({
  useApiUrl: () => 'http://api',
  useInvalidate: () => invalidate,
  useCustomMutation: () => ({ mutateAsync: mutate }),
  useGetIdentity: () => ({ data: { first_name: 'Karim', last_name: 'B.' } }),
  useList: (props: { pagination: { pageSize: number }; queryOptions: Record<string, unknown> }) => {
    if (props.pagination.pageSize === 1) return { data: state.isError ? undefined : { data: notifications.slice(0, 1), total: unread } }
    listCalls.push(props)
    return {
      data: state.isError ? undefined : { data: notifications, total: total ?? notifications.length },
      isLoading: false, isError: false, isFetching: false, refetch, ...state,
    }
  },
}))
let onMutation: (event: unknown) => void = () => {}
vi.mock('@tanstack/react-query', async (importOriginal) => {
  const client = { getMutationCache: () => ({ subscribe: (listener: typeof onMutation) => { onMutation = listener; return () => {} } }) }
  // QueryClient réel : le cache partagé (providers/queryClient.ts) est créé à l'import
  return { ...(await importOriginal<typeof import('@tanstack/react-query')>()), useQueryClient: () => client }
})
vi.mock('@mantine/notifications', () => ({ showNotification: vi.fn() }))

let permissions: string[] = []
vi.mock('../hooks/useAccessControl', () => ({
  default: () => ({ isAuthorized: (perm: string) => permissions.includes(perm), isLoading: false }),
}))
const changeCurrentAction = vi.fn()
let actions: { id: number; name: string }[] = []
vi.mock('../context/UserActionsProvider', () => ({
  useUserActions: () => ({ current_action: { id: 1, name: 'Garrigues' }, actions, changeCurrentAction }),
}))
const navigate = vi.fn()
vi.mock('react-router-dom', () => ({ useNavigate: () => navigate, useLocation: () => ({ pathname: '/' }) }))
vi.mock('../components/bugreporter/OpenBugReportButton', () => ({ default: () => null }))
vi.mock('../components/garage/WearInputSetting', () => ({ default: () => null }))

import { NotificationBell } from '../components/notifications/NotificationBell'
import { GarageBottomNav } from '../components/garage/GarageBottomNav'
import { humanizeDateTime } from '../constants'
import { NotificationKindEnum } from '../types/schema.d'

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({ matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false }),
  })
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
})
beforeEach(() => {
  vi.clearAllMocks()
  mutate.mockResolvedValue({})
  notifications = [mine, elsewhere]
  unread = 2
  total = undefined
  state = {}
  permissions = ['api.view_contract']
  actions = [{ id: 1, name: 'Garrigues' }, { id: 2, name: 'En Chemin' }]
  listCalls.length = 0
})
afterEach(cleanup)

const mine: AppNotification = {
  id: 10, kind: NotificationKindEnum.ct_immobilized, message: 'CT expiré le 11/12/2026 : AB-123-CD est loué.', created_at: '2026-12-13T06:00:00+01:00',
  critical: false, vehicle: { id: 12, imat: 'AB-123-CD', action: { id: 1, name: 'Garrigues' } }, contract: { id: 214, action: 1 },
}
const elsewhere: AppNotification = {
  id: 9, kind: NotificationKindEnum.ct_expiring, message: "CT de JK-012-LM valable jusqu'au 24/12/2026.", created_at: '2026-12-12T06:00:00+01:00',
  critical: false, vehicle: { id: 20, imat: 'JK-012-LM', action: { id: 2, name: 'En Chemin' } }, contract: null,
}

const critical: AppNotification = { ...mine, id: 11, critical: true }

const wrap = (ui: ReactNode) => render(<MantineProvider>{ui}</MantineProvider>)
const openBell = async () => {
  wrap(<NotificationBell />)
  fireEvent.click(screen.getByRole('button', { expanded: false }))
  await screen.findByRole('dialog')
}
const posted = () => mutate.mock.calls.map(([call]) => call.url)

describe('Cloche (maquettes A1 à A3)', () => {
  it('affiche le nombre de non lues', () => {
    wrap(<NotificationBell />)
    expect(screen.getByRole('button', { name: '2 notifications non lues' })).toBeTruthy()
    expect(screen.getByText('2')).toBeTruthy()
  })

  it("relit le compteur après une action réussie ailleurs dans l'application", () => {
    wrap(<NotificationBell />)
    onMutation({ type: 'updated', action: { type: 'loading' } })
    expect(invalidate).not.toHaveBeenCalled()
    onMutation({ type: 'updated', action: { type: 'success' } })
    expect(invalidate).toHaveBeenCalledWith({ resource: 'notification', invalidates: ['list'] })
  })

  it('sans compteur quand tout est lu', () => {
    unread = 0
    wrap(<NotificationBell />)
    expect(screen.getByRole('button', { name: 'Notifications' })).toBeTruthy()
    expect(screen.queryByText('0')).toBeNull()
  })

  it('une alerte critique se distingue sur la cloche et dans la liste', async () => {
    notifications = [critical, elsewhere]
    await openBell()
    expect(screen.getByRole('button', { name: '2 notifications non lues, alerte critique', hidden: true })).toBeTruthy()
    expect(screen.getAllByText('Interdit de circuler')).toHaveLength(1)
  })

  it("liste les notifications ; seule celle d'une autre Action porte son nom", async () => {
    await openBell()
    expect(screen.getByText(mine.message)).toBeTruthy()
    expect(screen.getByText('En Chemin')).toBeTruthy()
    expect(screen.queryByText('Garrigues')).toBeNull()
    expect(screen.queryByText('Interdit de circuler')).toBeNull()
    expect(screen.getByRole('button', { name: /Contrat n° 214/ })).toBeTruthy()
    expect(listCalls[0].queryOptions).toMatchObject({ refetchInterval: 300000, refetchOnWindowFocus: true })
  })

  it('pas de lien contrat sans le droit de lire les contrats', async () => {
    permissions = []
    await openBell()
    expect(screen.queryByRole('button', { name: /Contrat/ })).toBeNull()
    expect(screen.getByRole('button', { name: /AB-123-CD$/ })).toBeTruthy()
  })

  it('lien de la même Action : marque comme lue, ferme et ouvre', async () => {
    await openBell()
    fireEvent.click(screen.getByRole('button', { name: /Contrat n° 214/ }))
    expect(posted()).toEqual(['http://api/notification/10/read/'])
    expect(navigate).toHaveBeenCalledWith('/contract/214')
    expect(changeCurrentAction).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it("lien d'une autre Action : change d'Action, puis ouvre une fois le changement fait", async () => {
    await openBell()
    fireEvent.click(screen.getByRole('button', { name: /Véhicule JK-012-LM/ }))
    expect(changeCurrentAction).toHaveBeenCalledWith(2, expect.any(Function))
    expect(navigate).not.toHaveBeenCalled()
    expect(posted()).toEqual([]) // changement refusé : la notification reste à voir
    changeCurrentAction.mock.calls[0][1]()
    expect(posted()).toEqual(['http://api/notification/9/read/'])
    expect(navigate).toHaveBeenCalledWith('/vehicle/20')
  })

  it("pas de lien vers une Action dont je ne suis pas membre (véhicule transféré)", async () => {
    actions = [{ id: 1, name: 'Garrigues' }]
    await openBell()
    expect(screen.getByText(elsewhere.message)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /JK-012-LM/ })).toBeNull()
    expect(screen.getByRole('button', { name: /AB-123-CD$/ })).toBeTruthy()
  })

  it('marquer une ou toutes comme lues', async () => {
    await openBell()
    fireEvent.click(screen.getByText(mine.message)) // toucher le texte ne fait rien disparaître
    expect(posted()).toEqual([])
    fireEvent.click(screen.getAllByRole('button', { name: 'Marquer comme lue' })[0])
    fireEvent.click(screen.getByRole('button', { name: 'Tout marquer comme lu' }))
    expect(posted()).toEqual(['http://api/notification/10/read/', 'http://api/notification/read-all/'])
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ resource: 'notification', invalidates: ['list'] }))
    expect(navigate).not.toHaveBeenCalled()
  })

  it('« Afficher plus » agrandit la liste', async () => {
    total = 45
    await openBell()
    fireEvent.click(screen.getByRole('button', { name: 'Afficher plus' }))
    expect(listCalls[listCalls.length - 1].pagination.pageSize).toBe(40)
  })

  it('liste vide', async () => {
    notifications = []
    unread = 0
    await openBell()
    expect(screen.getByText(/Aucune notification/)).toBeTruthy()
  })

  it('erreur : pas de compteur, et on peut réessayer', async () => {
    state = { isError: true }
    wrap(<NotificationBell />)
    fireEvent.click(screen.getByRole('button', { name: 'Notifications' }))
    expect(await screen.findByText(/n'ont pas pu être chargées/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }))
    expect(refetch).toHaveBeenCalled()
  })
})

describe('PWA : « Compte » (maquettes B6, B2, B3)', () => {
  it('compteur sur « Compte » ; la ligne « Notifications » ferme le menu et ouvre la liste', async () => {
    wrap(<GarageBottomNav />)
    fireEvent.click(screen.getByRole('button', { name: 'Compte, 2 notifications non lues' }))
    fireEvent.click(await screen.findByRole('button', { name: /^Notifications/ }))
    expect(await screen.findByText(mine.message)).toBeTruthy()
    await waitFor(() => expect(screen.queryByText('Karim B.')).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: 'Tout lu' }))
    expect(posted()).toEqual(['http://api/notification/read-all/'])
    fireEvent.click(screen.getByRole('button', { name: 'Fermer' }))
    await waitFor(() => expect(screen.queryByText(mine.message)).toBeNull())
  })

  it('la ligne reste là quand tout est lu', async () => {
    unread = 0
    wrap(<GarageBottomNav />)
    fireEvent.click(screen.getByRole('button', { name: 'Compte' }))
    expect(await screen.findByRole('button', { name: 'Notifications' })).toBeTruthy()
  })
})

describe('humanizeDateTime', () => {
  it("aujourd'hui, hier, puis la date", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 13, 9, 0))
    expect(humanizeDateTime(new Date(2026, 11, 13, 6, 0).toISOString())).toBe("Aujourd'hui, 06:00")
    expect(humanizeDateTime(new Date(2026, 11, 12, 16, 42).toISOString())).toBe('Hier, 16:42')
    expect(humanizeDateTime(new Date(2026, 11, 8, 11, 15).toISOString())).toBe('08/12/2026, 11:15')
    vi.useRealTimers()
  })
})
