// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/no-empty-function */
import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import VehicleColumnsMenu from '../components/Vehicle/VehicleColumnsMenu'
import { VEHICLE_COLUMNS } from '../vehicleColumns'

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({ matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false }),
  })
})
afterEach(cleanup)

const available = VEHICLE_COLUMNS.filter((column) => ['plate_model', 'status', 'kilometer'].includes(column.key))

// B13 (story 5.3) : le menu des colonnes se manie au clavier seul. Entrée ou Espace sur un bouton déclenche son clic
// dans le navigateur ; jsdom ne le fait pas, d'où le clic pour ouvrir et pour cocher
describe('VehicleColumnsMenu au clavier (story 5.3, B13)', () => {
  it('le bouton est atteint par Tab, les flèches passent d\'une colonne à l\'autre, la colonne se coche', async () => {
    const onToggle = vi.fn()
    render(
      <MantineProvider>
        <VehicleColumnsMenu available={available} visible={['plate_model', 'status']} onToggle={onToggle} onReset={() => {}} isDefault />
      </MantineProvider>,
    )
    const trigger = screen.getByRole('button', { name: 'Choisir les colonnes' })
    expect(trigger.tabIndex).toBe(0)
    trigger.focus()
    fireEvent.click(trigger)

    const status = await screen.findByRole('menuitem', { name: 'Statut, affichée' })
    const kilometer = screen.getByRole('menuitem', { name: 'Kilométrage, masquée' })
    status.focus()
    fireEvent.keyDown(status, { key: 'ArrowDown' })
    await waitFor(() => expect(document.activeElement).toBe(kilometer))

    fireEvent.click(kilometer)
    expect(onToggle).toHaveBeenCalledWith('kilometer')

    // La dernière colonne de plaque ne se masque pas, et « Colonnes par défaut » est inactif sur les défauts
    expect(screen.getByRole('menuitem', { name: 'Plaque et modèle, affichée' }).hasAttribute('data-disabled')).toBe(true)
    expect(screen.getByRole('menuitem', { name: 'Colonnes par défaut' }).hasAttribute('data-disabled')).toBe(true)

    fireEvent.keyDown(kilometer, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menuitem', { name: 'Statut, affichée' })).toBeNull())
  })
})
