// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createEditorService } from '../application/editor.service.ts'
import { EditorProvider } from './EditorContext.tsx'
import { ToolRail } from './ToolRail.tsx'

const setup = (onPick?: () => void) => {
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
      <ToolRail onPick={onPick} />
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

  it('picks the select tool from its button', () => {
    const service = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Select' }))
    expect(service.getSnapshot().activeTool).toBe('select')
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
    expect(tip.className).toContain('tooltip--right')
    expect(tip.textContent).toContain('Eraser')
    expect(tip.querySelector('kbd')?.textContent).toBe('E')
    expect(button.getAttribute('aria-keyshortcuts')).toBe('E')
  })

  it('sets the brush size from the control', () => {
    const service = setup()
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Brush size' }), {
      target: { value: '5' },
    })
    expect(service.getSnapshot().brushSize).toBe(5)
  })

  it('sets mobile and autofill friendly attributes on the brush size input', () => {
    setup()
    const input = screen.getByRole('spinbutton', { name: 'Brush size' })
    expect(input.getAttribute('inputmode')).toBe('numeric')
    expect(input.getAttribute('name')).toBe('brush-size')
    expect(input.getAttribute('autocomplete')).toBe('off')
  })

  it('shows the brush size for the eraser too', () => {
    const service = setup()
    act(() => service.setActiveTool('eraser'))
    expect(screen.queryByRole('spinbutton', { name: 'Brush size' })).not.toBeNull()
  })

  it('does not call onPick on a size change', () => {
    const onPick = vi.fn()
    setup(onPick)
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Brush size' }), {
      target: { value: '7' },
    })
    expect(onPick).not.toHaveBeenCalled()
  })

  it('replaces 5 with 3 by Backspace then typing', async () => {
    const user = userEvent.setup()
    const service = setup()
    act(() => service.setBrushSize(5))
    const input = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Brush size' })
    await user.click(input)
    await user.keyboard('{Backspace}3')
    expect(service.getSnapshot().brushSize).toBe(3)
    expect(input.value).toBe('3')
  })

  it('shows what is typed while focused and the clamped size after blur', async () => {
    const user = userEvent.setup()
    const service = setup()
    act(() => service.setBrushSize(1))
    const input = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Brush size' })
    await user.click(input)
    await user.keyboard('{Backspace}50')
    expect(input.value).toBe('50')
    await user.tab()
    expect(input.value).toBe('32')
  })

  it('follows the service while the field is not focused', () => {
    const service = setup()
    act(() => service.setBrushSize(6))
    expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Brush size' }).value).toBe('6')
  })

  it('shows the service size after a change from elsewhere while a draft is typed', async () => {
    const user = userEvent.setup()
    const service = setup()
    const input = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Brush size' })
    await user.click(input)
    await user.keyboard('{Backspace}50')
    expect(input.value).toBe('50')
    act(() => service.setBrushSize(31))
    expect(input.value).toBe('31')
    act(() => service.setBrushSize(32))
    expect(input.value).toBe('32')
  })

  it('names Alt + scroll and the [ ] keys in the brush size tooltip', () => {
    vi.useFakeTimers()
    setup()
    const input = screen.getByRole('spinbutton', { name: 'Brush size' })
    fireEvent.pointerEnter(input, { pointerType: 'mouse' })
    act(() => vi.advanceTimersByTime(400))
    const tip = screen.getByRole('tooltip')
    expect(tip.textContent).toContain('Alt + scroll')
    expect(tip.querySelector('kbd')?.textContent).toBe('[ ]')
    expect(input.getAttribute('aria-keyshortcuts')).toBe('[ ]')
    expect(input.getAttribute('aria-describedby')).toBe(tip.id)
  })

  it.each(['line', 'rect', 'fill', 'picker'] as const)('hides the brush size for %s', (tool) => {
    const service = setup()
    expect(screen.queryByRole('spinbutton', { name: 'Brush size' })).not.toBeNull()
    act(() => service.setActiveTool(tool))
    expect(screen.queryByRole('spinbutton', { name: 'Brush size' })).toBeNull()
  })
})
