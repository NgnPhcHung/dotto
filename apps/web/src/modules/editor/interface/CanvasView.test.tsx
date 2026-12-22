// @vitest-environment jsdom
import 'vitest-canvas-mock'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createEditorService } from '../application/editor.service.ts'
import type { Point } from '../domain/geometry.ts'
import { type CanvasMarker, CanvasView } from './CanvasView.tsx'
import { EditorProvider } from './EditorContext.tsx'

// 256 CSS px for a 32 x 32 doc fits at zoom 8 with no pan, so screen px / 8 = doc px.
let resizeTo: (width: number) => void = () => undefined

vi.stubGlobal(
  'ResizeObserver',
  class {
    constructor(
      private readonly callback: (
        entries: Array<{ contentRect: { width: number; height: number } }>,
      ) => void,
    ) {}
    observe(): void {
      resizeTo = (width) => this.callback([{ contentRect: { width, height: 256 } }])
      resizeTo(256)
    }
    disconnect(): void {
      resizeTo = () => undefined
    }
  },
)

const setup = (
  onZoomChange: (zoom: number) => void = () => undefined,
  extra: { onHover?: (point: Point | null) => void; markers?: readonly CanvasMarker[] } = {},
) => {
  let nextId = 0
  const service = createEditorService({
    now: () => new Date('2026-11-28T10:00:00.000Z'),
    newId: () => `layer${++nextId}`,
    setTimer: () => 0,
    clearTimer: () => undefined,
  })
  const view = render(
    <EditorProvider service={service}>
      <CanvasView onZoomChange={onZoomChange} {...extra} />
    </EditorProvider>,
  )
  const canvas = view.container.querySelector('canvas')
  if (!canvas) throw new Error('no canvas')
  canvas.setPointerCapture = vi.fn()
  return { service, canvas }
}

