// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/no-empty-function */
import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { TaskPartRow } from '../components/garage/TaskPartRow'

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false, media: query, onchange: null,
      addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
    }),
  })
})
afterEach(cleanup)

const part = { localId: 'p1', name: 'Filtre', unitPrice: 12, quantity: 1 }

const renderRow = (onCommit = vi.fn()) => {
  render(
    <MantineProvider>
      <TaskPartRow part={part} onChange={() => {}} onCommit={onCommit} onRemove={() => {}} />
    </MantineProvider>,
  )
  return {
    onCommit,
    name: screen.getByLabelText('Désignation'),
    price: screen.getByLabelText('P.U.'),
    quantity: screen.getByLabelText('Qté'),
  }
}

describe('TaskPartRow : touche « Suivant » du clavier (story 5.7)', () => {
  it('shows « Suivant » then « OK » on the last field', () => {
    const { name, price, quantity } = renderRow()
    expect(name.getAttribute('enterkeyhint')).toBe('next')
    expect(price.getAttribute('enterkeyhint')).toBe('next')
    expect(quantity.getAttribute('enterkeyhint')).toBe('done')
  })

  it('moves Désignation → P.U. → Qté, then closes the keyboard and saves the part', () => {
    const { onCommit, name, price, quantity } = renderRow()
    name.focus()
    fireEvent.keyDown(name, { key: 'Enter' })
    expect(document.activeElement).toBe(price)
    fireEvent.keyDown(price, { key: 'Enter' })
    expect(document.activeElement).toBe(quantity)
    onCommit.mockClear()
    fireEvent.keyDown(quantity, { key: 'Enter' })
    expect(document.activeElement).not.toBe(quantity)
    expect(onCommit).toHaveBeenCalledTimes(1)
  })

  it('ignores other keys', () => {
    const { name } = renderRow()
    name.focus()
    fireEvent.keyDown(name, { key: 'a' })
    expect(document.activeElement).toBe(name)
  })
})
