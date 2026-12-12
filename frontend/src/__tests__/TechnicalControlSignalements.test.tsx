// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/no-empty-function */
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'

vi.mock('@refinedev/core', () => ({ useList: () => ({ data: { data: [{ id: 3, name: 'Disques et plaquettes' }] } }) }))

import { SignalementStep } from '../components/garage/technicalControl/SignalementStep'
import {
  NEW_SIGNALEMENT, type SignalementDefect, defectMatchKey, newSignalementCount, signalementError, signalementsPayload, stepPayload, toStepDefects,
} from '../components/garage/technicalControl/signalementUtils'
import { SheetAccessContext, SheetLink } from '../components/garage/maintenance/TaskRowParts'
import { sheetLinkLabel, sheetRoute, signalementAuthor } from '../components/garage/maintenance/maintenanceUtils'
import { DefectSeverityEnum, MaintenanceSheetKindEnum } from '../types/schema.d'
import { MaintenanceSignalement, MaintenanceSummary, TechnicalControl } from '../types/garage'

beforeAll(() => {
  // Combobox de Mantine (Select) : jsdom n'a pas ResizeObserver
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({ matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false }),
  })
})
afterEach(cleanup)

const wrap = (ui: React.ReactNode) => render(<MantineProvider>{ui}</MantineProvider>)

