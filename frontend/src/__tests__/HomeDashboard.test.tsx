// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'

let permissions: string[] = []
let isLoading = false
vi.mock('../hooks/useAccessControl', () => ({
  default: () => ({ isAuthorized: (perm: string | true) => perm === true || permissions.includes(perm), isLoading }),
}))
vi.mock('../pages/garage/GarageHome', () => ({ default: () => <div>garage</div> }))
vi.mock('../pages/dashboard/Dashboard', () => ({ default: () => <div>contrats</div> }))

import HomeDashboard from '../pages/dashboard/HomeDashboard'

const home = (perms: string[]) => {
  permissions = perms
  render(<HomeDashboard />)
  return screen.queryByText(/garage|contrats/)?.textContent ?? null
}

afterEach(() => {
  cleanup()
  isLoading = false
})

describe('accueil /', () => {
  it('garagiste : tableau du garage', () => {
    expect(home(['garage.view_dashboard', 'garage.view_vehicle', 'garage.manage_intervention'])).toBe('garage')
  })

  it('référent (garage.view_dashboard sans manage_intervention) : tableau des contrats', () => {
    expect(home(['garage.view_dashboard', 'garage.view_vehicle', 'api.view_contract'])).toBe('contrats')
  })

  it('les deux rôles : garagiste', () => {
    expect(home(['garage.view_dashboard', 'garage.manage_intervention', 'api.view_contract'])).toBe('garage')
  })

  it('manage_intervention sans view_dashboard : contrats ; rien tant que les droits chargent', () => {
    expect(home(['garage.manage_intervention'])).toBe('contrats')
    cleanup()
    isLoading = true
    expect(home(['garage.view_dashboard', 'garage.manage_intervention'])).toBeNull()
  })
})
