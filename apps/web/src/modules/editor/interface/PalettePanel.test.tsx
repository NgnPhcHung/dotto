// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createEditorService } from '../application/editor.service.ts'
import { EditorProvider } from './EditorContext.tsx'
import { PalettePanel } from './PalettePanel.tsx'

afterEach(cleanup)

const setup = () => {
  const service = createEditorService({
    now: () => new Date('2026-11-28T10:00:00.000Z'),
    newId: () => 'layer1',
    setTimer: () => 0,
    clearTimer: () => undefined,
  })
  render(
    <EditorProvider service={service}>
      <PalettePanel />
    </EditorProvider>,
  )
  return service
}

describe('PalettePanel', () => {
  it('keeps one swatch when the same color is added twice', () => {
    const service = setup()
    const add = screen.getByRole('button', { name: 'Add current color' })
    fireEvent.click(add)
    fireEvent.click(add)
    expect(service.getSnapshot().document.palette).toEqual(['#000000ff'])
    expect(screen.getAllByRole('button', { name: /^Remove color/ })).toHaveLength(1)
  })

  it('sets the active color from the alpha slider', () => {
    const service = setup()
    fireEvent.change(screen.getByLabelText('Alpha'), { target: { value: '128' } })
    expect(service.getSnapshot().activeColor).toBe('#00000080')
  })

  it('marks the swatch of the active color as selected', () => {
    setup()
    fireEvent.click(screen.getByRole('button', { name: 'Add current color' }))
    expect(
      screen
        .getByRole('button', { name: 'Use color #000000ff' })
        .classList.contains('palette__pick--selected'),
    ).toBe(true)
  })

  it('disables Add when the color is already in the palette', () => {
    setup()
    const add = screen.getByRole('button', { name: 'Add current color' })
    expect(add.hasAttribute('disabled')).toBe(false)
    fireEvent.click(add)
    expect(add.hasAttribute('disabled')).toBe(true)
  })

  it('shows the active color in the color input', () => {
    const service = setup()
    act(() => {
      service.setActiveColor('#112233ff')
    })
    expect(screen.getByDisplayValue('#112233')).toBeTruthy()
  })

  it('shows the hex in a tooltip after hovering a swatch', () => {
    vi.useFakeTimers()
    try {
      setup()
      fireEvent.click(screen.getByRole('button', { name: 'Add current color' }))
      fireEvent.pointerEnter(screen.getByRole('button', { name: 'Use color #000000ff' }), {
        pointerType: 'mouse',
      })
      act(() => vi.advanceTimersByTime(400))
      expect(screen.getByRole('tooltip').textContent).toBe('#000000ff')
    } finally {
      vi.useRealTimers()
    }
  })
})
