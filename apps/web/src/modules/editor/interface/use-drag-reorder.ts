import {
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefCallback,
  useEffect,
  useLayoutEffect,
  useState,
} from 'react'
import { flushSync } from 'react-dom'
import {
  autoScrollDelta,
  DRAG_THRESHOLD_PX,
  itemStep,
  LONG_PRESS_MS,
  SETTLE_MS,
  type Span,
  shiftFor,
  slotIndex,
  slotStart,
} from './drag-reorder.ts'

export type DragReorderOptions = {
  axis: 'x' | 'y'
  count: number
  disabled: boolean
  /**
   * Compared by identity (`Object.is`): a new value while a press or drag runs cancels it with no `onDrop`.
   * Pass the document and the lock, memoised; a new array on every render cancels every drag.
   */
  resetKey: unknown
  onDrop(from: number, to: number): void
  onStart?(): void
  /** A touch long press on an item while disabled. */
  onLockedPress?(): void
}

export type DragItemProps = {
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void
  onContextMenu: (event: ReactMouseEvent<HTMLElement>) => void
  style: CSSProperties | undefined
  /** `item` when the item can be dragged (grab cursor), `source` for the empty slot of the dragged one. */
  'data-drag'?: 'item' | 'source'
}

export type DragReorder = {
  /** A callback ref for the list; its children are the items, in order. */
  listRef: RefCallback<HTMLElement>
  itemProps(index: number): DragItemProps
  dragging: boolean
}

const AXES = {
  x: {
    start: 'left',
    end: 'right',
    client: 'clientX',
    scroll: 'scrollLeft',
    scrollSize: 'scrollWidth',
    clientSize: 'clientWidth',
    overflow: 'overflowX',
    translate: 'translateX',
  },
  y: {
    start: 'top',
    end: 'bottom',
    client: 'clientY',
    scroll: 'scrollTop',
    scrollSize: 'scrollHeight',
    clientSize: 'clientHeight',
    overflow: 'overflowY',
    translate: 'translateY',
  },
} as const

type Axis = (typeof AXES)[keyof typeof AXES]

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)'
const SLIDE = `transform ${SETTLE_MS}ms ease-out`
const LIFT_BUZZ_MS = 10

type DragView = { from: number; to: number; step: number; reduced: boolean }

type Drag = {
  readonly axis: Axis
  readonly overlay: HTMLElement
  readonly box: HTMLElement
  readonly boxStart: number
  readonly boxEnd: number
  readonly spans: readonly Span[]
  readonly itemStart: number
  readonly reduced: boolean
  pointer: number
  to: number
  carry: number
  frame: number
}

type Press = {
  readonly index: number
  readonly item: HTMLElement
  readonly pointerId: number
  readonly touch: boolean
  readonly origin: { readonly clientX: number; readonly clientY: number }
  readonly count: number
  readonly resetKey: unknown
  readonly disabled: boolean
  readonly controller: AbortController
  timer?: ReturnType<typeof setTimeout>
  drag?: Drag
}

const prefersReducedMotion = () =>
  typeof window.matchMedia === 'function' && window.matchMedia(REDUCED_MOTION).matches

/** The nearest box that scrolls on the axis, starting with the list itself. */
function scrollBoxOf(list: HTMLElement, axis: Axis): HTMLElement {
  for (let node: HTMLElement | null = list; node; node = node.parentElement) {
    const overflow = getComputedStyle(node)[axis.overflow]
    const scrolls = overflow === 'auto' || overflow === 'scroll'
    if (scrolls && node[axis.scrollSize] > node[axis.clientSize]) return node
  }
  return list
}

/** A fixed copy of the item on `document.body`; `cloneNode` leaves canvases blank, so their pixels are copied. */
function overlayOf(item: HTMLElement, rect: DOMRect): HTMLElement {
  const overlay = document.createElement('div')
  overlay.className = 'drag-overlay drag-overlay--lifted'
  overlay.setAttribute('aria-hidden', 'true')
  overlay.setAttribute('inert', '')
  Object.assign(overlay.style, {
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
  })
  overlay.append(item.cloneNode(true))
  const sources = item.querySelectorAll('canvas')
  overlay.querySelectorAll('canvas').forEach((canvas, i) => {
    const source = sources[i]
    if (source) canvas.getContext('2d')?.drawImage(source, 0, 0)
  })
  document.body.append(overlay)
  return overlay
}

/**
 * Swallows the click the browser sends right after the drop's pointerup; returns a function that stops it early.
 * @param upOf - The drop came from a button-up move: wait for this pointer's late pointerup before the end timer starts.
 */