describe('signalements de CT dans l’onglet Entretien (story 4.2)', () => {
  it('libellé et route du lien selon le genre', () => {
    const thisYear = new Date().getFullYear()
    expect(sheetLinkLabel(MaintenanceSheetKindEnum.technical_control, 12, `${thisYear}-04-24`)).toBe('CT du 24/04')
    expect(sheetLinkLabel(MaintenanceSheetKindEnum.technical_control, 12, `${thisYear - 1}-04-24`)).toBe(`CT du 24/04/${thisYear - 1}`)
    expect(sheetLinkLabel(MaintenanceSheetKindEnum.inspection, 12)).toBe('Contrôle #12')
    expect(sheetLinkLabel(MaintenanceSheetKindEnum.intervention, 12)).toBe('Fiche #12')
    expect(sheetRoute(4, MaintenanceSheetKindEnum.technical_control, 12)).toBe('/vehicle/4/technical-control/12')
    expect(sheetRoute(4, MaintenanceSheetKindEnum.inspection, 12)).toBe('/vehicle/4/inspection/12')
    expect(sheetRoute(4, MaintenanceSheetKindEnum.intervention, 12)).toBe('/garage/intervention/12')
  })

  it("auteur d'un signalement de CT : porté par le signalement", () => {
    const summary = { sheets: [{ id: 12, created_by_display: 'Auteur fiche' }] } as unknown as MaintenanceSummary
    const sig = { sheet_kind: MaintenanceSheetKindEnum.technical_control, sheet_id: 12, author_display: 'Karim T' } as unknown as MaintenanceSignalement
    expect(signalementAuthor(summary, sig)).toBe('Karim T')
  })

  it('sans view_technicalcontrol, le lien vers le CT est un simple texte', () => {
    const open = vi.fn()
    wrap(
      <SheetAccessContext.Provider value={(kind) => kind !== MaintenanceSheetKindEnum.technical_control}>
        <SheetLink sheetId={12} kind={MaintenanceSheetKindEnum.technical_control} date={`${new Date().getFullYear()}-04-24`} onOpenSheet={open} />
      </SheetAccessContext.Provider>,
    )
    expect(screen.getByText('CT du 24/04')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('avec le droit, le lien ouvre le CT', () => {
    const open = vi.fn()
    wrap(<SheetLink sheetId={12} kind={MaintenanceSheetKindEnum.technical_control} date={`${new Date().getFullYear()}-04-24`} onOpenSheet={open} />)
    fireEvent.click(screen.getByRole('button', { name: /CT du 24\/04/ }))
    expect(open).toHaveBeenCalledWith(12, MaintenanceSheetKindEnum.technical_control)
  })
})

describe('SignalementStep', () => {
  const defect = (extra: Partial<SignalementDefect>): SignalementDefect => ({
    key: 1, severity: DefectSeverityEnum.major, label: 'Disque usé', ...NEW_SIGNALEMENT, signalement: true, ...extra,
  })

  it('propose les majeures et critiques, cochées, avec plusieurs tâches du catalogue possibles', () => {
    const onChange = vi.fn()
    wrap(<SignalementStep vehicleType="voiture" onChange={onChange} defects={[
      defect({ key: 1 }),
      defect({ key: 2, severity: DefectSeverityEnum.minor, label: 'Feu mal orienté', signalement: false }),
      defect({ key: 3, severity: DefectSeverityEnum.critical, label: 'Freinage' }),
    ]} />)
    const boxes = screen.getAllByRole('checkbox')
    expect(boxes).toHaveLength(2)
    expect(boxes.every((b) => (b as HTMLInputElement).checked)).toBe(true)
    expect(screen.queryByText('Feu mal orienté')).toBeNull()
    fireEvent.click(boxes[0])
    expect(onChange).toHaveBeenCalledWith(1, { signalement: false })
    expect(screen.getAllByRole('textbox', { name: 'Tâches du catalogue' })).toHaveLength(2)
  })

  it('le signalement libre est un choix explicite, prérempli avec le libellé', () => {
    const onChange = vi.fn()
    const { rerender } = wrap(<SignalementStep vehicleType="voiture" onChange={onChange} defects={[defect({})]} />)
    expect(screen.queryByLabelText('Signalement libre : nom de la tâche')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Ajouter un signalement libre/ }))
    expect(onChange).toHaveBeenCalledWith(1, { free: true, freeName: 'Disque usé' })
    rerender(<MantineProvider><SignalementStep vehicleType="voiture" onChange={onChange} defects={[defect({ free: true, freeName: '' })]} showErrors /></MantineProvider>)
    expect(screen.getByText('Nom obligatoire')).toBeTruthy()
  })

  it('après une tentative, une défaillance cochée sans tâche affiche une erreur', () => {
    wrap(<SignalementStep vehicleType="voiture" onChange={vi.fn()} showErrors defects={[defect({})]} />)
    expect(screen.getByText(/Choisissez au moins une tâche du catalogue/)).toBeTruthy()
  })

  it('en modification, les signalements enregistrés sont en lecture seule et on peut en ajouter', () => {
    wrap(<SignalementStep vehicleType="voiture" onChange={vi.fn()} defects={[
      defect({ signalement: false, saved: [{ id: 5, catalogTaskId: 3, name: 'Disques et plaquettes' }] }),
      defect({ key: 2, label: 'Pneu', signalement: false, saved: [{ id: 6, catalogTaskId: null, name: 'Pneu', dismissedAt: '2026-11-02T10:00:00Z' }] }),
    ]} />)
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[]
    expect(boxes.every((b) => b.disabled && b.checked)).toBe(true)
    expect(screen.getByText('Signalement créé')).toBeTruthy()
    expect(screen.getByText('Écarté le 02/11/2026')).toBeTruthy()
    expect(screen.getAllByRole('textbox', { name: 'Ajouter des tâches du catalogue' })).toHaveLength(2)
    // Un signalement se retire ; un signalement écarté reste (trace de l'écartement)
    expect(screen.getByRole('button', { name: 'Retirer le signalement « Disques et plaquettes »' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Retirer le signalement « Pneu »' })).toBeNull()
  })

  it('retirer un signalement enregistré le sort de la liste', () => {
    const onChange = vi.fn()
    const saved = [{ id: 5, catalogTaskId: 3, name: 'Disques et plaquettes' }, { id: 6, catalogTaskId: null, name: 'Freins' }]
    wrap(<SignalementStep vehicleType="voiture" onChange={onChange} defects={[defect({ signalement: false, saved })]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Retirer le signalement « Freins »' }))
    expect(onChange).toHaveBeenCalledWith(1, { saved: [saved[0]] })
  })

  it('contre-visite : note sur une défaillance déjà signalée au CT d’origine', () => {
    wrap(<SignalementStep vehicleType="voiture" onChange={vi.fn()} defects={[defect({ signalement: false, alreadySignaledOn: '2026-10-01' })]} />)
    expect(screen.getByText('Déjà signalée sur le CT du 01/10/2026, signalement encore ouvert.')).toBeTruthy()
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false)
  })

  it('aucune défaillance majeure ou critique : rien', () => {
    const { container } = wrap(<SignalementStep vehicleType="voiture" onChange={vi.fn()} defects={[defect({ severity: DefectSeverityEnum.minor })]} />)
    expect(container.querySelector('input')).toBeNull()
  })
})

describe('signalementUtils', () => {
  const d = (extra: Partial<SignalementDefect>): SignalementDefect => ({
    key: 1, severity: DefectSeverityEnum.major, label: 'Disque usé', ...NEW_SIGNALEMENT, signalement: true, ...extra,
  })

  it('erreurs : cochée sans tâche, signalement libre sans nom ; rien si décochée ou mineure', () => {
    expect(signalementError(d({}))).toMatch(/au moins une tâche/)
    expect(signalementError(d({ free: true, freeName: ' ' }))).toMatch(/Nommez/)
    expect(signalementError(d({ taskIds: [3] }))).toBeNull()
    expect(signalementError(d({ free: true, freeName: 'Freins' }))).toBeNull()
    expect(signalementError(d({ signalement: false }))).toBeNull()
    expect(signalementError(d({ severity: DefectSeverityEnum.minor }))).toBeNull()
    expect(signalementError(d({ signalement: false, saved: [{ id: 5, catalogTaskId: 3, name: 'X' }] }))).toBeNull()
  })

  it('envoi : enregistrés par id, puis une entrée par tâche et le signalement libre', () => {
    const saved = [{ id: 5, catalogTaskId: 3, name: 'X' }]
    expect(signalementsPayload(d({ saved, taskIds: [4, 7], free: true, freeName: ' Freins ' }))).toEqual([
      { id: 5 }, { catalog_task: 4 }, { catalog_task: 7 }, { name: 'Freins' },
    ])
    // Défaillance déjà signalée (case grisée, non cochée) : les tâches ajoutées sont envoyées
    expect(signalementsPayload(d({ saved, taskIds: [4], signalement: false }))).toEqual([{ id: 5 }, { catalog_task: 4 }])
    expect(signalementsPayload(d({ taskIds: [4], signalement: false }))).toEqual([])
    expect(signalementsPayload(d({ severity: DefectSeverityEnum.minor, taskIds: [4] }))).toEqual([])
  })

  it("étape « suivi d'entretien » : défaillances du CT, envoi de toutes par id, décompte des nouveaux", () => {
    const control = {
      defects: [
        { id: 1, severity: DefectSeverityEnum.critical, label: 'Freins', code: '1.2', signalements: [] },
        { id: 2, severity: DefectSeverityEnum.major, label: 'Rotule', code: '', signalements: [{ id: 9, catalog_task: 4, catalog_task_name: 'Rotule', name: '', dismissed_at: null }] },
        { id: 3, severity: DefectSeverityEnum.minor, label: 'Essuie-glace', code: '', signalements: [] },
      ],
    } as unknown as TechnicalControl
    const steps = toStepDefects(control)
    expect(steps.map((s) => s.signalement)).toEqual([true, false, false])
    steps[0] = { ...steps[0], taskIds: [7, 8] }
    steps[1] = { ...steps[1], taskIds: [5] }
    expect(stepPayload(steps)).toEqual([
      { id: 1, severity: 'critical', label: 'Freins', code: '1.2', signalements: [{ catalog_task: 7 }, { catalog_task: 8 }] },
      { id: 2, severity: 'major', label: 'Rotule', code: '', signalements: [{ id: 9 }, { catalog_task: 5 }] },
      { id: 3, severity: 'minor', label: 'Essuie-glace', code: '', signalements: [] },
    ])
    expect(newSignalementCount(steps)).toBe(3)
  })

  it('rapprochement par code, sinon par libellé', () => {
    expect(defectMatchKey({ code: ' 1.1.14.a.2 ', label: 'A' })).toBe(defectMatchKey({ code: '1.1.14.A.2', label: 'B' }))
    expect(defectMatchKey({ code: '', label: 'Disque  usé' })).toBe(defectMatchKey({ label: 'disque usé' }))
  })
})
