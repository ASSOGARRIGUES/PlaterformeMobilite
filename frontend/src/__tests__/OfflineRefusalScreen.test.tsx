// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { ModalsProvider } from '@mantine/modals'
import { OfflineRefusalScreen } from '../components/garage/inspection/OfflineRefusalScreen'

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({ matches: false, media: query, onchange: null, addListener: () => undefined, removeListener: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined, dispatchEvent: () => false }),
  })
})
afterEach(cleanup)

const renderScreen = (code: 'sheet_validated' | 'sheet_expired' | 'sheet_deleted', handlers = {}) => {
  const props = { onReview: vi.fn(), onDrop: vi.fn(async () => undefined), onSeeValidated: vi.fn(), ...handlers }
  render(
    <MantineProvider><ModalsProvider>
      <OfflineRefusalScreen failure={{ code, message: '' }} imat="AB-123-CD" photoCount={2} {...props} />
    </ModalsProvider></MantineProvider>,
  )
  return props
}

describe('OfflineRefusalScreen : envoi refusé pour de bon (story 6.1, E6)', () => {
  it('validé ailleurs : « Voir le contrôle validé », relire, supprimer ; jamais « Réessayer »', () => {
    const props = renderScreen('sheet_validated')
    expect(screen.getByText('Contrôle déjà validé')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Voir le contrôle validé' }))
    expect(props.onSeeValidated).toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /Relire mes saisies/ }))
    expect(props.onReview).toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: /Réessayer/ })).toBeNull()
  })

  it('expiré ou supprimé : pas de « Voir le contrôle validé »', () => {
    renderScreen('sheet_expired')
    expect(screen.getByText('Contrôle expiré')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Voir le contrôle validé' })).toBeNull()
    cleanup()
    renderScreen('sheet_deleted')
    expect(screen.getByText(/Un collègue a supprimé ce contrôle/)).toBeTruthy()
  })

  it('« Supprimer mes saisies » demande confirmation, avec les photos et la plaque', async () => {
    const props = renderScreen('sheet_deleted')
    fireEvent.click(screen.getByRole('button', { name: /Supprimer mes saisies/ }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('Les saisies et les 2 photos du contrôle de AB-123-CD seront effacées de ce téléphone.')
    expect(props.onDrop).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Supprimer' }))
    await waitFor(() => expect(props.onDrop).toHaveBeenCalled())
  })
})
