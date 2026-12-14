// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/no-empty-function */
import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest'
import { render, screen, cleanup, act } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { MemoryRouter, useLocation } from 'react-router-dom'

const changeCurrentAction = vi.fn()
let isFetching = false
vi.mock('../context/UserActionsProvider', () => ({
  useUserActions: () => ({ actions: [{ id: 1 }, { id: 2 }], current_action: { id: 1 }, changeCurrentAction, isFetching }),
}))
import { ActionFromLink } from '../components/actions/ActionFromLink'

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({ matches: false, media: query, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {} }),
  })
})
beforeEach(() => {
  vi.clearAllMocks()
  isFetching = false
})
afterEach(cleanup)

const Page = () => {
  const { pathname, search } = useLocation()
  return <p>page {pathname + search}</p>
}
const tree = (url: string) => (
  <MantineProvider><MemoryRouter initialEntries={[url]}><ActionFromLink><Page /></ActionFromLink></MemoryRouter></MantineProvider>
)

describe("ActionFromLink (liens des e-mails)", () => {
  it.each([[0, 'réussi'], [1, 'échoué']])("attend le changement d'Action avant d'afficher la page (%s)", (callback) => {
    render(tree('/vehicle/12?action=2&tab=ct'))
    expect(screen.queryByText(/page/)).toBeNull()
    expect(changeCurrentAction).toHaveBeenCalledTimes(1)
    expect(changeCurrentAction.mock.calls[0][0]).toBe(2)
    act(() => changeCurrentAction.mock.calls[0][1 + callback]())
    expect(screen.getByText('page /vehicle/12?tab=ct')).toBeTruthy()
  })

  it.each(['1', '9', 'x'])("Action déjà active ou inconnue (%s) : la page s'ouvre sans changement", (id) => {
    render(tree(`/vehicle/12?action=${id}`))
    expect(screen.getByText('page /vehicle/12')).toBeTruthy()
    expect(changeCurrentAction).not.toHaveBeenCalled()
  })

  it('attend que les Actions soient chargées', () => {
    isFetching = true
    const { rerender } = render(tree('/vehicle/12?action=2'))
    expect(changeCurrentAction).not.toHaveBeenCalled()
    isFetching = false
    rerender(tree('/vehicle/12?action=2'))
    expect(changeCurrentAction).toHaveBeenCalledTimes(1)
  })

  it('sans paramètre : la page directement', () => {
    render(tree('/vehicle/12'))
    expect(screen.getByText('page /vehicle/12')).toBeTruthy()
  })
})
