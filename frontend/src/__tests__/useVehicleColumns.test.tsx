// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'

let permissions: string[] = []
vi.mock('@refinedev/core', () => ({ useGetIdentity: () => ({ data: { id: 7 } }) }))
vi.mock('../hooks/useAccessControl', () => ({
  default: () => ({ isAuthorized: (perm: string) => permissions.includes(perm), isLoading: false }),
}))
vi.mock('../context/UserActionsProvider', () => ({
  useUserActions: () => ({ actions: [{ id: 1 }, { id: 2 }], isFetching: false }),
}))

import { useVehicleColumns, vehicleColumnsKey } from '../hooks/vehicle/useVehicleColumns'

beforeEach(() => {
  localStorage.clear()
  permissions = ['garage.manage_intervention', 'garage.view_vehicle']
})

describe('useVehicleColumns (story 5.3)', () => {
  it('choix gardé pour l\'utilisateur, puis « Colonnes par défaut »', () => {
    const { result } = renderHook(() => useVehicleColumns())
    expect(result.current.visible).toEqual(['plate_model', 'action', 'status', 'kilometer', 'todo'])
    act(() => result.current.toggle('kilometer'))
    expect(result.current.visible).toEqual(['plate_model', 'action', 'status', 'todo'])
    expect(JSON.parse(localStorage.getItem(vehicleColumnsKey(7)) ?? 'null')).toEqual(['plate_model', 'action', 'status', 'todo'])
    expect(result.current.isDefault).toBe(false)
    act(() => result.current.reset())
    expect(result.current.visible).toEqual(['plate_model', 'action', 'status', 'kilometer', 'todo'])
    expect(localStorage.getItem(vehicleColumnsKey(7))).toBeNull()
  })

  it('la dernière colonne de plaque ne se masque pas', () => {
    const { result } = renderHook(() => useVehicleColumns())
    act(() => result.current.toggle('plate_model'))
    expect(result.current.visible).toContain('plate_model')
  })

  it('le choix gardé est relu au chargement', () => {
    localStorage.setItem(vehicleColumnsKey(7), JSON.stringify(['imat', 'todo']))
    const { result } = renderHook(() => useVehicleColumns())
    expect(result.current.visible).toEqual(['imat', 'todo'])
  })

  it('référent : les colonnes d\'avant', () => {
    permissions = ['garage.view_vehicle']
    const { result } = renderHook(() => useVehicleColumns())
    expect(result.current.visible).toEqual(['fleet_id', 'photo', 'type-icon', 'brand', 'modele', 'imat', 'status'])
    expect(result.current.defaultSort).toBe('fleet_id')
  })
})
