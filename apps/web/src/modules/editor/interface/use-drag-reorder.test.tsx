// @vitest-environment jsdom
import 'vitest-canvas-mock'
import { act, cleanup, configure, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { LONG_PRESS_MS, SETTLE_MS } from './drag-reorder.ts'
import { useDragReorder } from './use-drag-reorder.ts'

configure({ reactStrictMode: true })

type Axis = 'x' | 'y'

const ITEM_IDS = ['item-0', 'item-1', 'item-2', 'item-3']

type HarnessProps = {
  axis?: Axis
  count?: number
  disabled?: boolean
  resetKey?: unknown
  scroller?: 'list' | 'parent'
  /** `parent` breaks the contract: the list ref is on an element whose children are not the items. */
  refOn?: 'list' | 'parent'
  /** Breaks the contract with one more list child than `count`. */
  extraChild?: boolean
  onDrop?: (from: number, to: number) => void
  onStart?: () => void
  onLockedPress?: () => void
  onClick?: (index: number) => void
}

function Harness({
  axis = 'y',
  count = 4,
  disabled = false,
  resetKey = 0,
  scroller = 'list',
  refOn = 'list',
  extraChild = false,
  onDrop = () => undefined,
  onStart,
  onLockedPress,
  onClick = () => undefined,
}: HarnessProps) {
  const { listRef, itemProps, dragging } = useDragReorder({
    axis,
    count,
    disabled,
    resetKey,
    onDrop,
    onStart,
    onLockedPress,
  })
  const overflow = axis === 'y' ? { overflowY: 'auto' as const } : { overflowX: 'auto' as const }
  return (
    <div
      ref={refOn === 'parent' ? listRef : undefined}
      data-testid="parent"
      style={scroller === 'parent' ? overflow : undefined}
    >
      <ol
        ref={refOn === 'list' ? listRef : undefined}
        data-testid="list"
        data-dragging={dragging}
        style={scroller === 'list' ? overflow : undefined}
      >
        {ITEM_IDS.slice(0, count).map((id, i) => (
          <li key={id} data-testid={id} {...itemProps(i)}>
            <button type="button" onClick={() => onClick(i)}>
              Item {i}
            </button>
            {i === 0 && <canvas data-testid="preview" />}
            {i === 1 && (
              <button type="button" data-drag-ignore>
                Hide {i}
              </button>
            )}
          </li>
        ))}
        {extraChild && <li data-testid="add">Add</li>}
      </ol>
    </div>
  )
}

const ITEM = 40
const STEP = 48

const rectOn = (axis: Axis, start: number, size: number) =>
  axis === 'y' ? new DOMRect(0, start, ITEM, size) : new DOMRect(start, 0, size, ITEM)

/** Lays out 40 px items with an 8 px gap; the scroll box shows `viewport` px of them from `scroll`. */
function layout({
  axis = 'y',
  scroller = 'list',
  viewport,
  scroll = 0,
}: {
  axis?: Axis
  scroller?: 'list' | 'parent'
  viewport?: number
  scroll?: number
} = {}) {
  const list = screen.getByTestId('list')
  const box = screen.getByTestId(scroller)
  const content = list.children.length * STEP - (STEP - ITEM)
  const shown = viewport ?? content
  let position = scroll
  Object.defineProperty(box, axis === 'y' ? 'scrollTop' : 'scrollLeft', {
    configurable: true,
    get: () => position,
    set: (value: number) => {
      position = Math.min(Math.max(value, 0), Math.max(content - shown, 0))
    },
  })
  Object.defineProperty(box, axis === 'y' ? 'scrollHeight' : 'scrollWidth', {
    configurable: true,
    value: content,
  })
  Object.defineProperty(box, axis === 'y' ? 'clientHeight' : 'clientWidth', {
    configurable: true,
    value: shown,
  })
  box.getBoundingClientRect = () => rectOn(axis, 0, shown)
  Array.from(list.children).forEach((item, i) => {
    item.getBoundingClientRect = () => rectOn(axis, i * STEP - position, ITEM)
  })
  return { scroll: () => position }
}

/** `buttons` is 1 while the primary button or contact is down, and 0 on pointerup and pointercancel. */
const at = (axis: Axis, value: number, pointerType = 'mouse', buttons = 1) => ({
  button: 0,
  buttons,
  pointerId: 1,
  pointerType,
  clientX: axis === 'x' ? value : 20,
  clientY: axis === 'y' ? value : 20,
})

const pointer = (axis: Axis = 'y', pointerType = 'mouse') => ({
  down: (target: Element, value: number) =>
    fireEvent.pointerDown(target, at(axis, value, pointerType)),
  move: (value: number) => fireEvent.pointerMove(document, at(axis, value, pointerType)),
  up: (value: number) => fireEvent.pointerUp(document, at(axis, value, pointerType, 0)),
  cancel: (value: number) => fireEvent.pointerCancel(document, at(axis, value, pointerType, 0)),
})

const tick = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms)
  })

