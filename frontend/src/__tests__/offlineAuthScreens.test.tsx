// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/no-empty-function */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { ModalsProvider } from '@mantine/modals'
import { onlineManager } from '@tanstack/react-query'
import axios from 'axios'
import { NetworkHarness, setOnline } from './fixtures/networkHarness'
import { confirmOfflineLogout } from '../components/layout/confirmOfflineLogout'
import { Login } from '../pages/login'
import { queryClient } from '../providers/queryClient'

vi.mock('@sentry/react', () => ({ setUser: vi.fn() }))

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({ matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false }),
  })
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
})
afterEach(() => {
  cleanup()
  queryClient.clear()
  vi.restoreAllMocks()
  onlineManager.setOnline(undefined)
})

describe('connexion et déconnexion sans réseau (story 6.2)', () => {
  it('connexion : message dans le formulaire, e-mail et mot de passe gardés', async () => {
    const post = vi.spyOn(axios, 'post')
    setOnline(false)
    render(<MantineProvider><NetworkHarness><Login /></NetworkHarness></MantineProvider>)
    const email = screen.getByLabelText('Adresse email') as HTMLInputElement
    const password = screen.getByLabelText('Mot de passe') as HTMLInputElement
    fireEvent.change(email, { target: { value: 'camille@exemple.fr' } })
    fireEvent.change(password, { target: { value: 'secret' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connexion' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('La connexion à votre compte demande le réseau.')
    expect(email.value).toBe('camille@exemple.fr')
    expect(password.value).toBe('secret')
    expect(post).not.toHaveBeenCalled()
  })

  it('connexion, réseau présent mais serveur muet : « Serveur injoignable », jamais « Pas de réseau »', async () => {
    vi.spyOn(axios, 'post').mockRejectedValue(Object.assign(new Error('timeout'), { code: 'ECONNABORTED' }))
    setOnline(true)
    render(<MantineProvider><NetworkHarness><Login /></NetworkHarness></MantineProvider>)
    fireEvent.change(screen.getByLabelText('Adresse email'), { target: { value: 'camille@exemple.fr' } })
    fireEvent.change(screen.getByLabelText('Mot de passe'), { target: { value: 'secret' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connexion' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Serveur injoignable')
    expect(alert.textContent).toContain('Le serveur ne répond pas.')
    expect(alert.textContent).not.toContain('Pas de réseau')
  })

  it('déconnexion : une confirmation prévient ; « Rester connecté » ne fait rien, « Me déconnecter » déconnecte', async () => {
    const logout = vi.fn()
    render(<MantineProvider><ModalsProvider><div /></ModalsProvider></MantineProvider>)
    confirmOfflineLogout(logout)
    expect(await screen.findByText('Sans réseau, vous ne pourrez pas vous reconnecter.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Rester connecté' }))
    await waitFor(() => expect(screen.queryByText('Vous déconnecter ?')).toBeNull())
    expect(logout).not.toHaveBeenCalled()

    confirmOfflineLogout(logout)
    fireEvent.click(await screen.findByRole('button', { name: 'Me déconnecter' }))
    expect(logout).toHaveBeenCalledOnce()
  })
})
