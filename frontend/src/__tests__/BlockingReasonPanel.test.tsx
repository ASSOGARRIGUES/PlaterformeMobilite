// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/no-empty-function */
import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'

// Réponse de /return-check/ renvoyée par le faux useCustom
let returnCheck: unknown = undefined
vi.mock('@refinedev/core', () => ({
  useApiUrl: () => 'http://api',
  useCustom: () => ({ data: returnCheck === undefined ? undefined : { data: returnCheck }, isError: false }),
}))
const closeModal = vi.fn()
vi.mock('@mantine/modals', () => ({ closeModal: (id: string) => closeModal(id), openModal: vi.fn() }))

import { BlockingReasonPanel } from '../components/garage/BlockingReasonPanel'
import { BlockingDialog, getBlockingConditions, isRetry, silentIfBlocked } from '../hooks/garage/useBlockingPanel'
import ReturnMaintenanceAlert from '../components/contract/ReturnMaintenanceAlert'
import { BlockingCondition } from '../types/garage'

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({ matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false }),
  })
})
beforeEach(() => {
  vi.clearAllMocks()
  returnCheck = undefined
})
afterEach(cleanup)

const wrap = (ui: React.ReactNode) => render(<MantineProvider>{ui}</MantineProvider>)

const condition = (overrides: Partial<BlockingCondition> = {}): BlockingCondition => ({
  key: 'wear_critical:1:2', code: 'wear_critical', label: 'Freins : usure 1/10 mesurée le 01/12/2026, en dessous du seuil critique.',
  action: "Remplacer la pièce et valider l'intervention.", overridable: true, ...overrides,
})
const ctExpired = condition({ key: 'ct_expired', code: 'ct_expired', label: 'CT expiré.', action: 'Passer le CT.', overridable: false })
const blockedError = (conditions: BlockingCondition[]) => ({ response: { status: 400, data: { blocking_conditions: conditions } } })

describe('lecture du refus (story 4.4)', () => {
  it('extrait les conditions seulement d’un refus blocking_conditions', () => {
    expect(getBlockingConditions(blockedError([condition()]))).toHaveLength(1)
    expect(getBlockingConditions({ response: { data: { detail: 'x' } } })).toBeUndefined()
    expect(getBlockingConditions(new Error('réseau'))).toBeUndefined()
  })

  it('coupe la notification pour un blocage et pour le réessai, la garde sinon', () => {
    expect(silentIfBlocked(blockedError([condition()]))).toBe(false)
    expect(silentIfBlocked({ response: { data: {} } }, { override_reason: 'r' })).toBe(false)
    expect(silentIfBlocked({ response: { data: {} } }, { values: { override_reason: 'r' } })).toBe(false)
    expect(silentIfBlocked({ response: { data: {} } }, { price: 3 })).toBeUndefined()
    expect(isRetry({ override_reason: '' })).toBe(false)
  })
})

