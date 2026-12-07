// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createEditorService } from '../application/editor.service.ts'
import { EditorProvider } from './EditorContext.tsx'
import { ToolRail } from './ToolRail.tsx'

const setup = () => {
  let nextId = 0
  const service = createEditorService(
    {
      now: () => new Date('2026-11-28T10:00:00.000Z'),
      newId: () => `layer${++nextId}`,
      setTimer: () => 0,
      clearTimer: () => undefined,
    },
    { width: 32, height: 32 },
  )
  render(
    <EditorProvider service={service}>
      <ToolRail />
    </EditorProvider>,
  )
  return service
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('ToolRail', () => {
  it('sets the tool when its button is clicked', () => {
    const service = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Eraser' }))
    expect(service.getSnapshot().activeTool).toBe('eraser')
  })

  it('marks only the active tool as pressed', () => {
    setup()
    fireEvent.click(screen.getByRole('button', { name: 'Line' }))
    const pressed = screen
      .getAllByRole('button')
      .filter((b) => b.getAttribute('aria-pressed') === 'true')
      .map((b) => b.getAttribute('aria-label'))
    expect(pressed).toEqual(['Line'])
  })

  it('shows a tooltip with the label and shortcut on hover', () => {
    vi.useFakeTimers()
    setup()
    const button = screen.getByRole('button', { name: 'Eraser' })
    expect(button.hasAttribute('title')).toBe(false)
    fireEvent.pointerEnter(button, { pointerType: 'mouse' })
    act(() => vi.advanceTimersByTime(400))
    const tip = screen.getByRole('tooltip')
    expect(tip.textContent).toContain('Eraser')
    expect(tip.querySelector('kbd')?.textContent).toBe('E')
    expect(button.getAttribute('aria-keyshortcuts')).toBe('E')
  })

  describe.each([
    { compact: true, placement: 'bottom' },
    { compact: false, placement: 'right' },
  ])('when compact is $compact', ({ compact, placement }) => {
    afterEach(() => vi.unstubAllGlobals())

    it(`places the tooltip ${placement}`, () => {
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: compact && query === '(max-width: 820px)',
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }))
      vi.useFakeTimers()
      setup()
      fireEvent.pointerEnter(screen.getByRole('button', { name: 'Eraser' }), {
        pointerType: 'mouse',
      })
      act(() => vi.advanceTimersByTime(400))
      expect(screen.getByRole('tooltip').classList.contains(`tooltip--${placement}`)).toBe(true)
    })
  })
})
