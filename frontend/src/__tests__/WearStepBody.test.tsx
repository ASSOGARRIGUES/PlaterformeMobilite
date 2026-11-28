// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/no-empty-function */
import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest'
import { render, screen, cleanup, within } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { WearStepBody } from '../components/garage/inspection/WearStepBody'
import { MeasurableTask } from '../types/garage'

const config = { wear_critical_threshold: 2, wear_alert_threshold: 5 }
const makeTasks = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i + 1, name: `Tâche ${i + 1}`, icon: 'tool' })) as unknown as MeasurableTask[]

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({ matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false }),
  })
})
afterEach(cleanup)

/** Cartes affichées (hors calque de mesure). */
const visible = () => within(screen.getByTestId('wear-cards'))

function renderPage(count: number, page: number, pageSizes = [2, 2, 2], values: Record<number, number> = {}) {
  render(
    <MantineProvider>
      <WearStepBody tasks={makeTasks(count)} values={values} onSet={() => {}} page={page} pageSizes={pageSizes} onPageSizes={() => {}} input="segments" config={config} />
    </MantineProvider>,
  )
  return screen.queryAllByRole('radiogroup').map((group) => group.getAttribute('aria-label'))
}

describe('WearStepBody pagination', () => {
  it.each([
    [1, 0, ['Tâche 1']],
    [2, 0, ['Tâche 1', 'Tâche 2']],
    [3, 0, ['Tâche 1', 'Tâche 2']],
    [3, 1, ['Tâche 3']],
    [5, 0, ['Tâche 1', 'Tâche 2']],
    [5, 1, ['Tâche 3', 'Tâche 4']],
    [5, 2, ['Tâche 5']],
  ])('%i tasks, page %i -> %j', (count, page, expected) => {
    expect(renderPage(count, page)).toEqual(expected)
  })

  it('follows the measured page sizes, and shows one card per page until they are measured', () => {
    expect(renderPage(5, 0, [3, 2])).toEqual(['Tâche 1', 'Tâche 2', 'Tâche 3'])
    cleanup()
    expect(renderPage(3, 1, [])).toEqual(['Tâche 2'])
  })

  it('shows the page dots only when there are several pages', () => {
    renderPage(2, 0)
    expect(screen.queryByText(/Page \d sur/)).toBeNull()
    cleanup()
    renderPage(3, 0)
    expect(screen.getByText('Page 1 sur 2')).toBeTruthy()
  })

  it('keeps the step with an empty state when the vehicle type has no measurable task', () => {
    expect(renderPage(0, 0)).toEqual([])
    expect(screen.getByText("Aucune mesure d'usure pour ce type de véhicule.")).toBeTruthy()
    expect(screen.getByText("Passez à l'étape suivante.")).toBeTruthy()
  })

  it('shows the last measurement line only on the single-task card', () => {
    render(
      <MantineProvider>
        <WearStepBody tasks={makeTasks(1)} values={{}} onSet={() => {}} page={0} pageSizes={[2]} onPageSizes={() => {}} input="segments" config={config} last={{ 1: { level: 9, date: '2026-01-01' } }} />
      </MantineProvider>,
    )
    expect(visible().getByText(/Dernier relevé : Bon état \(9\/10\)/)).toBeTruthy()
  })

  const renderWithLast = (count: number, values: Record<number, number>, input: 'slider' | 'segments' = 'slider') =>
    render(
      <MantineProvider>
        <WearStepBody
          tasks={makeTasks(count)}
          values={values}
          onSet={() => {}}
          page={0}
          pageSizes={[2]}
          onPageSizes={() => {}}
          input={input}
          config={config}
          last={{ 1: { level: 2, date: '2026-01-05' }, 2: { level: 8, date: '2026-01-05' } }}
        />
      </MantineProvider>,
    )

  it('keeps the detailed last measurement line to the single-task card, but marks every slider', () => {
    renderWithLast(2, {})
    expect(visible().queryByText(/Dernier relevé :/)).toBeNull()
    expect(visible().getAllByTestId('wear-last-marker')).toHaveLength(2)
    expect(visible().getAllByText(/5 janv/)).toHaveLength(2)
  })

  it('warns when the value is in a better zone than the last measurement', () => {
    renderWithLast(2, { 1: 7, 2: 9 }) // tâche 1 : critique -> bon ; tâche 2 : bon -> bon
    expect(visible().getAllByTestId('wear-improved-warning')).toHaveLength(1)
    expect(visible().getByText("Attention : meilleur état qu'au dernier relevé")).toBeTruthy()
  })

  it('stays quiet when worse, within the same zone or unmeasured', () => {
    renderWithLast(2, { 1: 1, 2: 3 }) // tâche 1 : critique -> critique ; tâche 2 : bon -> à surveiller
    expect(visible().queryByTestId('wear-improved-warning')).toBeNull()
    cleanup()
    renderWithLast(2, {})
    expect(visible().queryByTestId('wear-improved-warning')).toBeNull()
  })

  it('also warns with the segment input', () => {
    renderWithLast(1, { 1: 8 }, 'segments')
    expect(visible().getAllByTestId('wear-improved-warning')).toHaveLength(1)
  })
})

describe('WearStepBody measured pagination', () => {
  // jsdom ne calcule aucune mise en page : on simule la zone visible du stepper et la hauteur des cartes.
  let available = 450
  let observerCallback: (() => void) | null = null

  function renderMeasured(values: Record<number, number>, onPageSizes: (sizes: number[]) => void) {
    return render(
      <MantineProvider>
        <div className="mantine-ScrollArea-viewport">
          <WearStepBody tasks={makeTasks(5)} values={values} onSet={() => {}} page={0} pageSizes={[]} onPageSizes={onPageSizes} input="segments" config={config} />
        </div>
      </MantineProvider>,
    )
  }

  beforeAll(() => {
    vi.stubGlobal('ResizeObserver', class { constructor(cb: () => void) { observerCallback = cb } observe() {} disconnect() {} })
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(140)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const bottom = this.classList.contains('mantine-ScrollArea-viewport') ? available : 0
      return { top: 0, bottom, left: 0, right: 360, width: 360, height: bottom, x: 0, y: 0, toJSON: () => ({}) } as DOMRect
    })
  })

  it('fits as many cards as the visible area allows, from the measured card height', () => {
    available = 450
    const onPageSizes = vi.fn()
    renderMeasured({}, onPageSizes)
    expect(onPageSizes).toHaveBeenLastCalledWith([3, 2]) // 3 × 140 + 2 × 12 = 444 <= 450
  })

  it('recomputes when the visible area changes (keyboard, rotation, alert), not when a value changes', () => {
    available = 450
    const onPageSizes = vi.fn()
    const { rerender } = renderMeasured({}, onPageSizes)
    onPageSizes.mockClear()
    // Une saisie (la carte pourrait grandir) : pas de nouveau découpage
    rerender(
      <MantineProvider>
        <div className="mantine-ScrollArea-viewport">
          <WearStepBody tasks={makeTasks(5)} values={{ 1: 8 }} onSet={() => {}} page={0} pageSizes={[]} onPageSizes={onPageSizes} input="segments" config={config} />
        </div>
      </MantineProvider>,
    )
    expect(onPageSizes).not.toHaveBeenCalled()
    // La zone rétrécit (clavier ouvert) : nouveau découpage
    available = 300
    observerCallback?.()
    expect(onPageSizes).toHaveBeenLastCalledWith([2, 2, 1])
  })
})
