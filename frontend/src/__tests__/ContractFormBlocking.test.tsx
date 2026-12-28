// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/no-empty-function */
import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, configure } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { MemoryRouter } from 'react-router-dom'
import { ModalsProvider } from '@mantine/modals'
import { Refine } from '@refinedev/core'
import dayjs from 'dayjs'

vi.setConfig({ testTimeout: 20000 }) // formulaire complet : le premier rendu est lent
// Même raison pour les attentes (`findBy…`, `waitFor`) : 1 s par défaut, trop court pour ce formulaire quand la machine est
// chargée (suite Django en parallèle) ; c'est ce qui rendait le fichier instable, pas le code
configure({ asyncUtilTimeout: 5000 })

// Vrai formulaire, vrai Refine et vrai panneau ; seuls le réseau, les sélecteurs et les cartes sont remplacés.
const get = vi.fn()
vi.mock('../providers/rest-data-provider/utils', () => ({ axiosInstance: { get: (...args: unknown[]) => get(...args) } }))
const showNotification = vi.fn()
vi.mock('@mantine/notifications', () => ({ showNotification: (n: unknown) => showNotification(n) }))
let permissions: string[] = []
vi.mock('../hooks/useAccessControl', () => ({
  default: () => ({ isAuthorized: (perm: string) => permissions.includes(perm), isLoading: false }),
}))

const VEHICLES = [1, 2].map((id) => ({ id, imat: `AA-00${id}-AA`, kilometer: 10000 }))
vi.mock('../context/UserActionsProvider', () => ({ useUserActions: () => ({ current_action: { id: 1, name: 'A' }, actions: [] }) }))
let vehicleFilters: unknown
vi.mock('../components/Vehicle/VehicleSelect', () => ({
  default: ({ onChange, onChangeCompleteVehicle, filters }: { onChange: (v: string) => void; onChangeCompleteVehicle: (v: unknown) => void; filters: unknown }) => {
    vehicleFilters = filters
    return <>{VEHICLES.map((v) => <button key={v.id} onClick={() => { onChange(String(v.id)); onChangeCompleteVehicle(v) }}>véhicule {v.id}</button>)}</>
  },
}))
vi.mock('../components/beneficiary/BeneficiarySelect', () => ({
  default: ({ onChange }: { onChange: (v: string) => void }) => <button onClick={() => onChange('5')}>bénéficiaire</button>,
}))
vi.mock('../components/user/UserSelect', () => ({
  default: ({ onChange }: { onChange: (v: string) => void }) => <button onClick={() => onChange('7')}>référent</button>,
}))
vi.mock('../components/beneficiary/BeneficiaryCard', () => ({ default: () => null }))
vi.mock('../components/beneficiary/BeneficiaryBadge', () => ({ default: () => null }))
vi.mock('../components/Vehicle/VehicleCard', () => ({ default: () => null }))
vi.mock('@mantine/dates', () => ({
  DatePickerInput: ({ onChange }: { onChange: (v: Date[]) => void }) => (
    <button onClick={() => onChange([dayjs().add(30, 'day').toDate(), dayjs().add(90, 'day').toDate()])}>période</button>
  ),
}))

import ContractForm from '../pages/contract/ContractForm'
import { BlockingCondition } from '../types/garage'

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({ matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false }),
  })
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
  window.scrollTo = () => {}
  Element.prototype.scrollIntoView = () => {}
})

const condition = (key: string, overridable = true): BlockingCondition =>
  ({ key, code: key.split(':')[0], label: `Condition ${key}`, action: 'À faire.', overridable })
const wear = condition('wear_critical:1:2')
const km = condition('km_since_intervention:3')
const ctBeforeEnd = condition('ct_before_contract_end:4', false)

