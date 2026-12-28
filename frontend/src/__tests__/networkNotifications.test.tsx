// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/no-empty-function */
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { ReactNode } from 'react'

const show = vi.fn()
vi.mock('@mantine/notifications', () => ({ showNotification: (n: unknown) => show(n), updateNotification: vi.fn(), hideNotification: vi.fn() }))

import { useNotificationProvider } from '../providers/notificationProvider'
import { NOT_SENT_MESSAGE, READ_FAILED_MESSAGE } from '../utils/networkError'

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({ matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false }),
  })
})

const wrapper = ({ children }: { children: ReactNode }) => <MantineProvider>{children}</MantineProvider>

describe('notifications réseau (revue de code 6.2)', () => {
  it('lectures sans réponse : une seule notification pour toute la page ; un envoi garde la sienne', () => {
    const { result } = renderHook(() => useNotificationProvider(), { wrapper })
    result.current.open({ type: 'error', key: 'liste', message: 'Error', description: READ_FAILED_MESSAGE })
    result.current.open({ type: 'error', key: 'panneau', message: 'Error', description: READ_FAILED_MESSAGE })
    result.current.open({ type: 'error', key: 'paiement', message: 'Error', description: NOT_SENT_MESSAGE })
    expect(show.mock.calls.map(([n]) => n.id)).toEqual(['network-read', 'paiement'])
    expect(show.mock.calls[0][0].title).toBe('Serveur injoignable')
  })
})
