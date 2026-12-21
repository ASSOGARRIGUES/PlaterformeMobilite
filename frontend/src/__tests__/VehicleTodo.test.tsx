// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/no-empty-function */
import { describe, it, expect, afterEach, beforeAll } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import VehicleTodo, { isBlockedAway } from '../components/Vehicle/VehicleTodo'
import { VehicleTodoKindEnum } from '../types/schema.d'

const show = (todo: Parameters<typeof VehicleTodo>[0]['todo'], compact = false, rented = false) =>
  render(<MantineProvider><VehicleTodo todo={todo} compact={compact} rented={rented} /></MantineProvider>)

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({ matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false }),
  })
})
afterEach(cleanup)

describe('VehicleTodo (story 5.3)', () => {
  it('stop : « Empêche la MàD » et le libellé dessous ; sur téléphone, la marque seule', () => {
    show({ kind: VehicleTodoKindEnum.stop, label: 'CT expiré le 01/01/2026.' })
    expect(screen.getByText('Empêche la MàD')).toBeTruthy()
    expect(screen.getByText('CT expiré le 01/01/2026.')).toBeTruthy()
    cleanup()
    show({ kind: VehicleTodoKindEnum.stop, label: 'CT expiré le 01/01/2026.' }, true)
    expect(screen.getByText('Empêche la MàD')).toBeTruthy()
    expect(screen.queryByText('CT expiré le 01/01/2026.')).toBeNull()
  })

  it('stop sur un véhicule en MàD : « En MàD malgré un blocage », comme au tableau de bord', () => {
    show({ kind: VehicleTodoKindEnum.stop, label: '2 travaux' }, false, true)
    expect(screen.getByText('En MàD malgré un blocage')).toBeTruthy()
    expect(screen.queryByText('Empêche la MàD')).toBeNull()
    cleanup()
    show({ kind: VehicleTodoKindEnum.stop, label: '2 travaux' }, true, true)
    expect(screen.getByText('En MàD malgré un blocage')).toBeTruthy()
    cleanup()
    show({ kind: VehicleTodoKindEnum.soon, label: '2 travaux' }, false, true)
    expect(screen.getByText('2 travaux')).toBeTruthy()
  })

  it('fond rouge : en MàD et un point qui empêche la MàD, seulement', () => {
    const stop = { kind: VehicleTodoKindEnum.stop, label: 'x' }
    expect(isBlockedAway({ status: 'rented', todo: stop })).toBe(true)
    expect(isBlockedAway({ status: 'maintenance', todo: stop })).toBe(false)
    expect(isBlockedAway({ status: 'rented', todo: { kind: VehicleTodoKindEnum.soon, label: 'x' } })).toBe(false)
    expect(isBlockedAway({ status: 'rented', todo: null })).toBe(false)
  })

  it('soon et open : le libellé', () => {
    show({ kind: VehicleTodoKindEnum.soon, label: '2 travaux' })
    expect(screen.getByText('2 travaux')).toBeTruthy()
    expect(screen.queryByText('Empêche la MàD')).toBeNull()
    cleanup()
    show({ kind: VehicleTodoKindEnum.open, label: 'Fiche ouverte' })
    expect(screen.getByText('Fiche ouverte')).toBeTruthy()
  })

  it('rien : un tiret sur PC, rien sur téléphone', () => {
    show(null)
    expect(screen.getByText('—')).toBeTruthy()
    cleanup()
    show(null, true)
    expect(screen.queryByText('—')).toBeNull()
  })
})