const END_DATE = dayjs().add(90, 'day').format('YYYY-MM-DD')
const create = vi.fn()
const custom = vi.fn()
const notify = vi.fn()
const SOURCE = {
  id: 9, vehicle: VEHICLES[0], beneficiary: { id: 5 }, referent: { id: 7 }, reason: 'job', price: 100, deposit: 315, discount: 0,
  start_kilometer: 9000, start_date: dayjs().subtract(30, 'day').format('YYYY-MM-DD'), end_date: dayjs().add(30, 'day').format('YYYY-MM-DD'),
}

/** Réponses successives de la vérification ; la dernière est répétée. */
const answers = (...list: BlockingCondition[][]) => {
  list.forEach((blocking_conditions) => get.mockResolvedValueOnce({ data: { blocking_conditions } }))
  get.mockResolvedValue({ data: { blocking_conditions: list[list.length - 1] } })
}
const blocked = (...blocking_conditions: BlockingCondition[]) => ({ message: 'json', statusCode: 400, response: { status: 400, data: { blocking_conditions } } })

beforeEach(() => {
  vi.resetAllMocks()
  permissions = ['garage.override_maintenance_block']
  create.mockResolvedValue({ data: { id: 12 } })
  custom.mockResolvedValue({ data: { id: 13 } })
})
afterEach(cleanup)

const renderForm = (id?: number) => render(
  <MantineProvider>
    <MemoryRouter>
    <ModalsProvider>
      <Refine
        dataProvider={{
          create, custom, getOne: async () => ({ data: SOURCE }), getList: async () => ({ data: [], total: 0 }),
          update: vi.fn(), deleteOne: vi.fn(), getApiUrl: () => 'http://api',
        } as never}
        routerProvider={{
          go: () => () => undefined, back: () => () => {}, Link: () => null,
          parse: () => () => ({ id, resource: { name: 'contract' }, action: 'create', params: {} }),
        } as never}
        notificationProvider={{ open: notify, close: () => {} }}
        resources={[{ name: 'contract', list: '/contract', create: '/contract/create', show: '/contract/:id' }]}
        options={{ disableTelemetry: true, reactQuery: { clientConfig: { defaultOptions: { queries: { retry: false } } } } }}
      >
        <ContractForm />
      </Refine>
    </ModalsProvider>
    </MemoryRouter>
  </MantineProvider>,
)

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const next = () => click('Étape suivante')
const at = (text: string) => screen.findByText(text)
const atPeriod = () => at('période')
const panelOpen = (title = 'Création du contrat impossible') => screen.findByRole('heading', { name: title })
const noPanel = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
const paramsOf = (call: number) => get.mock.calls[call][1].params

const fillTargets = (vehicle = 1) => { click('bénéficiaire'); click(`véhicule ${vehicle}`) }
const fillPeriod = () => {
  click('période')
  click('référent')
  fireEvent.change(screen.getByLabelText('Distance maximale'), { target: { value: '1000' } })
  fireEvent.click(screen.getByRole('textbox', { name: 'Motif' }))
  fireEvent.click(screen.getAllByRole('option', { hidden: true })[0])
}
const override = async (reason: string, force = 'Continuer malgré tout', title?: string) => {
  await panelOpen(title)
  click(force)
  fireEvent.change(screen.getByLabelText('Raison'), { target: { value: reason } })
  click(force)
  await noPanel()
}
/** De l'étape de la caution à l'enregistrement. */
const finish = async (renew = false) => {
  if (!renew) {
    fireEvent.click(await screen.findByRole('textbox', { name: /Mode de paiement/ }))
    fireEvent.click(screen.getByRole('option', { name: 'Espèces', hidden: true }))
  } else await screen.findByText(/Aucune caution/)
  next()
  fireEvent.click(await screen.findByRole('button', { name: 'Enregistrer' }))
}

