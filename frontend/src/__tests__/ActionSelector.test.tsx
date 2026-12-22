// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import ActionSelector from '../components/actions/ActionSelector'

let permissions: string[] = []
vi.mock('../hooks/useAccessControl', () => ({
  default: () => ({ isAuthorized: (perm: string) => permissions.includes(perm), isLoading: false }),
}))
vi.mock('../context/UserActionsProvider', () => ({
  useUserActions: () => ({ actions: [{ id: 1, name: 'Default' }, { id: 3, name: 'Autre' }], current_action: { id: 1, name: 'Default' }, changeCurrentAction: vi.fn() }),
}))
vi.mock('../components/actions/ActionSelect', () => ({ default: () => <div data-testid="action-select" /> }))

describe("sélecteur d'Action", () => {
  beforeEach(() => { permissions = [] })
  afterEach(cleanup)

  it('masqué pour le garagiste (toutes ses Actions, sans contrats)', () => {
    permissions = ['garage.view_all_actions', 'api.view_vehicle']
    expect(render(<ActionSelector />).queryByTestId('action-select')).toBeNull()
  })

  it('affiché pour le référent', () => {
    permissions = ['api.view_contract', 'api.view_vehicle']
    expect(render(<ActionSelector />).queryByTestId('action-select')).not.toBeNull()
  })

  it('affiché pour le superutilisateur (toutes les Actions, mais les contrats suivent l\'Action courante)', () => {
    permissions = ['garage.view_all_actions', 'api.view_contract']
    expect(render(<ActionSelector />).queryByTestId('action-select')).not.toBeNull()
  })
})