describe('BlockingReasonPanel', () => {
  const panel = (props: Partial<React.ComponentProps<typeof BlockingReasonPanel>> = {}) => wrap(
    <BlockingReasonPanel action="set_available" conditions={[condition()]} canOverride onClose={vi.fn()} onOverride={vi.fn()} {...props} />,
  )

  it('liste chaque condition et son action recommandée', () => {
    panel()
    expect(screen.getByText(condition().label)).toBeTruthy()
    expect(screen.getByText(condition().action)).toBeTruthy()
  })

  it('titre de l’action, nombre de problèmes et immatriculation (maquettes A1, B1)', () => {
    panel({ conditions: [condition(), ctExpired], vehicleLabel: 'AB-123-CD' })
    expect(screen.getByRole('heading', { name: 'Remise en disponible impossible' })).toBeTruthy()
    expect(screen.getByText(/2 problèmes à régler sur/)).toBeTruthy()
    expect(screen.getByText('AB-123-CD')).toBeTruthy()
  })

  it('l’étape de la raison a son propre titre (maquette A3)', () => {
    panel()
    fireEvent.click(screen.getByRole('button', { name: 'Forcer la disponibilité' }))
    expect(screen.getByRole('heading', { name: 'Outrepasser le blocage' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Remise en disponible impossible' })).toBeNull()
  })

  it('sans le droit : pas de bouton, le panneau dit qui peut outrepasser', () => {
    panel({ canOverride: false })
    expect(screen.queryByRole('button', { name: 'Forcer la disponibilité' })).toBeNull()
    expect(screen.getByText(/responsable garagiste ou un responsable référents/)).toBeTruthy()
  })

  it('non outrepassable : pas de bouton même pour un responsable', () => {
    panel({ conditions: [condition(), ctExpired] })
    expect(screen.queryByRole('button', { name: 'Forcer la disponibilité' })).toBeNull()
    expect(screen.getByText(/ne peut pas être outrepassé, même par un responsable/)).toBeTruthy()
  })

  it('au renouvellement non outrepassable, invite à clôturer le contrat', () => {
    panel({ action: 'renew', conditions: [ctExpired] })
    expect(screen.getByText(/clôturez le contrat/)).toBeTruthy()
  })

  it('report de la date de fin : jamais le mot « prolongation »', () => {
    panel({ action: 'extend' })
    expect(screen.getByRole('button', { name: 'Reporter malgré tout' })).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/prolong/i)
  })

  it('raison obligatoire avant d’outrepasser', () => {
    const onOverride = vi.fn()
    panel({ onOverride })
    fireEvent.click(screen.getByRole('button', { name: 'Forcer la disponibilité' }))
    const confirm = screen.getByRole('button', { name: 'Forcer la disponibilité' })
    expect((confirm as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Raison'), { target: { value: '  Pièce commandée  ' } })
    fireEvent.click(confirm)
    expect(onOverride).toHaveBeenCalledWith('Pièce commandée')
  })
})

describe('BlockingDialog (réessai)', () => {
  const override = async (retry: (reason: string) => Promise<unknown>) => {
    wrap(<BlockingDialog action="create" initial={[condition()]} canOverride retry={retry} />)
    fireEvent.click(screen.getByRole('button', { name: 'Créer le contrat malgré tout' }))
    fireEvent.change(screen.getByLabelText('Raison'), { target: { value: 'Trajet court validé' } })
    fireEvent.click(screen.getByRole('button', { name: 'Créer le contrat malgré tout' }))
  }

  it('renvoie la requête avec la raison et ferme le panneau', async () => {
    const retry = vi.fn().mockResolvedValue({})
    await override(retry)
    await waitFor(() => expect(closeModal).toHaveBeenCalledWith('blocking-reasons'))
    expect(retry).toHaveBeenCalledWith('Trajet court validé')
  })

  it('une erreur du second envoi s’affiche dans le panneau, la raison est gardée', async () => {
    await override(vi.fn().mockRejectedValue({ response: { status: 400, data: { detail: 'Le contrat chevauche un autre contrat.' } } }))
    expect(await screen.findByText('Le contrat chevauche un autre contrat.')).toBeTruthy()
    expect((screen.getByLabelText('Raison') as HTMLTextAreaElement).value).toBe('Trajet court validé')
    expect(closeModal).not.toHaveBeenCalled()
  })

  it('si une condition ne s’outrepasse plus, revient aux raisons sans bouton', async () => {
    await override(vi.fn().mockRejectedValue(blockedError([ctExpired])))
    expect(await screen.findByText('CT expiré.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Créer le contrat malgré tout' })).toBeNull()
  })
})

describe('ReturnMaintenanceAlert (clôture)', () => {
  it('rien à annoncer sans condition', () => {
    returnCheck = { blocking_conditions: [], overrides: [] }
    wrap(<ReturnMaintenanceAlert contractId={1} endKilometer={12000} />)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByText(/maintenance/)).toBeNull()
  })

  it('annonce la maintenance, ses raisons et l’outrepassement du contrat, sans choix', () => {
    returnCheck = {
      blocking_conditions: [condition()],
      overrides: [{ reason: 'Pièce commandée', created_at: '2026-12-01T10:00:00Z', created_by: 'Rémi Test' }],
    }
    wrap(<ReturnMaintenanceAlert contractId={1} endKilometer={12000} />)
    expect(screen.getByText('À la clôture, ce véhicule passera en maintenance')).toBeTruthy()
    expect(screen.getByText(condition().label)).toBeTruthy()
    expect(screen.getByText('« Pièce commandée »')).toBeTruthy()
    expect(screen.getByText(/Rémi Test, le 01\/12\/2026/)).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.queryByRole('radio')).toBeNull()
  })
})
