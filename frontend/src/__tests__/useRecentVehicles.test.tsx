// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, renderHook } from '@testing-library/react'

let identity: { id: number } | undefined = { id: 7 }
vi.mock('@refinedev/core', () => ({ useGetIdentity: () => ({ data: identity }) }))

import { pushRecentVehicle, readRecentVehicles, recentVehiclesKey, useRecentVehicles } from '../hooks/garage/useRecentVehicles'

const v = (id: number) => ({ id, imat: `AA-${id}`, label: 'Renault Clio', openedAt: '2026-12-18T08:00:00Z' })

beforeEach(() => {
  localStorage.clear()
  identity = { id: 7 }
})

describe('pushRecentVehicle', () => {
  it('ajoute en tête, sans doublon, 5 au plus', () => {
    let list = [1, 2, 3, 4, 5].map(v)
    list = pushRecentVehicle(list, v(3))
    expect(list.map((x) => x.id)).toEqual([3, 1, 2, 4, 5])
    list = pushRecentVehicle(list, v(6))
    expect(list.map((x) => x.id)).toEqual([6, 3, 1, 2, 4])
  })
})

describe('readRecentVehicles', () => {
  it('JSON cassé, absent ou mal formé : liste vide', () => {
    expect(readRecentVehicles('absent')).toEqual([])
    localStorage.setItem('k', '{pas du json')
    expect(readRecentVehicles('k')).toEqual([])
    localStorage.setItem('k', JSON.stringify({ id: 1 }))
    expect(readRecentVehicles('k')).toEqual([])
    localStorage.setItem('k', JSON.stringify([v(1), { id: 'x' }]))
    expect(readRecentVehicles('k')).toEqual([v(1)])
  })
})

describe('useRecentVehicles', () => {
  it('écrit sous la clé de l\'utilisateur, seulement id, immatriculation, libellé et date', () => {
    const { result } = renderHook(() => useRecentVehicles())
    act(() => result.current.addRecentVehicle({ id: 1, imat: 'AA-1', label: 'Renault Clio' }))
    act(() => result.current.addRecentVehicle({ id: 2, imat: 'AA-2', label: 'Peugeot 208' }))
    act(() => result.current.addRecentVehicle({ id: 1, imat: 'AA-1', label: 'Renault Clio' }))
    expect(result.current.vehicles.map((x) => x.id)).toEqual([1, 2])
    const stored = JSON.parse(localStorage.getItem(recentVehiclesKey(7)) ?? '[]')
    expect(Object.keys(stored[0]).sort()).toEqual(['id', 'imat', 'label', 'openedAt'])
    act(() => result.current.removeRecentVehicles([2]))
    expect(readRecentVehicles(recentVehiclesKey(7)).map((x) => x.id)).toEqual([1])
  })

  it('stockage plein : pas d\'exception, la liste reste à l\'écran', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError')
    })
    const { result } = renderHook(() => useRecentVehicles())
    act(() => result.current.addRecentVehicle({ id: 1, imat: 'AA-1', label: 'Renault Clio' }))
    expect(result.current.vehicles.map((x) => x.id)).toEqual([1])
    setItem.mockRestore()
  })

  it('un autre utilisateur ne voit pas la liste ; rien d\'écrit sans identité', () => {
    localStorage.setItem(recentVehiclesKey(7), JSON.stringify([v(1)]))
    identity = { id: 8 }
    expect(renderHook(() => useRecentVehicles()).result.current.vehicles).toEqual([])
    identity = undefined
    const { result } = renderHook(() => useRecentVehicles())
    expect(result.current.ready).toBe(false)
    act(() => result.current.addRecentVehicle({ id: 2, imat: 'AA-2', label: 'X' }))
    expect(localStorage.length).toBe(1)
  })
})