function swallowNextClick(upOf?: number): () => void {
  const done = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const endSoon = () => {
    timer ??= setTimeout(() => done.abort())
  }
  if (upOf === undefined) endSoon()
  else {
    const onUp = (event: PointerEvent) => {
      if (event.pointerId === upOf) endSoon()
    }
    document.addEventListener('pointerup', onUp, { capture: true, signal: done.signal })
  }
  const swallow = (event: MouseEvent) => {
    event.stopPropagation()
    event.preventDefault()
    done.abort()
  }
  document.addEventListener('click', swallow, { capture: true, signal: done.signal })
  return () => {
    clearTimeout(timer)
    done.abort()
  }
}

function createEngine(initial: DragReorderOptions, setView: (update: SetView) => void) {
  let options = initial
  let list: HTMLElement | null = null
  let press: Press | null = null
  /** Outlives the press: a swallow can still wait for its pointerup after the drop settles. */
  let endSwallow: (() => void) | undefined

  const onTouchMove = (event: TouchEvent) => {
    if (press?.drag) event.preventDefault()
  }

  function cancel(): void {
    endSwallow?.()
    endSwallow = undefined
    const current = press
    if (!current) return
    press = null
    current.controller.abort()
    clearTimeout(current.timer)
    if (!current.drag) return
    if (current.item.hasPointerCapture?.(current.pointerId)) {
      current.item.releasePointerCapture(current.pointerId)
    }
    cancelAnimationFrame(current.drag.frame)
    current.drag.overlay.remove()
    setView(null)
  }

  function place(session: Press, drag: Drag): void {
    const { axis } = drag
    const pointerInBox = drag.pointer - drag.boxStart + drag.box[axis.scroll]
    drag.overlay.style.transform = `${axis.translate}(${drag.pointer - session.origin[axis.client]}px)`
    const to = slotIndex(pointerInBox, drag.spans, session.index)
    if (to === drag.to) return
    drag.to = to
    setView((view) => view && { ...view, to })
  }

  function scrollFrame(session: Press, drag: Drag): void {
    drag.carry += autoScrollDelta(drag.pointer, drag.boxStart, drag.boxEnd)
    const whole = Math.trunc(drag.carry)
    if (whole !== 0) {
      drag.carry -= whole
      drag.box[drag.axis.scroll] += whole
      place(session, drag)
    }
    drag.frame = requestAnimationFrame(() => scrollFrame(session, drag))
  }

  function lift(session: Press, pointer: number): void {
    if (!list) return
    const axis = AXES[options.axis]
    const box = scrollBoxOf(list, axis)
    const boxRect = box.getBoundingClientRect()
    const scroll = box[axis.scroll]
    const spans = Array.from(list.children, (child) => {
      const rect = child.getBoundingClientRect()
      const start = rect[axis.start] - boxRect[axis.start] + scroll
      return { start, end: start + rect[axis.end] - rect[axis.start] }
    })
    if (spans.length !== session.count) {
      cancel()
      return
    }
    const step = itemStep(spans, session.index)
    const rect = session.item.getBoundingClientRect()
    const reduced = prefersReducedMotion()
    const drag: Drag = {
      axis,
      overlay: overlayOf(session.item, rect),
      box,
      boxStart: boxRect[axis.start],
      boxEnd: boxRect[axis.end],
      spans,
      itemStart: rect[axis.start],
      reduced,
      pointer,
      to: session.index,
      carry: 0,
      frame: 0,
    }
    session.drag = drag
    session.item.setPointerCapture?.(session.pointerId)
    /** A wheel, key or `scrollIntoView` scroll sends no pointermove, so the slot is found again here. */
    box.addEventListener('scroll', () => place(session, drag), {
      passive: true,
      signal: session.controller.signal,
    })
    setView({ from: session.index, to: session.index, step, reduced })
    if (session.touch) navigator.vibrate?.(LIFT_BUZZ_MS)
    place(session, drag)
    drag.frame = requestAnimationFrame(() => scrollFrame(session, drag))
    /** Last, so a cancel it causes finds the frame loop and the overlay to clean up. */
    options.onStart?.()
  }

  function move(session: Press, event: PointerEvent): void {
    if (event.pointerId !== session.pointerId) return
    if ((event.buttons & 1) === 0) {
      /** macOS can report the release on the last move before the pointerup, so a lifted drag drops. */
      if (session.drag) release(session, event)
      else cancel()
      return
    }
    if (session.drag) {
      session.drag.pointer = event[session.drag.axis.client]
      place(session, session.drag)
      return
    }
    const moved = Math.hypot(
      event.clientX - session.origin.clientX,
      event.clientY - session.origin.clientY,
    )
    if (moved <= DRAG_THRESHOLD_PX) return
    if (session.touch) cancel()
    else lift(session, event[AXES[options.axis].client])
  }

  function release(session: Press, event: PointerEvent): void {
    if (event.pointerId !== session.pointerId) return
    const drag = session.drag
    if (!drag) {
      cancel()
      return
    }
    session.controller.abort()
    endSwallow?.()
    endSwallow = swallowNextClick(event.type === 'pointermove' ? event.pointerId : undefined)
    cancelAnimationFrame(drag.frame)
    const { index: from } = session
    const { to, overlay, axis } = drag
    const finish = () => {
      press = null
      /** One commit for the new order and the cleared shifts, so no frame shows both or neither. */
      flushSync(() => {
        setView(null)
        if (to !== from) options.onDrop(from, to)
      })
      overlay.remove()
    }
    if (drag.reduced) {
      finish()
      return
    }
    const landing = slotStart(drag.spans, from, to) + drag.boxStart - drag.box[axis.scroll]
    overlay.style.transition = `${SLIDE}, scale ${SETTLE_MS}ms ease-out`
    overlay.style.transform = `${axis.translate}(${landing - drag.itemStart}px)`
    overlay.classList.remove('drag-overlay--lifted')
    session.timer = setTimeout(finish, SETTLE_MS)
  }

  function pointerDown(index: number, event: ReactPointerEvent<HTMLElement>): void {
    if (press || event.button !== 0) return
    if (event.target instanceof Element && event.target.closest('[data-drag-ignore]')) return
    const touch = event.pointerType === 'touch'
    if (options.disabled ? !touch : options.count < 2) return
    const session: Press = {
      index,
      item: event.currentTarget,
      pointerId: event.pointerId,
      touch,
      origin: { clientX: event.clientX, clientY: event.clientY },
      count: options.count,
      resetKey: options.resetKey,
      disabled: options.disabled,
      controller: new AbortController(),
    }
    press = session
    if (touch) {
      session.timer = setTimeout(() => {
        if (session.disabled) options.onLockedPress?.()
        else lift(session, session.origin[AXES[options.axis].client])
      }, LONG_PRESS_MS)
    }
    const { signal } = session.controller
    document.addEventListener('pointermove', (e) => move(session, e), { signal })
    document.addEventListener('pointerup', (e) => release(session, e), { signal })
    document.addEventListener(
      'pointercancel',
      (e) => {
        if (e.pointerId === session.pointerId) cancel()
      },
      { signal },
    )
    /** Capture phase, so the Escape that cancels a drag does not also close a sheet or dialog. */
    document.addEventListener(
      'keydown',
      (e) => {
        if (e.key !== 'Escape') return
        e.preventDefault()
        e.stopPropagation()
        cancel()
      },
      { capture: true, signal },
    )
    /** The menu can take the pointerup (macOS ctrl+click); a touch press blocks the menu instead. */
    if (!touch) document.addEventListener('contextmenu', cancel, { signal })
    window.addEventListener('blur', cancel, { signal })
  }

  return {
    cancel,
    pointerDown,
    attach(el: HTMLElement | null) {
      list = el
      if (!el) return
      el.addEventListener('touchmove', onTouchMove, { passive: false })
      return () => {
        el.removeEventListener('touchmove', onTouchMove)
        list = null
      }
    },
    contextMenu(event: ReactMouseEvent<HTMLElement>) {
      if (press?.touch) event.preventDefault()
    },
    /** Takes the latest options; a press that began under another count, resetKey or disabled value is cancelled. */
    sync(next: DragReorderOptions) {
      options = next
      if (
        press &&
        (press.count !== next.count ||
          !Object.is(press.resetKey, next.resetKey) ||
          press.disabled !== next.disabled)
      ) {
        cancel()
      }
    },
  }
}