const paintAt = (x: number, y: number) => ({
  op: 'pixels' as const,
  color: '#ff0000ff',
  points: [{ x, y }],
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('CanvasView frame view', () => {
  const spyRender = () => vi.spyOn(CanvasRenderingContext2D.prototype, 'putImageData')

  it('switching the active frame redraws all with the new view', () => {
    const put = spyRender()
    const { service } = setup()
    act(() => {
      service.addFrame()
    })
    put.mockClear()
    act(() => {
      service.setActiveFrame(0)
    })
    const image = put.mock.calls.at(-1)?.[0]
    expect([image?.width, image?.height]).toEqual([32, 32])
    expect(service.getSnapshot().activeFrame).toBe(0)
  })

  it('onion toggle redraws all', () => {
    const put = spyRender()
    const { service } = setup()
    put.mockClear()
    act(() => {
      service.setOnionSkin(true)
    })
    const image = put.mock.calls.at(-1)?.[0]
    expect([image?.width, image?.height]).toEqual([32, 32])
  })
  it('passes the live frame and onion state to the renderer', () => {
    const put = spyRender()
    const { service } = setup()
    const layer = service.getSnapshot().activeLayerId
    const alphaAt33 = () => put.mock.calls.at(-1)?.[0].data[(3 * 32 + 3) * 4 + 3]
    act(() => {
      service.applyOps([{ ...paintAt(3, 3), layer }], 'user')
    })
    act(() => {
      service.addFrame()
    })
    expect(alphaAt33()).toBe(0)
    act(() => {
      service.setOnionSkin(true)
    })
    // onion ghost: round(255 * 0.3) = round(76.5) = 77
    expect(alphaAt33()).toBe(77)
  })
})

describe('CanvasView', () => {
  it('pencil drag: down, move, up is one undo step with integer doc points', () => {
    const { service, canvas } = setup()
    const beginStroke = vi.spyOn(service, 'beginStroke')
    const strokeTo = vi.spyOn(service, 'strokeTo')

    fireEvent.pointerDown(canvas, { button: 0, pointerId: 1, clientX: 13.7, clientY: 20.2 })
    fireEvent.pointerMove(canvas, { button: 0, pointerId: 1, clientX: 45.5, clientY: 20.9 })
    fireEvent.pointerMove(canvas, { button: 0, pointerId: 1, clientX: 77.1, clientY: 33.3 })
    fireEvent.pointerUp(canvas, { button: 0, pointerId: 1, clientX: 77.1, clientY: 33.3 })

    expect(beginStroke).toHaveBeenCalledWith({ x: 1, y: 2 })
    expect(strokeTo.mock.calls.map(([p]) => p)).toEqual([
      { x: 5, y: 2 },
      { x: 9, y: 4 },
    ])
    expect(service.getSnapshot().canUndo).toBe(true)
    service.undo()
    expect(service.getSnapshot().canUndo).toBe(false)
  })

  it('render: two changes before one render redraw all; one change redraws its rect', () => {
    const putImageData = vi.spyOn(CanvasRenderingContext2D.prototype, 'putImageData')
    const { service } = setup()
    const layer = service.getSnapshot().activeLayerId
    const lastPutSize = () => {
      const image = putImageData.mock.calls.at(-1)?.[0]
      return [image?.width, image?.height]
    }

    act(() => {
      service.applyOps([{ ...paintAt(3, 3), layer }], 'user')
    })
    const oneChange = lastPutSize()
    act(() => {
      service.applyOps([{ ...paintAt(0, 0), layer }], 'user')
      service.applyOps([{ ...paintAt(5, 5), layer }], 'user')
    })

    expect(oneChange).toEqual([1, 1])
    expect(lastPutSize()).toEqual([32, 32])
  })

  it('AI batch with reveal on the next revision: queues a reveal frame instead of a dirty render', () => {
    const putImageData = vi.spyOn(CanvasRenderingContext2D.prototype, 'putImageData')
    const requestFrame = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1)
    const { service } = setup()
    const layer = service.getSnapshot().activeLayerId
    putImageData.mockClear()

    act(() => {
      service.applyOps([{ ...paintAt(3, 3), layer }], 'ai', { reveal: true })
    })

    expect(putImageData).not.toHaveBeenCalled()
    expect(requestFrame).toHaveBeenCalledTimes(1)
  })

  it('skipped revision with reveal: redraws all, no reveal frame', () => {
    const putImageData = vi.spyOn(CanvasRenderingContext2D.prototype, 'putImageData')
    const requestFrame = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1)
    const { service } = setup()
    const layer = service.getSnapshot().activeLayerId
    putImageData.mockClear()

    act(() => {
      service.applyOps([{ ...paintAt(0, 0), layer }], 'ai', { reveal: true })
      service.applyOps([{ ...paintAt(5, 5), layer }], 'ai', { reveal: true })
    })
    const image = putImageData.mock.calls.at(-1)?.[0]

    expect([image?.width, image?.height]).toEqual([32, 32])
    expect(requestFrame).not.toHaveBeenCalled()
  })

  it('unmount during a reveal: cancels the pending frame', () => {
    vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(7)
    const cancelFrame = vi.spyOn(window, 'cancelAnimationFrame')
    const { service } = setup()
    const layer = service.getSnapshot().activeLayerId
    act(() => {
      service.applyOps([{ ...paintAt(3, 3), layer }], 'ai', { reveal: true })
    })

    cleanup()

    expect(cancelFrame).toHaveBeenCalledWith(7)
  })

  const wheel = (canvas: HTMLCanvasElement, init: WheelEventInit, time = 0) => {
    const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init })
    Object.defineProperty(event, 'timeStamp', { value: time })
    canvas.dispatchEvent(event)
  }
  const zooms = (onZoom: ReturnType<typeof vi.fn>) => onZoom.mock.calls.map(([zoom]) => zoom)

  it('a left press on the canvas blurs a focused input outside it', () => {
    const { canvas } = setup()
    const input = document.body.appendChild(document.createElement('input'))
    input.focus()
    fireEvent.pointerDown(canvas, { button: 0, pointerId: 1, clientX: 28, clientY: 20 })
    expect(document.activeElement).not.toBe(input)
    input.remove()
  })

  it('wheel: ctrl + one notch zooms one step', () => {
    const onZoom = vi.fn()
    const { canvas } = setup(onZoom)
    onZoom.mockClear()
    wheel(canvas, { deltaY: -100, ctrlKey: true })
    expect(zooms(onZoom)).toEqual([10])
  })

  it('wheel: cmd + wheel zooms too', () => {
    const onZoom = vi.fn()
    const { canvas } = setup(onZoom)
    onZoom.mockClear()
    wheel(canvas, { deltaY: -100, metaKey: true })
    expect(zooms(onZoom)).toEqual([10])
  })

  it('wheel: pinch deltas summing -22 zoom one step', () => {
    const onZoom = vi.fn()
    const { canvas } = setup(onZoom)
    onZoom.mockClear()
    for (const time of [0, 10, 20, 30]) wheel(canvas, { deltaY: -5.5, ctrlKey: true }, time)
    expect(zooms(onZoom)).toEqual([10])
  })

  it('wheel: a leftover is dropped after 150 ms', () => {
    const onZoom = vi.fn()
    const { canvas } = setup(onZoom)
    onZoom.mockClear()
    wheel(canvas, { deltaY: -15, ctrlKey: true }, 0)
    wheel(canvas, { deltaY: -15, ctrlKey: true }, 160)
    expect(zooms(onZoom)).toEqual([])
  })

  it('wheel: a direction change resets the sum', () => {
    const onZoom = vi.fn()
    const { canvas } = setup(onZoom)
    onZoom.mockClear()
    wheel(canvas, { deltaY: -15, ctrlKey: true }, 0)
    wheel(canvas, { deltaY: 25, ctrlKey: true }, 10)
    expect(zooms(onZoom)).toEqual([6])
  })

  it('wheel: a zero deltaY keeps the sum', () => {
    const onZoom = vi.fn()
    const { canvas } = setup(onZoom)
    onZoom.mockClear()
    wheel(canvas, { deltaY: -15, ctrlKey: true }, 0)
    wheel(canvas, { deltaX: 5, deltaY: 0, ctrlKey: true }, 10)
    wheel(canvas, { deltaY: -10, ctrlKey: true }, 20)
    expect(zooms(onZoom)).toEqual([10])
  })

  it('wheel: plain wheel pans and never zooms', () => {
    const onZoom = vi.fn()
    const { service, canvas } = setup(onZoom)
    const beginStroke = vi.spyOn(service, 'beginStroke')
    onZoom.mockClear()
    wheel(canvas, { deltaX: 120 })
    fireEvent.pointerDown(canvas, { button: 0, pointerId: 1, clientX: 10, clientY: 10 })
    expect(zooms(onZoom)).toEqual([8])
    expect(beginStroke).toHaveBeenCalledWith({ x: 16, y: 1 })
  })

  it('wheel: line mode is scaled to pixels', () => {
    const { service, canvas } = setup()
    const beginStroke = vi.spyOn(service, 'beginStroke')
    wheel(canvas, { deltaY: 3, deltaMode: 1 })
    fireEvent.pointerDown(canvas, { button: 0, pointerId: 1, clientX: 10, clientY: 10 })
    expect(beginStroke).toHaveBeenCalledWith({ x: 1, y: 7 })
  })

  describe('touch', () => {
    const touch = (id: number, x: number, y: number) => ({
      pointerId: id,
      pointerType: 'touch',
      button: 0,
      clientX: x,
      clientY: y,
    })
    const startPinch = (canvas: HTMLCanvasElement) => {
      fireEvent.pointerDown(canvas, touch(1, 100, 128))
      fireEvent.pointerDown(canvas, touch(2, 156, 128))
    }

    it("a second finger cancels the first finger's stroke", () => {
      const { service, canvas } = setup()
      const cancelStroke = vi.spyOn(service, 'cancelStroke')
      const endStroke = vi.spyOn(service, 'endStroke')
      fireEvent.pointerDown(canvas, touch(1, 10, 10))
      fireEvent.pointerDown(canvas, touch(2, 50, 50))
      expect(cancelStroke).toHaveBeenCalledTimes(1)
      expect(endStroke).not.toHaveBeenCalled()
      expect(service.getSnapshot().canUndo).toBe(false)
    })

    it('fingers do not cancel an active pen stroke', () => {
      const { service, canvas } = setup()
      const cancelStroke = vi.spyOn(service, 'cancelStroke')
      const endStroke = vi.spyOn(service, 'endStroke')
      const pen = { pointerId: 5, pointerType: 'pen', button: 0, clientX: 10, clientY: 10 }
      fireEvent.pointerDown(canvas, pen)
      fireEvent.pointerDown(canvas, touch(1, 100, 128))
      fireEvent.pointerDown(canvas, touch(2, 156, 128))
      fireEvent.pointerUp(canvas, pen)
      expect(cancelStroke).not.toHaveBeenCalled()
      expect(endStroke).toHaveBeenCalledTimes(1)
    })

    it('a jittering held spread keeps the zoom anchored to the pinch start', () => {
      const onZoom = vi.fn()
      const { canvas } = setup(onZoom)
      startPinch(canvas)
      fireEvent.pointerMove(canvas, touch(2, 184, 128))
      fireEvent.pointerMove(canvas, touch(2, 184, 129))
      fireEvent.pointerMove(canvas, touch(2, 184, 128))
      expect(zooms(onZoom).at(-1)).toBe(10)
    })

    it('spreading two fingers zooms in one step', () => {
      const onZoom = vi.fn()
      const { canvas } = setup(onZoom)
      startPinch(canvas)
      fireEvent.pointerMove(canvas, touch(2, 170, 128))
      expect(zooms(onZoom).at(-1)).toBe(10)
    })

    it('pinching in zooms out one step', () => {
      const onZoom = vi.fn()
      const { canvas } = setup(onZoom)
      startPinch(canvas)
      fireEvent.pointerMove(canvas, touch(2, 142, 128))
      expect(zooms(onZoom).at(-1)).toBe(6)
    })

    it('moving both fingers pans', () => {
      const onZoom = vi.fn()
      const { service, canvas } = setup(onZoom)
      const beginStroke = vi.spyOn(service, 'beginStroke')
      fireEvent.pointerDown(canvas, touch(1, 28, 128))
      fireEvent.pointerDown(canvas, touch(2, 228, 128))
      fireEvent.pointerMove(canvas, touch(1, 12, 128))
      fireEvent.pointerMove(canvas, touch(2, 212, 128))
      fireEvent.pointerUp(canvas, touch(1, 12, 128))
      fireEvent.pointerUp(canvas, touch(2, 212, 128))
      fireEvent.pointerDown(canvas, { button: 0, pointerId: 9, clientX: 10, clientY: 10 })
      expect(zooms(onZoom).every((zoom) => zoom === 8)).toBe(true)
      expect(beginStroke).toHaveBeenLastCalledWith({ x: 3, y: 1 })
    })

    it('after one finger lifts, the other does not draw', () => {
      const { service, canvas } = setup()
      const beginStroke = vi.spyOn(service, 'beginStroke')
      const strokeTo = vi.spyOn(service, 'strokeTo')
      startPinch(canvas)
      fireEvent.pointerUp(canvas, touch(2, 156, 128))
      fireEvent.pointerMove(canvas, touch(1, 60, 60))
      expect(strokeTo).not.toHaveBeenCalled()
      expect(beginStroke).toHaveBeenCalledTimes(1)
    })

    it('pointercancel ends the pinch; a new pair pinches again', () => {
      const onZoom = vi.fn()
      const { canvas } = setup(onZoom)
      startPinch(canvas)
      fireEvent.pointerCancel(canvas, touch(2, 156, 128))
      fireEvent.pointerDown(canvas, touch(3, 156, 128))
      fireEvent.pointerMove(canvas, touch(3, 170, 128))
      expect(zooms(onZoom).at(-1)).toBe(10)
    })

    it('a third finger is ignored', () => {
      const onZoom = vi.fn()
      const { canvas } = setup(onZoom)
      startPinch(canvas)
      fireEvent.pointerDown(canvas, touch(3, 200, 128))
      onZoom.mockClear()
      fireEvent.pointerMove(canvas, touch(3, 250, 250))
      expect(zooms(onZoom)).toEqual([])
      fireEvent.pointerMove(canvas, touch(2, 170, 128))
      expect(zooms(onZoom).at(-1)).toBe(10)
    })
  })

  describe('space', () => {
    it('a left press on the canvas blurs a focused button after Space', () => {
      const { service, canvas } = setup()
      const beginStroke = vi.spyOn(service, 'beginStroke')
      const button = document.body.appendChild(document.createElement('button'))
      button.focus()
      fireEvent.keyDown(button, { code: 'Space' })
      fireEvent.pointerDown(canvas, { button: 0, pointerId: 1, clientX: 10, clientY: 10 })
      expect(document.activeElement).not.toBe(button)
      expect(beginStroke).not.toHaveBeenCalled()
      button.remove()
    })
  })

  it('pointer down while a stroke is active is ignored', () => {
    const { service, canvas } = setup()
    const beginStroke = vi.spyOn(service, 'beginStroke')

    fireEvent.pointerDown(canvas, { button: 0, pointerId: 1, clientX: 10, clientY: 10 })
    fireEvent.pointerDown(canvas, { button: 0, pointerId: 2, clientX: 50, clientY: 50 })

    expect(beginStroke).toHaveBeenCalledTimes(1)
  })

  it('a second pointer cannot move or end the active stroke', () => {
    const { service, canvas } = setup()
    const strokeTo = vi.spyOn(service, 'strokeTo')
    const endStroke = vi.spyOn(service, 'endStroke')

    fireEvent.pointerDown(canvas, { button: 0, pointerId: 1, clientX: 10, clientY: 10 })
    fireEvent.pointerDown(canvas, { button: 0, pointerId: 2, clientX: 50, clientY: 50 })
    fireEvent.pointerMove(canvas, { button: 0, pointerId: 2, clientX: 90, clientY: 90 })
    fireEvent.pointerUp(canvas, { button: 0, pointerId: 2, clientX: 90, clientY: 90 })

    expect(strokeTo).not.toHaveBeenCalled()
    expect(endStroke).not.toHaveBeenCalled()
  })

  describe('hover', () => {
    it('reports the doc pixel once per change and null on leave', () => {
      const onHover = vi.fn()
      const { canvas } = setup(undefined, { onHover })
      fireEvent.pointerMove(canvas, {
        pointerId: 1,
        pointerType: 'mouse',
        clientX: 13.7,
        clientY: 20.2,
      })
      fireEvent.pointerMove(canvas, {
        pointerId: 1,
        pointerType: 'mouse',
        clientX: 14.5,
        clientY: 21,
      })
      fireEvent.pointerMove(canvas, {
        pointerId: 1,
        pointerType: 'mouse',
        clientX: 45.5,
        clientY: 20.9,
      })
      fireEvent.pointerLeave(canvas, { pointerId: 1 })
      expect(onHover.mock.calls.map(([p]) => p)).toEqual([{ x: 1, y: 2 }, { x: 5, y: 2 }, null])
    })

    it('gives null outside the document and reports a touching finger', () => {
      const onHover = vi.fn()
      const { canvas } = setup(undefined, { onHover })
      fireEvent.pointerMove(canvas, {
        pointerId: 1,
        pointerType: 'mouse',
        clientX: 45,
        clientY: 10,
      })
      fireEvent.pointerMove(canvas, {
        pointerId: 1,
        pointerType: 'mouse',
        clientX: -5,
        clientY: 10,
      })
      fireEvent.pointerDown(canvas, {
        pointerId: 2,
        pointerType: 'touch',
        button: 0,
        clientX: 10,
        clientY: 10,
      })
      expect(onHover.mock.calls.map(([p]) => p)).toEqual([{ x: 5, y: 1 }, null, { x: 1, y: 1 }])
    })

    it.each([
      ['right', 258, 10],
      ['bottom', 10, 258],
    ])('gives null past the %s edge', (_edge, clientX, clientY) => {
      const onHover = vi.fn()
      const { canvas } = setup(undefined, { onHover })
      fireEvent.pointerMove(canvas, {
        pointerId: 1,
        pointerType: 'mouse',
        clientX: 10,
        clientY: 10,
      })
      fireEvent.pointerMove(canvas, { pointerId: 1, pointerType: 'mouse', clientX, clientY })
      expect(onHover.mock.calls.map(([p]) => p)).toEqual([{ x: 1, y: 1 }, null])
    })

    it('re-checks after a wheel pan under a resting pointer', () => {
      const onHover = vi.fn()
      const { canvas } = setup(undefined, { onHover })
      fireEvent.pointerMove(canvas, {
        pointerId: 1,
        pointerType: 'mouse',
        clientX: 100,
        clientY: 20,
      })
      wheel(canvas, { deltaX: 80 })
      expect(onHover.mock.calls.map(([p]) => p)).toEqual([
        { x: 12, y: 2 },
        { x: 22, y: 2 },
      ])
    })
  })

  describe('hover ownership', () => {
    const seen = (onHover: ReturnType<typeof vi.fn>) => onHover.mock.calls.map(([p]) => p)

    it('a pinch shows no cursor, even while panning', () => {
      const onHover = vi.fn()
      const { canvas } = setup(undefined, { onHover })
      const finger = (id: number, x: number, y: number) => ({
        pointerId: id,
        pointerType: 'touch',
        button: 0,
        clientX: x,
        clientY: y,
      })
      fireEvent.pointerDown(canvas, finger(1, 40, 40))
      fireEvent.pointerDown(canvas, finger(2, 200, 200))
      fireEvent.pointerDown(canvas, finger(3, 100, 100))
      fireEvent.pointerDown(canvas, { ...finger(4, 100, 100), pointerType: 'pen' })
      fireEvent.pointerMove(canvas, finger(1, 120, 40))
      fireEvent.pointerMove(canvas, finger(2, 280, 200))
      expect(seen(onHover)).toEqual([{ x: 5, y: 5 }, null])
    })

    it('hover follows only the pen, not a palm', () => {
      const onHover = vi.fn()
      const { canvas } = setup(undefined, { onHover })
      const pen = (x: number) => ({
        pointerId: 5,
        pointerType: 'pen',
        button: 0,
        clientX: x,
        clientY: 20,
      })
      const palm = (x: number) => ({
        pointerId: 6,
        pointerType: 'touch',
        button: 0,
        clientX: x,
        clientY: 200,
      })
      fireEvent.pointerDown(canvas, pen(20))
      fireEvent.pointerDown(canvas, palm(200))
      fireEvent.pointerMove(canvas, palm(210))
      fireEvent.pointerMove(canvas, pen(28))
      fireEvent.pointerLeave(canvas, { pointerId: 6 })
      wheel(canvas, { deltaX: 80 })
      expect(seen(onHover)).toEqual([
        { x: 2, y: 2 },
        { x: 3, y: 2 },
        { x: 13, y: 2 },
      ])
    })

    it('a middle-button pan sets the pointer before the camera moves', () => {
      const onHover = vi.fn()
      const { canvas } = setup(undefined, { onHover })
      const mid = (x: number) => ({
        pointerId: 1,
        pointerType: 'mouse',
        button: 1,
        clientX: x,
        clientY: 20,
      })
      fireEvent.pointerDown(canvas, mid(100))
      fireEvent.pointerMove(canvas, mid(180))
      expect(seen(onHover)).toEqual([{ x: 12, y: 2 }])
    })
  })

  describe('markers', () => {
    const marker = { x: 3, y: 2, color: '#ff00ff', label: 'Ana' }
    const place = (canvas: HTMLElement) =>
      canvas.parentElement?.querySelector<HTMLElement>('.canvas-marker')

    it('renders the label in an aria-hidden layer at the pixel center', () => {
      const { canvas } = setup(undefined, { markers: [marker] })
      const layer = canvas.parentElement?.querySelector('.canvas-markers')
      expect(layer?.getAttribute('aria-hidden')).toBe('true')
      expect(layer?.textContent).toBe('Ana')
      expect(place(canvas)?.style.transform).toBe('translate(28px, 20px)')
    })

    it('follows a pan and hides when off screen', () => {
      const { canvas } = setup(undefined, { markers: [{ ...marker, x: 20 }] })
      const el = place(canvas)
      wheel(canvas, { deltaX: 120 })
      expect(el?.style.transform).toBe('translate(44px, 20px)')
      wheel(canvas, { deltaX: 200 })
      expect(el?.hidden).toBe(true)
    })

    it('shows a hidden marker after the container grows', () => {
      const { canvas } = setup(undefined, { markers: [{ ...marker, x: 40 }] })
      const el = place(canvas)
      expect(el?.hidden).toBe(true)
      act(() => resizeTo(400))
      expect(el?.hidden).toBe(false)
    })

    it('moves after a zoom', () => {
      const { canvas } = setup(undefined, { markers: [marker] })
      wheel(canvas, { deltaY: -100, ctrlKey: true })
      expect(place(canvas)?.style.transform).toBe('translate(35px, 25px)')
    })

    it('do not change pointer handling on the canvas', () => {
      const { service, canvas } = setup(undefined, { markers: [marker] })
      const beginStroke = vi.spyOn(service, 'beginStroke')
      fireEvent.pointerDown(canvas, { button: 0, pointerId: 1, clientX: 28, clientY: 20 })
      expect(beginStroke).toHaveBeenCalledWith({ x: 3, y: 2 })
    })
  })

  describe('brush outline', () => {
    const outline = (canvas: HTMLElement) =>
      canvas.parentElement?.querySelector<HTMLElement>('.canvas-brush')
    const hoverAt = (canvas: HTMLElement, pointerType = 'mouse') =>
      fireEvent.pointerMove(canvas, { pointerId: 1, pointerType, clientX: 100, clientY: 20 })

    it('size 1 covers the hovered pixel', () => {
      const { canvas } = setup()
      hoverAt(canvas)
      const el = outline(canvas)
      expect(el?.hidden).toBe(false)
      expect([el?.style.transform, el?.style.width, el?.style.height]).toEqual([
        'translate(96px, 16px)',
        '8px',
        '8px',
      ])
    })

    it('size 3 is centred on the pixel and follows a zoom', () => {
      const { service, canvas } = setup()
      act(() => service.setBrushSize(3))
      hoverAt(canvas)
      const el = outline(canvas)
      expect([el?.style.transform, el?.style.width, el?.style.height]).toEqual([
        'translate(88px, 8px)',
        '24px',
        '24px',
      ])
      wheel(canvas, { deltaY: -100, ctrlKey: true, clientX: 100, clientY: 20 })
      expect([el?.style.transform, el?.style.width, el?.style.height]).toEqual([
        'translate(85px, 5px)',
        '30px',
        '30px',
      ])
    })

    it('is hidden for the line tool', () => {
      const { service, canvas } = setup()
      act(() => service.setActiveTool('line'))
      hoverAt(canvas)
      expect(outline(canvas)?.hidden).toBe(true)
    })

    it('is hidden after the pointer leaves', () => {
      const { canvas } = setup()
      hoverAt(canvas)
      fireEvent.pointerLeave(canvas, { pointerId: 1 })
      expect(outline(canvas)?.hidden).toBe(true)
    })

    it('is hidden while a middle-button pan runs, and back after', () => {
      const { canvas } = setup()
      const mid = { pointerId: 1, pointerType: 'mouse', button: 1, clientX: 100, clientY: 20 }
      hoverAt(canvas)
      fireEvent.pointerDown(canvas, mid)
      expect(outline(canvas)?.hidden).toBe(true)
      fireEvent.pointerUp(canvas, mid)
      expect(outline(canvas)?.hidden).toBe(false)
    })

    it('a finger press after a mouse hover hides it', () => {
      const { canvas } = setup()
      hoverAt(canvas)
      const finger = { pointerId: 2, pointerType: 'touch', button: 0, clientX: 40, clientY: 40 }
      fireEvent.pointerDown(canvas, finger)
      expect(outline(canvas)?.hidden).toBe(true)
    })

    it('shows outside the document where a big brush still paints', () => {
      const { service, canvas } = setup()
      act(() => service.setBrushSize(32))
      wheel(canvas, { deltaX: -80 })
      fireEvent.pointerMove(canvas, {
        pointerId: 1,
        pointerType: 'mouse',
        clientX: 56,
        clientY: 100,
      })
      const el = outline(canvas)
      expect(el?.hidden).toBe(false)
      expect([el?.style.transform, el?.style.width, el?.style.height]).toEqual([
        'translate(-64px, -24px)',
        '256px',
        '256px',
      ])
    })

    it('sits on the renderer device pixel after a fractional pan at dpr 2', () => {
      vi.spyOn(window, 'devicePixelRatio', 'get').mockReturnValue(2)
      const { canvas } = setup()
      wheel(canvas, { deltaX: -0.3, deltaY: -0.3 })
      hoverAt(canvas)
      const drawn = canvas
        .getContext('2d')
        ?.__getDrawCalls()
        .filter((c) => c.type === 'drawImage')
        .at(-1)
      expect([drawn?.props.dx, drawn?.props.dy]).toEqual([0.5, 0.5])
      expect(outline(canvas)?.style.transform).toBe('translate(96.5px, 16.5px)')
    })

    it('is back after a cancelled middle-button pan', () => {
      const { canvas } = setup()
      const mid = { pointerId: 1, pointerType: 'mouse', button: 1, clientX: 100, clientY: 20 }
      hoverAt(canvas)
      fireEvent.pointerDown(canvas, mid)
      fireEvent.pointerCancel(canvas, mid)
      expect(outline(canvas)?.hidden).toBe(false)
    })

    it('shows for the eraser', () => {
      const { service, canvas } = setup()
      act(() => service.setActiveTool('eraser'))
      hoverAt(canvas)
      expect(outline(canvas)?.hidden).toBe(false)
    })

    it('is hidden for touch', () => {
      const { canvas } = setup()
      hoverAt(canvas, 'touch')
      expect(outline(canvas)?.hidden).toBe(true)
    })
  })
})

