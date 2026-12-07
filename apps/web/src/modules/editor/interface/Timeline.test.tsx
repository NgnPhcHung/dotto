// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createEditorService } from '../application/editor.service.ts'
import { EditorProvider } from './EditorContext.tsx'
import { Timeline } from './Timeline.tsx'

const scrollIntoView = vi.fn()
Element.prototype.scrollIntoView = scrollIntoView

const setup = (extraFrames: number) => {
  let nextId = 0
  const service = createEditorService({
    now: () => new Date('2026-11-28T10:00:00.000Z'),
    newId: () => `layer${++nextId}`,
    setTimer: () => 0,
    clearTimer: () => undefined,
  })
  for (let i = 0; i < extraFrames; i++) service.addFrame()
  const view = render(
    <EditorProvider service={service}>
      <Timeline />
    </EditorProvider>,
  )
  return Object.assign(service, { unmount: view.unmount })
}

const click = (name: string): void => {
  fireEvent.click(screen.getByRole('button', { name }))
}
const disabled = (name: string): boolean =>
  screen.getByRole('button', { name }).hasAttribute('disabled')

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  scrollIntoView.mockClear()
})

describe('Timeline', () => {
  it('adds a frame (F2) and marks the active cell with aria-current', () => {
    const service = setup(0)
    click('Add frame')
    expect(service.getSnapshot().activeFrame).toBe(1)
    expect(screen.getByRole('button', { name: 'Frame 2' }).getAttribute('aria-current')).toBe(
      'true',
    )
    expect(screen.getByText('2 / 2')).toBeTruthy()
  })

  it('duplicates a frame (F3)', () => {
    const service = setup(0)
    click('Duplicate frame')
    expect(service.getSnapshot().activeFrame).toBe(1)
    expect(screen.getAllByRole('button', { name: /^Frame \d$/ })).toHaveLength(2)
  })

  it('deletes a frame (F4) and disables delete with one frame', () => {
    setup(1)
    expect(disabled('Delete frame')).toBe(false)
    click('Delete frame')
    expect(disabled('Delete frame')).toBe(true)
  })

  it('moves a frame and disables move at the edges', () => {
    const service = setup(1)
    expect(disabled('Move frame right')).toBe(true)
    click('Move frame left')
    expect(service.getSnapshot().activeFrame).toBe(0)
    expect(disabled('Move frame left')).toBe(true)
  })

  it('clicking a cell selects the frame; prev and next wrap', () => {
    const service = setup(2)
    click('Frame 1')
    click('Previous frame')
    expect(service.getSnapshot().activeFrame).toBe(2)
    click('Next frame')
    expect(service.getSnapshot().activeFrame).toBe(0)
  })

  it('toggles onion skin (F7)', () => {
    const service = setup(0)
    click('Onion skin')
    expect(service.getSnapshot().onionSkin).toBe(true)
    expect(screen.getByRole('button', { name: 'Onion skin' }).getAttribute('aria-pressed')).toBe(
      'true',
    )
  })

  it('plays, wraps, and stops on pause and on a frame op (F8)', () => {
    vi.useFakeTimers()
    const service = setup(2)
    click('Frame 1')
    const rate = 1000 / service.getSnapshot().document.fps
    click('Play')
    act(() => vi.advanceTimersByTime(rate))
    expect(service.getSnapshot().activeFrame).toBe(1)
    act(() => vi.advanceTimersByTime(rate * 2))
    expect(service.getSnapshot().activeFrame).toBe(0)
    click('Play')
    act(() => vi.advanceTimersByTime(rate * 3))
    expect(service.getSnapshot().activeFrame).toBe(0)
    click('Play')
    click('Duplicate frame')
    const at = service.getSnapshot().activeFrame
    act(() => vi.advanceTimersByTime(rate * 3))
    expect(service.getSnapshot().activeFrame).toBe(at)
    expect(screen.getByRole('button', { name: 'Play' }).getAttribute('aria-pressed')).toBe('false')
  })

  it('commits fps on blur only and keeps focus while typing', () => {
    const service = setup(0)
    const input = screen.getByLabelText('FPS')
    act(() => input.focus())
    fireEvent.change(input, { target: { value: '1' } })
    fireEvent.change(input, { target: { value: '12' } })
    expect(document.activeElement).toBe(input)
    expect(service.getSnapshot().document.fps).not.toBe(12)
    fireEvent.blur(input)
    expect(service.getSnapshot().document.fps).toBe(12)
  })

  it('commits fps on Enter', () => {
    const service = setup(0)
    const input = screen.getByLabelText('FPS')
    act(() => input.focus())
    fireEvent.change(input, { target: { value: '7' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(service.getSnapshot().document.fps).toBe(7)
    expect(document.activeElement).toBe(input)
  })

  it('a bad fps shows the error, then a good value clears it', () => {
    const service = setup(0)
    act(() => {
      service.setFps(8)
    })
    const input = screen.getByLabelText('FPS')
    fireEvent.change(input, { target: { value: '99' } })
    fireEvent.blur(input)
    expect(screen.getByRole('status').textContent).not.toBe('')
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.change(input, { target: { value: '8' } })
    fireEvent.blur(input)
    expect(screen.getByRole('status').textContent).toBe('')
  })

  it('keeps the fps error across playback ticks', () => {
    vi.useFakeTimers()
    const service = setup(2)
    const rate = 1000 / service.getSnapshot().document.fps
    click('Play')
    const input = screen.getByLabelText('FPS')
    fireEvent.change(input, { target: { value: '45' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(screen.getByRole('status').textContent).not.toBe('')
    act(() => vi.advanceTimersByTime(rate))
    expect(service.getSnapshot().activeFrame).toBe(0)
    expect(screen.getByRole('status').textContent).not.toBe('')
  })

  it('shows an error and resets the box for a bad fps; external fps shows', () => {
    const service = setup(0)
    const input = screen.getByLabelText('FPS')
    act(() => input.focus())
    fireEvent.change(input, { target: { value: '99' } })
    fireEvent.blur(input)
    expect(screen.getByRole('status').textContent).not.toBe('')
    expect((input as HTMLInputElement).value).toBe(String(service.getSnapshot().document.fps))
    act(() => {
      service.setFps(5)
    })
    expect((input as HTMLInputElement).value).toBe('5')
  })

  it('clears the error when a cell is selected', () => {
    setup(63)
    click('Add frame')
    expect(screen.getByRole('status').textContent).not.toBe('')
    click('Frame 1')
    expect(screen.getByRole('status').textContent).toBe('')
  })

  it('clears the error when a new document replaces the old one', () => {
    const service = setup(63)
    click('Add frame')
    expect(screen.getByRole('status').textContent).not.toBe('')
    act(() => {
      service.newDocument(16, 16)
    })
    expect(screen.getByRole('status').textContent).toBe('')
  })

  it('restarts the interval at the new fps', () => {
    vi.useFakeTimers()
    const service = setup(2)
    click('Frame 1')
    click('Play')
    act(() => {
      service.setFps(10)
    })
    act(() => vi.advanceTimersByTime(100))
    expect(service.getSnapshot().activeFrame).toBe(1)
  })

  it('stops ticking after unmount', () => {
    vi.useFakeTimers()
    const service = setup(2)
    click('Frame 1')
    click('Play')
    service.unmount()
    act(() => vi.advanceTimersByTime(5000))
    expect(service.getSnapshot().activeFrame).toBe(0)
  })

  it('disables Play with one frame and stops when frames drop to one', () => {
    vi.useFakeTimers()
    const service = setup(0)
    expect(disabled('Play')).toBe(true)
    act(() => {
      service.addFrame()
    })
    click('Play')
    expect(screen.getByRole('button', { name: 'Play' }).getAttribute('aria-pressed')).toBe('true')
    act(() => {
      service.undo()
    })
    expect(screen.getByRole('button', { name: 'Play' }).getAttribute('aria-pressed')).toBe('false')
  })

  it('exposes the prev/next keys and shows them in the tooltip', () => {
    setup(1)
    expect(
      screen.getByRole('button', { name: 'Previous frame' }).getAttribute('aria-keyshortcuts'),
    ).toBe(',')
    expect(
      screen.getByRole('button', { name: 'Next frame' }).getAttribute('aria-keyshortcuts'),
    ).toBe('.')
    act(() => screen.getByRole('button', { name: 'Previous frame' }).focus())
    const tooltip = screen.getByRole('tooltip')
    expect(tooltip.textContent).toContain('Previous frame')
    expect(tooltip.textContent).toContain(',')
  })

  it('scrolls the new active cell into view', () => {
    setup(1)
    expect(scrollIntoView).toHaveBeenCalled()
    expect(scrollIntoView.mock.contexts.at(-1)).toBe(
      screen.getByRole('button', { name: 'Frame 2' }).parentElement,
    )
    expect(scrollIntoView).toHaveBeenLastCalledWith({ block: 'nearest', inline: 'nearest' })
    click('Frame 1')
    scrollIntoView.mockClear()
    click('Next frame')
    expect(scrollIntoView.mock.contexts.at(-1)).toBe(
      screen.getByRole('button', { name: 'Frame 2' }).parentElement,
    )
  })
})