describe('Création : blocage annoncé pendant la saisie', () => {
  it('story 5.3 : le choix du véhicule reste sur l’Action courante', () => {
    renderForm()
    expect(vehicleFilters).toContainEqual({ field: 'action', operator: 'eq', value: 1 })
  })

  it('sans blocage : deux vérifications puis une dernière avant l’envoi, sans raison', async () => {
    answers([])
    renderForm()
    fillTargets()
    next()
    await atPeriod()
    expect(get.mock.calls[0][0]).toBe('http://api/contract/blocking-check/')
    expect(paramsOf(0)).toEqual({ vehicle: '1', kilometer: undefined, end_date: undefined })
    fillPeriod()
    next()
    await finish()
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1))
    expect(paramsOf(1).end_date).toBe(END_DATE)
    expect(paramsOf(2).end_date).toBe(END_DATE)
    expect(create.mock.calls[0][0].variables.override_reason).toBeUndefined()
  })

  it('envoie le kilométrage initial seulement s’il est modifié, comme l’envoi final', async () => {
    answers([])
    renderForm()
    fillTargets()
    fireEvent.change(screen.getByLabelText('Kilométrage initial'), { target: { value: '14000' } })
    next()
    await atPeriod()
    expect(paramsOf(0).kilometer).toBe(14000)
  })

  it('étape 1, sans le droit : on ferme et on reste à l’étape', async () => {
    permissions = []
    answers([wear])
    renderForm()
    fillTargets()
    next()
    await panelOpen()
    expect(screen.getByText('AA-001-AA')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Continuer malgré tout' })).toBeNull()
    click('Fermer')
    await noPanel()
    expect(screen.getByText('véhicule 1')).toBeTruthy()
    expect(screen.queryByText('période')).toBeNull()
  })

  it('étape 2 : CT expirant avant la fin du contrat, non outrepassable', async () => {
    answers([], [ctBeforeEnd])
    renderForm()
    fillTargets()
    next()
    await atPeriod()
    fillPeriod()
    next()
    await panelOpen()
    expect(screen.getByText(ctBeforeEnd.label)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Continuer malgré tout' })).toBeNull()
    click('Fermer')
    await noPanel()
    expect(screen.getByText('période')).toBeTruthy()
  })

  it('raison donnée à l’étape 1 : gardée et envoyée avec le contrat, sans second panneau', async () => {
    answers([wear])
    renderForm()
    fillTargets()
    next()
    await override('Pièce commandée')
    await atPeriod()
    fillPeriod()
    next()
    await finish()
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1))
    expect(create.mock.calls[0][0].variables.override_reason).toBe('Pièce commandée')
    expect(get).toHaveBeenCalledTimes(3)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('une condition non vue rouvre le panneau, avec toutes les conditions actives', async () => {
    answers([wear], [wear, km])
    renderForm()
    fillTargets()
    next()
    await override('Pièce commandée')
    await atPeriod()
    fillPeriod()
    next()
    await panelOpen()
    expect(screen.getByText(wear.label)).toBeTruthy()
    expect(screen.getByText(km.label)).toBeTruthy()
    await override('Vidange prévue lundi')
    await finish()
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1))
    expect(create.mock.calls[0][0].variables.override_reason).toBe('Vidange prévue lundi')
  })

  it('juste avant l’envoi : une condition non vue rouvre le panneau, rien n’est envoyé avant la nouvelle raison', async () => {
    answers([wear], [wear], [wear, km])
    renderForm()
    fillTargets()
    next()
    await override('Pièce commandée')
    await atPeriod()
    fillPeriod()
    next()
    await finish()
    await panelOpen()
    expect(create).not.toHaveBeenCalled()
    await override('Les deux sont vues', 'Créer le contrat malgré tout')
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1))
    expect(create.mock.calls[0][0].variables.override_reason).toBe('Les deux sont vues')
  })

  it('refus du serveur malgré la raison gardée : le panneau s’ouvre, sans notification', async () => {
    answers([wear])
    create.mockRejectedValueOnce(blocked(wear, ctBeforeEnd))
    renderForm()
    fillTargets()
    next()
    await override('Pièce commandée')
    await atPeriod()
    fillPeriod()
    next()
    await finish()
    await panelOpen()
    expect(screen.getByText(ctBeforeEnd.label)).toBeTruthy()
    expect(notify).not.toHaveBeenCalled()
  })

  it('autre erreur à l’envoi avec la raison gardée : notifiée', async () => {
    answers([wear])
    create.mockRejectedValueOnce({ message: 'Le référent est inconnu', statusCode: 400, response: { status: 400, data: {} } })
    renderForm()
    fillTargets()
    next()
    await override('Pièce commandée')
    await atPeriod()
    fillPeriod()
    next()
    await finish()
    await waitFor(() => expect(notify).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' })))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('changer de véhicule oublie la raison et les conditions acceptées', async () => {
    answers([wear])
    renderForm()
    fillTargets()
    next()
    await override('Pièce commandée')
    await atPeriod()
    click('Retour')
    fillTargets(2)
    fillTargets(1) // même revenu au premier véhicule
    next()
    await panelOpen()
    expect(screen.queryByText('période')).toBeNull()
  })

  it('pas de double vérification pendant l’attente, saisie figée', async () => {
    let answer: (v: unknown) => void = () => {}
    get.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    renderForm()
    fillTargets()
    const button = screen.getByRole('button', { name: 'Étape suivante' }) as HTMLButtonElement
    fireEvent.click(button)
    await waitFor(() => expect(button.disabled).toBe(true))
    fireEvent.click(button)
    expect(get).toHaveBeenCalledTimes(1)
    expect(screen.getByLabelText('Kilométrage initial').matches(':disabled')).toBe(true)
    answer({ data: { blocking_conditions: [] } })
    await atPeriod()
  })

  it('échec réseau : message, on reste à l’étape et on peut réessayer', async () => {
    get.mockRejectedValueOnce({ message: 'Network Error', statusCode: 'ERR_NETWORK' })
    get.mockResolvedValue({ data: { blocking_conditions: [] } })
    renderForm()
    fillTargets()
    next()
    await waitFor(() => expect(showNotification).toHaveBeenCalledWith(expect.objectContaining({ title: 'Vérification du véhicule impossible' })))
    expect(screen.queryByText('période')).toBeNull()
    await waitFor(() => expect((screen.getByRole('button', { name: 'Étape suivante' }) as HTMLButtonElement).disabled).toBe(false))
    next()
    await atPeriod()
  })
})