type SetView = DragView | null | ((view: DragView | null) => DragView | null)

/**
 * Pointer drag to reorder a list: mouse and pen start after a small move, touch after a long press.
 * An overlay copy follows the pointer on one axis, siblings slide toward the gap, the list
 * auto-scrolls near its edges, and `onDrop(from, to)` runs once after the drop settles.
 */
export function useDragReorder(options: DragReorderOptions): DragReorder {
  const [view, setView] = useState<DragView | null>(null)
  const [engine] = useState(() => createEngine(options, setView))

  useLayoutEffect(() => engine.sync(options))
  useEffect(() => engine.cancel, [engine])

  const axis = AXES[options.axis]
  const draggable = !options.disabled && options.count > 1
  return {
    listRef: engine.attach,
    dragging: view !== null,
    itemProps: (index) => {
      const shift = view && shiftFor(index, view.from, view.to, view.step)
      return {
        onPointerDown: (event) => engine.pointerDown(index, event),
        onContextMenu: engine.contextMenu,
        style:
          view && index !== view.from
            ? {
                transform: shift ? `${axis.translate}(${shift}px)` : undefined,
                transition: view.reduced ? undefined : SLIDE,
              }
            : undefined,
        'data-drag': draggable ? (view?.from === index ? 'source' : 'item') : undefined,
      }
    },
  }
}
