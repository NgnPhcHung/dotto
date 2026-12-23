// @vitest-environment jsdom
import 'vitest-canvas-mock'
import { act, cleanup, configure, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEditorService, LOCKED_MESSAGE } from '../application/editor.service.ts'
import { parseHex } from '../domain/color.ts'
import { LONG_PRESS_MS, SETTLE_MS } from './drag-reorder.ts'
import { EditorProvider } from './EditorContext.tsx'
import { Timeline } from './Timeline.tsx'

configure({ reactStrictMode: true })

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
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
  scrollIntoView.mockClear()
})

const PREVIEWS_KEY = 'dotto.frame-previews'

const previewsButton = (): HTMLElement => screen.getByRole('button', { name: 'Frame previews' })

const cellCanvases = (): (HTMLCanvasElement | null)[] =>
  screen.getAllByRole('button', { name: /^Frame \d+$/ }).map((cell) => cell.querySelector('canvas'))

/** Collects animation frame callbacks so a test runs them on demand, with a frozen clock so the flush budget never splits. */
const stubAnimationFrames = (): (() => void) => {
  const queue: FrameRequestCallback[] = []
  vi.spyOn(performance, 'now').mockReturnValue(0)
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => queue.push(cb))
  vi.stubGlobal('cancelAnimationFrame', () => undefined)
  return () => {
    for (const cb of queue.splice(0)) cb(0)
  }
}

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

  it('holds the frame while the tab is hidden and resumes from it', () => {
    vi.useFakeTimers()
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    const service = setup(2)
    click('Frame 1')
    const rate = 1000 / service.getSnapshot().document.fps
    click('Play')
    act(() => vi.advanceTimersByTime(rate))
    hidden.mockReturnValue(true)
    act(() => vi.advanceTimersByTime(rate * 4))
    expect(service.getSnapshot().activeFrame).toBe(1)
    hidden.mockReturnValue(false)
    act(() => vi.advanceTimersByTime(rate))
    expect(service.getSnapshot().activeFrame).toBe(2)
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
    click('Pause')
    act(() => vi.advanceTimersByTime(rate * 3))
    expect(service.getSnapshot().activeFrame).toBe(0)
    click('Play')
    click('Duplicate frame')
    const at = service.getSnapshot().activeFrame
    act(() => vi.advanceTimersByTime(rate * 3))
    expect(service.getSnapshot().activeFrame).toBe(at)
    expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy()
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
    expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy()
    act(() => {
      service.undo()
    })
    expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy()
  })

  it('labels the Play button Pause while playing, with no aria-pressed', () => {
    vi.useFakeTimers()
    setup(1)
    const play = screen.getByRole('button', { name: 'Play' })
    expect(play.hasAttribute('aria-pressed')).toBe(false)
    click('Play')
    const pause = screen.getByRole('button', { name: 'Pause' })
    expect(pause.hasAttribute('aria-pressed')).toBe(false)
    expect(screen.queryByRole('button', { name: 'Play' })).toBeNull()
    act(() => pause.focus())
    expect(screen.getByRole('tooltip').textContent).toBe('Pause')
  })

  it('names the previews toggle Frame previews in label and tooltip', () => {
    setup(0)
    act(() => previewsButton().focus())
    expect(screen.getByRole('tooltip').textContent).toBe('Frame previews')
  })

  it('gives the FPS input a name, numeric keyboard and no autocomplete', () => {
    setup(0)
    const input = screen.getByLabelText('FPS')
    expect(input.getAttribute('name')).toBe('fps')
    expect(input.getAttribute('inputmode')).toBe('numeric')
    expect(input.getAttribute('autocomplete')).toBe('off')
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

  it('shows a hidden preview canvas and the number in each cell by default', () => {
    setup(1)
    expect(previewsButton().getAttribute('aria-pressed')).toBe('true')
    const controls = previewsButton().closest('.timeline__controls')
    expect(controls?.lastElementChild).toBe(previewsButton())
    const canvases = cellCanvases()
    expect(canvases).toHaveLength(2)
    for (const canvas of canvases) expect(canvas?.getAttribute('aria-hidden')).toBe('true')
    expect(screen.getByRole('button', { name: 'Frame 2' }).textContent).toBe('2')
    expect(screen.getByRole('button', { name: 'Frame 2' }).getAttribute('aria-current')).toBe(
      'true',
    )
  })

  it('toggles previews and plain numbers, keeping the cell labels', () => {
    setup(1)
    click('Frame previews')
    expect(previewsButton().getAttribute('aria-pressed')).toBe('false')
    expect(cellCanvases()).toEqual([null, null])
    expect(screen.getByRole('button', { name: 'Frame 1' }).textContent).toBe('1')
    expect(screen.getByRole('button', { name: 'Frame 2' }).getAttribute('aria-current')).toBe(
      'true',
    )
    click('Frame previews')
    expect(previewsButton().getAttribute('aria-pressed')).toBe('true')
    expect(cellCanvases().every((canvas) => canvas !== null)).toBe(true)
  })

  it('stores the previews choice and reads it back', () => {
    const service = setup(0)
    click('Frame previews')
    expect(localStorage.getItem(PREVIEWS_KEY)).toBe('off')
    service.unmount()
    setup(0)
    expect(previewsButton().getAttribute('aria-pressed')).toBe('false')
    click('Frame previews')
    expect(localStorage.getItem(PREVIEWS_KEY)).toBe('on')
  })

  it('falls back to previews on when storage is blocked', () => {
    const blocked = (): never => {
      throw new Error('blocked')
    }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked)
    setup(0)
    expect(previewsButton().getAttribute('aria-pressed')).toBe('true')
    click('Frame previews')
    expect(previewsButton().getAttribute('aria-pressed')).toBe('false')
  })

  it('draws every preview once, then only the edited frame, and nothing on a frame switch', () => {
    const runFrames = stubAnimationFrames()
    const put = vi.spyOn(CanvasRenderingContext2D.prototype, 'putImageData')
    const service = setup(2)
    runFrames()
    expect(put).toHaveBeenCalledTimes(3)
    put.mockClear()
    act(() => {
      service.beginStroke({ x: 1, y: 1 })
      service.strokeTo({ x: 2, y: 1 })
      service.endStroke()
    })
    runFrames()
    expect(put).toHaveBeenCalledTimes(1)
    expect(put.mock.contexts[0]).toBe(cellCanvases()[2]?.getContext('2d'))
    put.mockClear()
    click('Frame 1')
    click('Next frame')
    runFrames()
    expect(put).not.toHaveBeenCalled()
  })

  it('redraws every preview when a layer is hidden', () => {
    const runFrames = stubAnimationFrames()
    const put = vi.spyOn(CanvasRenderingContext2D.prototype, 'putImageData')
    const service = setup(1)
    runFrames()
    put.mockClear()
    act(() => {
      service.setLayerVisible(service.getSnapshot().activeLayerId, false)
    })
    runFrames()
    expect(put).toHaveBeenCalledTimes(2)
  })

  it('locks frame controls with a lock tooltip during a shared session', () => {
    vi.useFakeTimers()
    const service = setup(1)
    act(() => service.setSessionLock(true))
    const locked = screen.getByRole('button', { name: 'Add frame' })
    expect(locked.hasAttribute('disabled')).toBe(false)
    expect(locked.getAttribute('aria-disabled')).toBe('true')
    fireEvent.pointerEnter(locked, { pointerType: 'mouse' })
    act(() => vi.advanceTimersByTime(400))
    expect(screen.getAllByRole('tooltip').map((t) => t.textContent)).toEqual([
      'Locked during a shared session',
    ])
    expect(screen.getByRole('button', { name: 'Onion skin' }).hasAttribute('aria-disabled')).toBe(
      false,
    )
  })

  it('ignores locked frame controls and tells why on keyboard focus', () => {
    const service = setup(1)
    act(() => service.setSessionLock(true))
    for (const name of [
      'Add frame',
      'Duplicate frame',
      'Delete frame',
      'Move frame left',
      'Move frame right',
    ]) {
      expect(screen.getByRole('button', { name }).getAttribute('aria-disabled')).toBe('true')
      fireEvent.click(screen.getByRole('button', { name }))
    }
    expect(screen.getAllByRole('button', { name: /^Frame \d/ })).toHaveLength(2)
    expect(service.getSnapshot().activeFrame).toBe(1)
    const add = screen.getByRole('button', { name: 'Add frame' })
    act(() => add.focus())
    expect(screen.getByRole('tooltip').textContent).toBe('Locked during a shared session')
  })

  it('picks the lock over the first-frame reason for Move frame left', () => {
    const service = setup(1)
    act(() => service.setActiveFrame(0))
    expect(disabled('Move frame left')).toBe(true)
    act(() => service.setSessionLock(true))
    expect(disabled('Move frame left')).toBe(false)
    act(() => service.setSessionLock(false))
    expect(disabled('Move frame left')).toBe(true)
  })

  it('makes the FPS input read-only while locked and tells why on keyboard focus', () => {
    const service = setup(0)
    const before = service.getSnapshot().document.fps
    act(() => service.setSessionLock(true))
    const fps = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'FPS' })
    expect(fps.hasAttribute('disabled')).toBe(false)
    expect(fps.readOnly).toBe(true)
    expect(fps.getAttribute('aria-disabled')).toBe('true')
    act(() => fps.focus())
    expect(screen.getByRole('tooltip').textContent).toBe('Locked during a shared session')
    fireEvent.change(fps, { target: { value: '24' } })
    fireEvent.keyDown(fps, { key: 'Enter' })
    fireEvent.blur(fps)
    expect(service.getSnapshot().document.fps).toBe(before)
    expect(fps.value).toBe(String(before))
  })

  it('drops an fps draft typed before the lock, so blur does not commit it', () => {
    const service = setup(0)
    const before = service.getSnapshot().document.fps
    const fps = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'FPS' })
    act(() => fps.focus())
    fireEvent.change(fps, { target: { value: '24' } })
    act(() => service.setSessionLock(true))
    expect(document.activeElement).toBe(fps)
    expect(fps.value).toBe(String(before))
    fireEvent.blur(fps)
    expect(service.getSnapshot().document.fps).toBe(before)
    expect(screen.getByRole('status').textContent).toBe('')
    act(() => service.setSessionLock(false))
    expect(fps.value).toBe(String(before))
  })

  it('shows only the frame tooltip while unlocked', () => {
    setup(1)
    act(() => screen.getByRole('button', { name: 'Add frame' }).focus())
    expect(screen.getAllByRole('tooltip').map((t) => t.textContent)).toEqual(['Add frame'])
  })

  describe('frame drag', () => {
    const ITEM = 40
    const STEP = 48

    /** Lays out the strip cells as 40 px items with an 8 px gap on the x axis. */
    const layout = (): HTMLElement => {
      const strip = screen.getByRole('list')
      strip.getBoundingClientRect = () => new DOMRect(0, 0, strip.children.length * STEP - 8, ITEM)
      Array.from(strip.children).forEach((item, i) => {
        item.getBoundingClientRect = () => new DOMRect(i * STEP, 0, ITEM, ITEM)
      })
      return strip
    }

    /** `buttons` is 1 while the button or contact is down, 0 on pointerup. */
    const at = (clientX: number, pointerType = 'mouse', buttons = 1) => ({
      button: 0,
      buttons,
      pointerId: 1,
      pointerType,
      clientX,
      clientY: 20,
    })

    const cell = (index: number): HTMLElement =>
      within(screen.getByRole('list')).getByRole('button', { name: `Frame ${index + 1}` })

    const tick = (ms: number): void =>
      act(() => {
        vi.advanceTimersByTime(ms)
      })

    /** Presses frame 1 and moves past the drag threshold to `x`, leaving the mouse down. */
    const dragFirstTo = (x: number): void => {
      fireEvent.pointerDown(cell(0), at(20))
      fireEvent.pointerMove(document, at(26))
      fireEvent.pointerMove(document, at(x))
    }
    const drop = (x: number): void => {
      fireEvent.pointerUp(document, at(x, 'mouse', 0))
      tick(SETTLE_MS)
    }

    beforeEach(() => {
      vi.useFakeTimers({
        toFake: [
          'setTimeout',
          'clearTimeout',
          'setInterval',
          'clearInterval',
          'requestAnimationFrame',
          'cancelAnimationFrame',
        ],
      })
    })

    it('dropping frame 1 on slot 3 calls moveFrameTo(0, 2) once and focuses the moved cell', () => {
      const service = setup(3)
      const moveFrameTo = vi.spyOn(service, 'moveFrameTo')
      layout()
      dragFirstTo(120)
      drop(120)
      expect(moveFrameTo).toHaveBeenCalledTimes(1)
      expect(moveFrameTo).toHaveBeenCalledWith(0, 2)
      expect(service.getSnapshot().activeFrame).toBe(2)
      expect(document.activeElement).toBe(cell(2))
    })

    it('starting a frame drag pauses playback', () => {
      const service = setup(3)
      click('Play')
      expect(service.getSnapshot().playing).toBe(true)
      layout()
      dragFirstTo(120)
      expect(service.getSnapshot().playing).toBe(false)
      drop(120)
      expect(service.getSnapshot().activeFrame).toBe(2)
    })

    it('an undo during a frame drag cancels it', () => {
      const service = setup(3)
      act(() => {
        service.beginStroke({ x: 1, y: 1 })
        service.endStroke()
      })
      const moveFrameTo = vi.spyOn(service, 'moveFrameTo')
      layout()
      dragFirstTo(120)
      act(() => {
        service.undo()
      })
      drop(120)
      expect(moveFrameTo).not.toHaveBeenCalled()
      expect(document.querySelector('body > .drag-overlay')).toBeNull()
    })

    it('locked: a touch long press shows the lock message, which a remote edit does not hide', () => {
      const service = setup(3)
      act(() => service.setSessionLock(true))
      layout()
      fireEvent.pointerDown(cell(1), at(68, 'touch'))
      tick(LONG_PRESS_MS)
      fireEvent.pointerUp(document, at(68, 'touch', 0))
      expect(screen.getByRole('status').textContent).toBe(LOCKED_MESSAGE)
      act(() => {
        service.applyRemotePixels([
          {
            layerId: service.getSnapshot().activeLayerId,
            frame: 0,
            indices: Uint32Array.from([0]),
            colors: Uint32Array.from([parseHex('#ff0000ff')]),
          },
        ])
      })
      expect(screen.getByRole('status').textContent).toBe(LOCKED_MESSAGE)
      act(() => service.setSessionLock(false))
      expect(screen.getByRole('status').textContent).toBe('')
    })

    it('locked: the lock message survives the click that ends a long press, and the next press clears it', () => {
      const service = setup(3)
      act(() => service.setSessionLock(true))
      layout()
      fireEvent.pointerDown(cell(2), at(116, 'touch'))
      tick(LONG_PRESS_MS + 100)
      fireEvent.pointerUp(document, at(116, 'touch', 0))
      fireEvent.click(cell(2))
      expect(screen.getByRole('status').textContent).toBe(LOCKED_MESSAGE)
      fireEvent.pointerDown(cell(0), at(20))
      fireEvent.pointerUp(document, at(20, 'mouse', 0))
      fireEvent.click(cell(0))
      expect(screen.getByRole('status').textContent).toBe('')
      expect(service.getSnapshot().activeFrame).toBe(0)
    })

    it('locked: a mouse drag does nothing and a click still selects', () => {
      const service = setup(3)
      act(() => service.setSessionLock(true))
      const moveFrameTo = vi.spyOn(service, 'moveFrameTo')
      layout()
      dragFirstTo(120)
      expect(document.querySelector('body > .drag-overlay')).toBeNull()
      drop(120)
      expect(moveFrameTo).not.toHaveBeenCalled()
      fireEvent.click(cell(0))
      expect(service.getSnapshot().activeFrame).toBe(0)
    })

    it('a click on a frame still selects it', () => {
      const service = setup(3)
      const moveFrameTo = vi.spyOn(service, 'moveFrameTo')
      layout()
      fireEvent.pointerDown(cell(1), at(68))
      fireEvent.pointerMove(document, at(71))
      fireEvent.pointerUp(document, at(71, 'mouse', 0))
      fireEvent.click(cell(1))
      expect(service.getSnapshot().activeFrame).toBe(1)
      expect(moveFrameTo).not.toHaveBeenCalled()
    })

    it('each cell has one hidden grip cue, and a drag still lands on the right slot', () => {
      const service = setup(3)
      const items = within(screen.getByRole('list')).getAllByRole('listitem')
      expect(items).toHaveLength(4)
      for (const item of items) {
        const grips = item.querySelectorAll(':scope > .drag-grip')
        expect(grips).toHaveLength(1)
        expect(grips[0]?.getAttribute('aria-hidden')).toBe('true')
      }
      const moveFrameTo = vi.spyOn(service, 'moveFrameTo')
      layout()
      dragFirstTo(120)
      drop(120)
      expect(moveFrameTo).toHaveBeenCalledWith(0, 2)
      fireEvent.click(cell(3))
      expect(service.getSnapshot().activeFrame).toBe(3)
    })

    it('a locked strip and a one-frame strip show no grip cue', () => {
      const service = setup(1)
      const grips = (): number => screen.getByRole('list').querySelectorAll('.drag-grip').length
      expect(grips()).toBe(2)
      act(() => service.setSessionLock(true))
      expect(grips()).toBe(0)
      act(() => service.setSessionLock(false))
      expect(grips()).toBe(2)
      act(() => {
        service.deleteFrame()
      })
      expect(grips()).toBe(0)
    })

    it('the move buttons show on narrow screens', () => {
      setup(1)
      for (const name of ['Move frame left', 'Move frame right']) {
        expect(screen.getByRole('button', { name }).classList).not.toContain(
          'timeline__btn--wide-only',
        )
      }
      expect(screen.getByRole('button', { name: 'Previous frame' }).classList).toContain(
        'timeline__btn--wide-only',
      )
    })
  })
})