describe('Renouvellement', () => {
  it('vérifie à la clôture avec le kilométrage final, garde la raison et l’envoie', async () => {
    answers([km])
    renderForm(9)
    await waitFor(() => expect((screen.getByLabelText('Kilométrage final') as HTMLInputElement).value).toBe('10000'))
    fireEvent.change(screen.getByLabelText('Kilométrage final'), { target: { value: '19000' } })
    next()
    await override('Vidange prévue lundi', 'Continuer malgré tout', 'Renouvellement impossible')
    expect(paramsOf(0)).toEqual({ renewed_from: 9, kilometer: 19000, end_date: undefined })
    await atPeriod()
    fillPeriod()
    next()
    await finish(true)
    await waitFor(() => expect(custom).toHaveBeenCalledTimes(1))
    expect(paramsOf(1)).toEqual({ renewed_from: 9, kilometer: 19000, end_date: END_DATE })
    expect(custom.mock.calls[0][0].url).toBe('http://api/contract/9/renew/')
    expect(custom.mock.calls[0][0].payload).toMatchObject({ override_reason: 'Vidange prévue lundi', closing: { end_kilometer: 19000 } })
    expect(get).toHaveBeenCalledTimes(3)
  })

  it('non outrepassable à la clôture : on reste à l’étape', async () => {
    answers([ctBeforeEnd])
    renderForm(9)
    await waitFor(() => expect((screen.getByLabelText('Kilométrage final') as HTMLInputElement).value).toBe('10000'))
    next()
    await panelOpen('Renouvellement impossible')
    expect(screen.queryByRole('button', { name: 'Continuer malgré tout' })).toBeNull()
    click('Fermer')
    await noPanel()
    expect(screen.getByLabelText('Kilométrage final')).toBeTruthy()
  })
})
