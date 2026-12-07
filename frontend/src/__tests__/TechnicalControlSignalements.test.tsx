// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/no-empty-function */
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'

vi.mock('@refinedev/core', () => ({ useList: () => ({ data: { data: [{ id: 3, name: 'Disques et plaquettes' }] } }) }))

import { SignalementStep, type SignalementDefect } from '../components/garage/technicalControl/SignalementStep'
import { SheetAccessContext, SheetLink } from '../components/garage/maintenance/TaskRowParts'
import { sheetLinkLabel, sheetRoute, signalementAuthor } from '../components/garage/maintenance/maintenanceUtils'
import { DefectSeverityEnum, MaintenanceSheetKindEnum } from '../types/schema.d'
import { MaintenanceSignalement, MaintenanceSummary } from '../types/garage'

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
    key: 1, severity: DefectSeverityEnum.major, label: 'Disque usé', signalement: true, catalogTaskId: null, saved: false, ...extra,
  })

  it('propose les majeures et critiques, cochées, avec libellé et tâche du catalogue', () => {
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
    expect(screen.getAllByRole('textbox', { name: 'Tâche du catalogue (facultatif)' })).toHaveLength(2)
  })

  it('en modification, un signalement enregistré est en lecture seule', () => {
    wrap(<SignalementStep vehicleType="voiture" onChange={vi.fn()} defects={[
      defect({ saved: true, catalogTaskName: 'Disques et plaquettes' }),
      defect({ key: 2, saved: true, dismissedAt: '2026-11-02T10:00:00Z', label: 'Pneu' }),
    ]} />)
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[]
    expect(boxes.every((b) => b.disabled)).toBe(true)
    expect(screen.getByText('Signalement créé')).toBeTruthy()
    expect(screen.getByText('Écarté le 02/11/2026')).toBeTruthy()
    expect(screen.queryByLabelText('Libellé du signalement')).toBeNull()
  })

  it('aucune défaillance majeure ou critique : rien', () => {
    const { container } = wrap(<SignalementStep vehicleType="voiture" onChange={vi.fn()} defects={[defect({ severity: DefectSeverityEnum.minor })]} />)
    expect(container.querySelector('input')).toBeNull()
  })
})