const item = (index: number) => within(screen.getByTestId('list')).getByTestId(`item-${index}`)
const button = (index: number) => screen.getByRole('button', { name: `Item ${index}` })
const overlay = () => document.querySelector<HTMLElement>('body > .drag-overlay')

const reduceMotion = () =>
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn(() => ({ matches: true })),
  })

/** Drags item 0 from 20 past the threshold to `to`, leaving the pointer down. */
const dragFirstTo = (to: number, input = pointer()) => {
  input.down(button(0), 20)
  input.move(26)
  input.move(to)
  return input
}

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'],
  })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
  Reflect.deleteProperty(window, 'matchMedia')
})

describe('useDragReorder with a mouse', () => {
  it('starts after more than 4 px, glides, then calls onDrop once with (0, 2)', () => {
    const onDrop = vi.fn()
    const onStart = vi.fn()
    render(<Harness onDrop={onDrop} onStart={onStart} />)
    layout()
    const input = pointer()
    input.down(button(0), 20)
    input.move(24)
    expect(overlay()).toBeNull()
    input.move(25)
    expect(overlay()).not.toBeNull()
    expect(overlay()?.getAttribute('aria-hidden')).toBe('true')
    expect(overlay()?.hasAttribute('inert')).toBe(true)
    expect(screen.getByTestId('list').dataset.dragging).toBe('true')
    input.move(120)
    input.up(120)
    tick(SETTLE_MS - 1)
    expect(onDrop).not.toHaveBeenCalled()
    tick(1)
    expect(onDrop).toHaveBeenCalledTimes(1)
    expect(onDrop).toHaveBeenCalledWith(0, 2)
    expect(onStart).toHaveBeenCalledTimes(1)
    expect(overlay()).toBeNull()
  })

  it('treats 3 px of movement as a click, not a drag', () => {
    const onDrop = vi.fn()
    const onClick = vi.fn()
    render(<Harness onDrop={onDrop} onClick={onClick} />)
    layout()
    const input = pointer()
    input.down(button(0), 20)
    input.move(23)
    input.up(23)
    fireEvent.click(button(0))
    tick(SETTLE_MS)
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(onDrop).not.toHaveBeenCalled()
    expect(overlay()).toBeNull()
  })

  it('swallows the click after a drop', () => {
    const onClick = vi.fn()
    render(<Harness onClick={onClick} />)
    layout()
    dragFirstTo(120).up(120)
    fireEvent.click(button(0))
    tick(SETTLE_MS)
    expect(onClick).not.toHaveBeenCalled()
    fireEvent.click(button(0))
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('never starts from a press inside [data-drag-ignore]', () => {
    const onDrop = vi.fn()
    render(<Harness onDrop={onDrop} />)
    layout()
    const input = pointer()
    input.down(screen.getByRole('button', { name: 'Hide 1' }), 68)
    input.move(150)
    expect(overlay()).toBeNull()
    input.up(150)
    tick(SETTLE_MS)
    expect(onDrop).not.toHaveBeenCalled()
  })

  it('calls nothing when dropped on the original slot', () => {
    const onDrop = vi.fn()
    render(<Harness onDrop={onDrop} />)
    layout()
    dragFirstTo(120).move(10)
    pointer().up(10)
    tick(SETTLE_MS)
    expect(onDrop).not.toHaveBeenCalled()
    expect(overlay()).toBeNull()
  })

  it('shifts siblings by one step toward the gap and marks the source', () => {
    render(<Harness />)
    layout()
    dragFirstTo(120)
    expect(item(0).dataset.drag).toBe('source')
    expect(item(1).style.transform).toBe('translateY(-48px)')
    expect(item(2).style.transform).toBe('translateY(-48px)')
    expect(item(3).style.transform).toBe('')
    expect(item(1).style.transition).toContain(`${SETTLE_MS}ms`)
  })

  it('shifts on the x axis and clears every shift with no transition after the drop', () => {
    const onDrop = vi.fn()
    render(<Harness axis="x" onDrop={onDrop} />)
    layout({ axis: 'x' })
    dragFirstTo(120, pointer('x'))
    expect(item(1).style.transform).toBe('translateX(-48px)')
    pointer('x').up(120)
    tick(SETTLE_MS)
    expect(onDrop).toHaveBeenCalledWith(0, 2)
    for (const index of [0, 1, 2, 3]) {
      expect(item(index).style.transform).toBe('')
      expect(item(index).style.transition).toBe('')
      expect(item(index).dataset.drag).toBe('item')
    }
  })

  it('moves the overlay on the drag axis only and copies canvas pixels into it', () => {
    const drawImage = vi.spyOn(CanvasRenderingContext2D.prototype, 'drawImage')
    render(<Harness />)
    layout()
    const input = pointer()
    input.down(button(0), 20)
    fireEvent.pointerMove(document, { ...at('y', 60), clientX: 300 })
    const copy = overlay()
    expect(copy?.style.transform).toBe('translateY(40px)')
    expect(copy?.style.top).toBe('0px')
    expect(copy?.style.height).toBe(`${ITEM}px`)
    expect(drawImage).toHaveBeenCalledWith(within(item(0)).getByTestId('preview'), 0, 0)
  })
})

describe('useDragReorder with touch', () => {
  it('does not drag when the finger moves before 300 ms', () => {
    const onDrop = vi.fn()
    render(<Harness onDrop={onDrop} />)
    layout()
    const input = pointer('y', 'touch')
    input.down(button(0), 20)
    tick(LONG_PRESS_MS - 100)
    input.move(25)
    tick(LONG_PRESS_MS)
    expect(overlay()).toBeNull()
    input.move(120)
    input.up(120)
    tick(SETTLE_MS)
    expect(onDrop).not.toHaveBeenCalled()
  })

  it('ends the long press on a pointercancel before 300 ms', () => {
    render(<Harness />)
    layout()
    const input = pointer('y', 'touch')
    input.down(button(0), 20)
    tick(LONG_PRESS_MS - 100)
    input.cancel(20)
    tick(LONG_PRESS_MS)
    expect(overlay()).toBeNull()
  })

  it('lifts after a 300 ms hold, blocks native scroll only while dragging, then drops', () => {
    const onDrop = vi.fn()
    render(<Harness onDrop={onDrop} />)
    layout()
    const list = screen.getByTestId('list')
    const input = pointer('y', 'touch')
    input.down(button(0), 20)
    expect(fireEvent.touchMove(list)).toBe(true)
    tick(LONG_PRESS_MS - 1)
    expect(overlay()).toBeNull()
    tick(1)
    expect(overlay()?.classList.contains('drag-overlay--lifted')).toBe(true)
    expect(fireEvent.touchMove(list)).toBe(false)
    input.move(120)
    input.up(120)
    tick(SETTLE_MS)
    expect(onDrop).toHaveBeenCalledWith(0, 2)
    expect(fireEvent.touchMove(list)).toBe(true)
  })

  it('blocks the context menu during a touch press only, and the press still drops', () => {
    const onDrop = vi.fn()
    render(<Harness onDrop={onDrop} />)
    layout()
    expect(fireEvent.contextMenu(item(0))).toBe(true)
    const input = pointer('y', 'touch')
    input.down(button(0), 20)
    expect(fireEvent.contextMenu(item(0))).toBe(false)
    tick(LONG_PRESS_MS)
    expect(overlay()).not.toBeNull()
    input.move(120)
    input.up(120)
    tick(SETTLE_MS)
    expect(onDrop).toHaveBeenCalledWith(0, 2)
  })
})

describe('useDragReorder cancel', () => {
  it.each([
    ['Escape', () => fireEvent.keyDown(document, { key: 'Escape' })],
    ['window blur', () => fireEvent.blur(window)],
    ['pointercancel', () => pointer().cancel(120)],
  ])('%s cancels with no onDrop', (_name, cancel) => {
    const onDrop = vi.fn()
    render(<Harness onDrop={onDrop} />)
    layout()
    dragFirstTo(120)
    cancel()
    expect(overlay()).toBeNull()
    expect(item(1).style.transform).toBe('')
    pointer().up(120)
    tick(SETTLE_MS)
    expect(onDrop).not.toHaveBeenCalled()
  })

  it.each([
    ['a resetKey change', { resetKey: 1 }],
    ['a disabled change', { disabled: true }],
    ['a count change', { count: 3 }],
  ])('%s cancels a drag or a settle with no onDrop', (_name, change) => {
    const onDrop = vi.fn()
    const { rerender } = render(<Harness onDrop={onDrop} />)
    layout()
    dragFirstTo(120)
    rerender(<Harness onDrop={onDrop} {...change} />)
    expect(overlay()).toBeNull()
    pointer().up(120)
    tick(SETTLE_MS)
    rerender(<Harness onDrop={onDrop} />)
    dragFirstTo(120).up(120)
    rerender(<Harness onDrop={onDrop} {...change} />)
    tick(SETTLE_MS)
    expect(onDrop).not.toHaveBeenCalled()
    expect(overlay()).toBeNull()
  })

  it('a cancel with no pointerup leaves no click swallow behind', () => {
    const onClick = vi.fn()
    render(<Harness onClick={onClick} />)
    layout()
    dragFirstTo(120)
    fireEvent.blur(window)
    const input = pointer()
    input.down(button(2), 116)
    input.up(116)
    fireEvent.click(button(2))
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(onClick).toHaveBeenCalledWith(2)
  })

  it('unmount mid-drag leaves no document click listener and no timer', () => {
    const { unmount } = render(<Harness />)
    layout()
    dragFirstTo(120)
    unmount()
    expect(fireEvent.click(document.body)).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('unmount removes the overlay with no onDrop', () => {
    const onDrop = vi.fn()
    const { unmount } = render(<Harness onDrop={onDrop} />)
    layout()
    dragFirstTo(120).up(120)
    unmount()
    tick(SETTLE_MS)
    expect(onDrop).not.toHaveBeenCalled()
    expect(overlay()).toBeNull()
  })
})

describe('useDragReorder disabled and small lists', () => {
  it('disabled: no drag and no grab marker; a touch long press calls onLockedPress once', () => {
    const onDrop = vi.fn()
    const onLockedPress = vi.fn()
    render(<Harness disabled onDrop={onDrop} onLockedPress={onLockedPress} />)
    layout()
    expect(item(0).dataset.drag).toBeUndefined()
    dragFirstTo(120).up(120)
    tick(SETTLE_MS)
    expect(overlay()).toBeNull()
    expect(onLockedPress).not.toHaveBeenCalled()
    const touch = pointer('y', 'touch')
    touch.down(button(0), 20)
    tick(LONG_PRESS_MS * 3)
    touch.up(20)
    expect(onLockedPress).toHaveBeenCalledTimes(1)
    expect(overlay()).toBeNull()
    expect(onDrop).not.toHaveBeenCalled()
  })

  it('a one-item list never drags or calls onDrop', () => {
    const onDrop = vi.fn()
    render(<Harness count={1} onDrop={onDrop} />)
    layout()
    expect(item(0).dataset.drag).toBeUndefined()
    dragFirstTo(120).up(120)
    tick(SETTLE_MS)
    expect(overlay()).toBeNull()
    expect(onDrop).not.toHaveBeenCalled()
  })
})

describe('useDragReorder auto-scroll', () => {
  it('scrolls the list near its end edge and drops on the last slot', () => {
    const onDrop = vi.fn()
    render(<Harness onDrop={onDrop} />)
    const { scroll } = layout({ viewport: 100 })
    dragFirstTo(100)
    tick(16)
    const first = scroll()
    expect(first).toBeGreaterThan(0)
    tick(16 * 10)
    expect(scroll()).toBeGreaterThan(first)
    pointer().up(100)
    tick(SETTLE_MS)
    expect(onDrop).toHaveBeenCalledWith(0, 3)
  })

  it('scrolls the scrolling parent toward its start edge and drops on the first slot', () => {
    const onDrop = vi.fn()
    render(<Harness axis="x" scroller="parent" onDrop={onDrop} />)
    const { scroll } = layout({ axis: 'x', scroller: 'parent', viewport: 100, scroll: 84 })
    const input = pointer('x')
    input.down(button(3), 70)
    input.move(64)
    input.move(0)
    tick(16 * 10)
    expect(scroll()).toBe(0)
    input.up(0)
    tick(SETTLE_MS)
    expect(onDrop).toHaveBeenCalledWith(3, 0)
  })

  it('accumulates sub-pixel scroll steps', () => {
    render(<Harness axis="x" scroller="parent" />)
    const { scroll } = layout({ axis: 'x', scroller: 'parent', viewport: 150 })
    const input = pointer('x')
    input.down(button(0), 20)
    input.move(26)
    input.move(150 - 64 + 3)
    tick(16 * 2)
    expect(scroll()).toBe(1)
    tick(16 * 2)
    expect(scroll()).toBe(3)
  })
})

describe('useDragReorder outside scroll', () => {
  /** Scrolls the box the way a wheel or `scrollIntoView` does: no pointermove, only a scroll event. */
  const scrollBoxTo = (value: number) => {
    const box = screen.getByTestId('list')
    box.scrollTop = value
    fireEvent.scroll(box)
  }

  it('moves the gap with a scroll under a still pointer and drops on the new slot', () => {
    const onDrop = vi.fn()
    render(<Harness onDrop={onDrop} />)
    layout({ viewport: 100 })
    dragFirstTo(50)
    expect(item(1).style.transform).toBe('')
    scrollBoxTo(84)
    expect(item(1).style.transform).toBe('translateY(-48px)')
    expect(item(2).style.transform).toBe('translateY(-48px)')
    pointer().up(50)
    tick(SETTLE_MS)
    expect(onDrop).toHaveBeenCalledTimes(1)
    expect(onDrop).toHaveBeenCalledWith(0, 2)
  })

  it('a scroll during the drop glide leaves the landing and the drop alone', () => {
    const onDrop = vi.fn()
    render(<Harness onDrop={onDrop} />)
    layout({ viewport: 100 })
    dragFirstTo(50).up(50)
    const landing = overlay()?.style.transform
    scrollBoxTo(84)
    expect(overlay()?.style.transform).toBe(landing)
    expect(item(1).style.transform).toBe('')
    tick(SETTLE_MS)
    expect(onDrop).not.toHaveBeenCalled()
  })

  it.each(['drop', 'cancel', 'unmount'] as const)('removes the scroll listener on %s', (end) => {
    const { unmount } = render(<Harness />)
    layout({ viewport: 100 })
    const add = vi.spyOn(screen.getByTestId('list'), 'addEventListener')
    dragFirstTo(50)
    const scrollCalls = add.mock.calls.filter(([type]) => type === 'scroll')
    expect(scrollCalls).toHaveLength(1)
    const options = scrollCalls[0]?.[2]
    const signal = typeof options === 'object' ? options.signal : undefined
    expect(signal?.aborted).toBe(false)
    if (end === 'drop') pointer().up(50)
    if (end === 'cancel') fireEvent.keyDown(document, { key: 'Escape' })
    if (end === 'unmount') unmount()
    expect(signal?.aborted).toBe(true)
  })
})

describe('useDragReorder reduced motion', () => {
  it('drops at once with no slide transition', () => {
    reduceMotion()
    const onDrop = vi.fn()
    render(<Harness onDrop={onDrop} />)
    layout()
    dragFirstTo(120)
    expect(item(1).style.transform).toBe('translateY(-48px)')
    expect(item(1).style.transition).toBe('')
    pointer().up(120)
    expect(onDrop).toHaveBeenCalledWith(0, 2)
    expect(overlay()).toBeNull()
  })
})

describe('useDragReorder lost pointerup', () => {
  it('a move with the primary button up before the lift ends the press with no onStart, so the next press drags', () => {
    const onDrop = vi.fn()
    const onStart = vi.fn()
    render(<Harness onDrop={onDrop} onStart={onStart} />)
    layout()
    const input = pointer()
    fireEvent.pointerDown(button(0), { ...at('y', 20), ctrlKey: true })
    fireEvent.pointerMove(document, at('y', 120, 'mouse', 0))
    expect(overlay()).toBeNull()
    expect(onStart).not.toHaveBeenCalled()
    input.down(button(3), 164)
    input.move(100)
    expect(item(3).dataset.drag).toBe('source')
    input.up(100)
    tick(SETTLE_MS)
    expect(onStart).toHaveBeenCalledTimes(1)
    expect(onDrop).toHaveBeenCalledTimes(1)
    expect(onDrop).toHaveBeenCalledWith(3, 2)
  })

  it.each([0, 2])(
    'a move with buttons %i after the lift drops like a pointerup, once',
    (buttons) => {
      const onDrop = vi.fn()
      const onClick = vi.fn()
      render(<Harness onDrop={onDrop} onClick={onClick} />)
      layout()
      dragFirstTo(120)
      fireEvent.pointerMove(document, at('y', 120, 'mouse', buttons))
      expect(overlay()?.classList.contains('drag-overlay--lifted')).toBe(false)
      expect(overlay()?.style.transform).toBe('translateY(96px)')
      pointer().up(120)
      fireEvent.click(button(0))
      tick(SETTLE_MS - 1)
      expect(onDrop).not.toHaveBeenCalled()
      tick(1)
      expect(onDrop).toHaveBeenCalledTimes(1)
      expect(onDrop).toHaveBeenCalledWith(0, 2)
      expect(onClick).not.toHaveBeenCalled()
      expect(overlay()).toBeNull()
      expect(vi.getTimerCount()).toBe(0)
    },
  )

  it('a button-up move drop still swallows the click after a late pointerup, and only that click', () => {
    const onClick = vi.fn()
    render(<Harness onClick={onClick} />)
    layout()
    dragFirstTo(120)
    fireEvent.pointerMove(document, at('y', 120, 'mouse', 0))
    tick(1)
    pointer().up(120)
    fireEvent.click(button(0))
    expect(onClick).not.toHaveBeenCalled()
    tick(SETTLE_MS)
    fireEvent.click(button(0))
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('unmount ends a click swallow still waiting for its pointerup', () => {
    const { unmount } = render(<Harness />)
    layout()
    dragFirstTo(120)
    fireEvent.pointerMove(document, at('y', 120, 'mouse', 0))
    tick(SETTLE_MS)
    unmount()
    expect(fireEvent.click(document.body)).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('a chord with the primary button still down (buttons 3) keeps the drag going', () => {
    const onDrop = vi.fn()
    render(<Harness onDrop={onDrop} />)
    layout()
    dragFirstTo(120)
    fireEvent.pointerMove(document, at('y', 170, 'mouse', 3))
    expect(overlay()?.classList.contains('drag-overlay--lifted')).toBe(true)
    expect(item(3).style.transform).toBe('translateY(-48px)')
    pointer().up(170)
    tick(SETTLE_MS)
    expect(onDrop).toHaveBeenCalledTimes(1)
    expect(onDrop).toHaveBeenCalledWith(0, 3)
  })

  it('a mouse context menu during a press cancels it and is not blocked', () => {
    const onStart = vi.fn()
    render(<Harness onStart={onStart} />)
    layout()
    const input = pointer()
    input.down(button(0), 20)
    expect(fireEvent.contextMenu(button(0))).toBe(true)
    input.move(120)
    expect(overlay()).toBeNull()
    expect(onStart).not.toHaveBeenCalled()
  })
})

describe('useDragReorder second pointer', () => {
  it('a second pointer cannot start, move, cancel or drop the drag', () => {
    const onDrop = vi.fn()
    render(<Harness onDrop={onDrop} />)
    layout()
    const first = dragFirstTo(120)
    const pen = (value: number, buttons = 1) => ({
      ...at('y', value, 'pen', buttons),
      pointerId: 2,
    })
    fireEvent.pointerDown(button(3), pen(160))
    fireEvent.pointerMove(document, pen(10))
    fireEvent.pointerCancel(document, pen(10, 0))
    fireEvent.pointerUp(document, pen(10, 0))
    expect(document.querySelectorAll('body > .drag-overlay')).toHaveLength(1)
    expect(overlay()?.classList.contains('drag-overlay--lifted')).toBe(true)
    expect(item(0).dataset.drag).toBe('source')
    expect(item(1).style.transform).toBe('translateY(-48px)')
    first.move(170)
    first.up(170)
    tick(SETTLE_MS)
    expect(onDrop).toHaveBeenCalledTimes(1)
    expect(onDrop).toHaveBeenCalledWith(0, 3)
  })

  it('a hover move from another pointer cannot end the press or the drag', () => {
    const onDrop = vi.fn()
    render(<Harness onDrop={onDrop} />)
    layout()
    const hover = (value: number) =>
      fireEvent.pointerMove(document, { ...at('y', value, 'pen', 0), pointerId: 2 })
    const input = pointer()
    input.down(button(0), 20)
    hover(10)
    input.move(26)
    expect(overlay()).not.toBeNull()
    input.move(120)
    hover(10)
    expect(overlay()?.classList.contains('drag-overlay--lifted')).toBe(true)
    expect(item(1).style.transform).toBe('translateY(-48px)')
    input.up(120)
    tick(SETTLE_MS)
    expect(onDrop).toHaveBeenCalledTimes(1)
    expect(onDrop).toHaveBeenCalledWith(0, 2)
  })
})

describe('useDragReorder cleanup', () => {
  it('a drop in the edge zone stops the scroll and leaves no timer or frame', () => {
    render(<Harness />)
    const { scroll } = layout({ viewport: 100 })
    dragFirstTo(95)
    tick(16 * 2)
    const atDrop = scroll()
    expect(atDrop).toBeGreaterThan(0)
    pointer().up(95)
    tick(SETTLE_MS + 16 * 20)
    expect(scroll()).toBe(atDrop)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('Escape cancels a drag and does not reach other Escape listeners', () => {
    const closeSheet = vi.fn()
    document.addEventListener('keydown', closeSheet)
    onTestFinished(() => document.removeEventListener('keydown', closeSheet))
    render(<Harness />)
    layout()
    dragFirstTo(120)
    expect(fireEvent.keyDown(button(0), { key: 'Escape' })).toBe(false)
    expect(overlay()).toBeNull()
    expect(closeSheet).not.toHaveBeenCalled()
    expect(fireEvent.keyDown(button(0), { key: 'Escape' })).toBe(true)
    expect(closeSheet).toHaveBeenCalledTimes(1)
  })

  it('a key other than Escape during a drag does nothing and is not prevented', () => {
    const onDrop = vi.fn()
    render(<Harness onDrop={onDrop} />)
    layout()
    dragFirstTo(120)
    expect(fireEvent.keyDown(button(0), { key: 'Shift' })).toBe(true)
    expect(overlay()?.classList.contains('drag-overlay--lifted')).toBe(true)
    pointer().up(120)
    tick(SETTLE_MS)
    expect(onDrop).toHaveBeenCalledWith(0, 2)
  })

  it('a cancel releases the pointer capture taken at lift', () => {
    const captured = new Set<number>()
    Object.assign(HTMLElement.prototype, {
      setPointerCapture: (id: number) => captured.add(id),
      releasePointerCapture: (id: number) => captured.delete(id),
      hasPointerCapture: (id: number) => captured.has(id),
    })
    onTestFinished(() => {
      for (const key of ['setPointerCapture', 'releasePointerCapture', 'hasPointerCapture']) {
        Reflect.deleteProperty(HTMLElement.prototype, key)
      }
    })
    render(<Harness />)
    layout()
    dragFirstTo(120)
    expect(captured.has(1)).toBe(true)
    fireEvent.keyDown(button(0), { key: 'Escape' })
    expect(captured.has(1)).toBe(false)
  })

  it('a cancel inside onStart leaves no frame loop and no overlay', () => {
    render(<Harness onStart={() => fireEvent.blur(window)} />)
    const { scroll } = layout({ viewport: 100 })
    dragFirstTo(95)
    expect(overlay()).toBeNull()
    tick(16 * 10)
    expect(scroll()).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([
    ['fewer', { refOn: 'parent' }],
    ['more', { extraChild: true }],
  ] as const)(
    'a lift on a list with %s children than count leaves no overlay and no press',
    (_name, wiring) => {
      const onDrop = vi.fn()
      render(<Harness onDrop={onDrop} {...wiring} />)
      layout()
      const input = pointer()
      input.down(button(2), 116)
      input.move(140)
      expect(overlay()).toBeNull()
      expect(fireEvent.keyDown(button(2), { key: 'Escape' })).toBe(true)
      input.up(140)
      tick(SETTLE_MS)
      expect(overlay()).toBeNull()
      expect(onDrop).not.toHaveBeenCalled()
      expect(vi.getTimerCount()).toBe(0)
    },
  )
})