describe('CanvasView zoom controls', () => {
  const zooms = (onZoom: ReturnType<typeof vi.fn>) => onZoom.mock.calls.map(([zoom]) => zoom)
  const press = (key: string, init: KeyboardEventInit = {}, target: Element | Window = window) =>
    fireEvent.keyDown(target, { key, ...init })

  it('groups the three buttons under the name Zoom', () => {
    setup()
    const group = screen.getByRole('group', { name: 'Zoom' })
    expect(group.querySelectorAll('button')).toHaveLength(3)
  })

  it('zoom in and zoom out buttons move one wheel step', () => {
    const onZoom = vi.fn()
    setup(onZoom)
    onZoom.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }))
    expect(zooms(onZoom)).toEqual([10, 7])
  })

  it('reset zoom returns to the fitted view', () => {
    const onZoom = vi.fn()
    setup(onZoom)
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    onZoom.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Reset zoom' }))
    expect(zooms(onZoom)).toEqual([8])
  })

  it('a wheel over the zoom group zooms the canvas and is default-prevented', () => {
    const onZoom = vi.fn()
    setup(onZoom)
    onZoom.mockClear()
    const button = screen.getByRole('button', { name: 'Zoom in' })
    const event = new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      deltaY: -100,
      ctrlKey: true,
    })
    button.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(zooms(onZoom)).toEqual([10])
  })

  it('+ and = zoom in, - zooms out, 0 resets', () => {
    const onZoom = vi.fn()
    setup(onZoom)
    onZoom.mockClear()
    press('+')
    press('=')
    press('-')
    press('0')
    press('+', { shiftKey: true })
    expect(zooms(onZoom)).toEqual([10, 13, 10, 8, 10])
  })

  it('ignores keys while typing, in a modal, or with Ctrl, Cmd or Alt held', () => {
    const onZoom = vi.fn()
    setup(onZoom)
    onZoom.mockClear()
    const input = document.body.appendChild(document.createElement('input'))
    press('+', {}, input)
    input.remove()
    press('+', { ctrlKey: true })
    press('+', { metaKey: true })
    press('+', { altKey: true })
    const modal = document.body.appendChild(document.createElement('div'))
    modal.setAttribute('aria-modal', 'true')
    press('+')
    modal.remove()
    expect(zooms(onZoom)).toEqual([])
  })

  it('does nothing at the zoom limits', () => {
    const onZoom = vi.fn()
    setup(onZoom)
    for (let i = 0; i < 80; i++) press('+')
    onZoom.mockClear()
    press('+')
    expect(zooms(onZoom)).toEqual([])
    for (let i = 0; i < 80; i++) press('-')
    onZoom.mockClear()
    press('-')
    expect(zooms(onZoom)).toEqual([])
  })

  it('a click on a button does not draw', () => {
    const { service } = setup()
    const beginStroke = vi.spyOn(service, 'beginStroke')
    const button = screen.getByRole('button', { name: 'Zoom in' })
    fireEvent.pointerDown(button, { button: 0, pointerId: 1, clientX: 28, clientY: 20 })
    fireEvent.pointerUp(button, { button: 0, pointerId: 1, clientX: 28, clientY: 20 })
    fireEvent.click(button)
    expect(beginStroke).not.toHaveBeenCalled()
    expect(service.getSnapshot().canUndo).toBe(false)
  })
})
