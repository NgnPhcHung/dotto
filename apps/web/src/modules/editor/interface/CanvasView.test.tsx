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

/** Fakes rAF and performance.now so camera tweens and glides advance only on demand. */
const useFrames = () =>
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] })

const paintAt = (x: number, y: number) => ({
  op: 'pixels' as const,
  color: '#ff0000ff',
  points: [{ x, y }],
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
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
    act(() => service.undo())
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
    act(() => {
      canvas.dispatchEvent(event)
    })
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

  describe('Alt + wheel brush size', () => {
    const size = (service: ReturnType<typeof setup>['service']) => service.getSnapshot().brushSize

    it('wheel up grows and wheel down shrinks by one per notch, clamped to 1..32', () => {
      const { service, canvas } = setup()
      wheel(canvas, { deltaY: -100, altKey: true }, 0)
      wheel(canvas, { deltaY: -100, altKey: true }, 20)
      expect(size(service)).toBe(3)
      wheel(canvas, { deltaY: 100, altKey: true }, 40)
      expect(size(service)).toBe(2)
      for (let i = 0; i < 5; i++) wheel(canvas, { deltaY: 100, altKey: true }, 60 + i * 20)
      expect(size(service)).toBe(1)
      act(() => service.setBrushSize(31))
      for (let i = 0; i < 5; i++) wheel(canvas, { deltaY: -100, altKey: true }, 200 + i * 20)
      expect(size(service)).toBe(32)
    })

    it('a Firefox line-mode notch is one step', () => {
      const { service, canvas } = setup()
      wheel(canvas, { deltaY: -3, deltaMode: 1, altKey: true })
      expect(size(service)).toBe(2)
    })

    it('works for the eraser too', () => {
      const { service, canvas } = setup()
      act(() => service.setActiveTool('eraser'))
      wheel(canvas, { deltaY: -100, altKey: true })
      expect(size(service)).toBe(2)
    })

    it('small trackpad deltas give a leading step, then add up to one step per 30 px', () => {
      const { service, canvas } = setup()
      wheel(canvas, { deltaY: -5, altKey: true }, 0)
      expect(size(service)).toBe(2)
      for (let i = 1; i < 5; i++) wheel(canvas, { deltaY: -5, altKey: true }, i * 10)
      expect(size(service)).toBe(2)
      wheel(canvas, { deltaY: -5, altKey: true }, 50)
      expect(size(service)).toBe(3)
      for (let i = 0; i < 5; i++) wheel(canvas, { deltaY: -5, altKey: true }, 60 + i * 10)
      expect(size(service)).toBe(3)
      wheel(canvas, { deltaY: -5, altKey: true }, 110)
      expect(size(service)).toBe(4)
    })

    it('a leftover is dropped after a gap or a direction change', () => {
      const { service, canvas } = setup()
      act(() => service.setBrushSize(5))
      wheel(canvas, { deltaY: -20, altKey: true }, 0)
      expect(size(service)).toBe(6)
      // Each burst starts below the leading step, so only a kept leftover could reach 30 px.
      wheel(canvas, { deltaY: -1, altKey: true }, 200)
      wheel(canvas, { deltaY: -9, altKey: true }, 210)
      expect(size(service)).toBe(6)
      wheel(canvas, { deltaY: 1, altKey: true }, 220)
      wheel(canvas, { deltaY: 29, altKey: true }, 230)
      expect(size(service)).toBe(5)
    })

    it('a slow mouse notch of a few pixels steps at once', () => {
      const { service, canvas } = setup()
      wheel(canvas, { deltaY: -4, altKey: true }, 0)
      expect(size(service)).toBe(2)
    })

    it('two small notches 200 ms apart step twice', () => {
      const { service, canvas } = setup()
      wheel(canvas, { deltaY: -4, altKey: true }, 0)
      wheel(canvas, { deltaY: -4, altKey: true }, 200)
      expect(size(service)).toBe(3)
    })

    it('ten small deltas 10 ms apart give the leading step and one at 30 px', () => {
      const { service, canvas } = setup()
      for (let i = 0; i < 9; i++) wheel(canvas, { deltaY: -3, altKey: true }, i * 10)
      expect(size(service)).toBe(2)
      wheel(canvas, { deltaY: -3, altKey: true }, 90)
      expect(size(service)).toBe(3)
    })

    it('a lone 1 px delta does not step', () => {
      const { service, canvas } = setup()
      wheel(canvas, { deltaY: -1, altKey: true }, 0)
      expect(size(service)).toBe(1)
    })

    it('a line-mode delta of one line is one notch', () => {
      const { service, canvas } = setup()
      wheel(canvas, { deltaY: -1, deltaMode: 1, altKey: true }, 0)
      expect(size(service)).toBe(2)
    })

    it('default-prevents the next Alt keyup once after a size change', () => {
      const { canvas } = setup()
      const keyUp = (key: string) => {
        const event = new KeyboardEvent('keyup', { key, bubbles: true, cancelable: true })
        window.dispatchEvent(event)
        return event.defaultPrevented
      }
      expect(keyUp('Alt')).toBe(false)
      wheel(canvas, { deltaY: -100, altKey: true }, 0)
      wheel(canvas, { deltaY: -100, altKey: true }, 20)
      expect(keyUp('Shift')).toBe(false)
      expect(keyUp('Alt')).toBe(true)
      expect(keyUp('Alt')).toBe(false)
    })

    it('drops the Alt keyup guard when the window loses focus', () => {
      const { canvas } = setup()
      wheel(canvas, { deltaY: -100, altKey: true }, 0)
      window.dispatchEvent(new Event('blur'))
      const event = new KeyboardEvent('keyup', { key: 'Alt', bubbles: true, cancelable: true })
      window.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(false)
    })

    it('a consumed Alt + wheel with no step still prevents the next Alt keyup', () => {
      const { service, canvas } = setup()
      wheel(canvas, { deltaY: -1, altKey: true }, 0)
      expect(size(service)).toBe(1)
      const event = new KeyboardEvent('keyup', { key: 'Alt', bubbles: true, cancelable: true })
      window.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
    })

    it('a direction change with a delta of 2 px or more steps at once', () => {
      const { service, canvas } = setup()
      wheel(canvas, { deltaY: -5, altKey: true }, 0)
      expect(size(service)).toBe(2)
      wheel(canvas, { deltaY: 5, altKey: true }, 10)
      expect(size(service)).toBe(1)
    })

    it('uses the larger axis', () => {
      const { service, canvas } = setup()
      wheel(canvas, { deltaX: -10, deltaY: 0.5, altKey: true }, 0)
      expect(size(service)).toBe(2)
      wheel(canvas, { deltaX: 3, deltaY: -10, altKey: true }, 200)
      expect(size(service)).toBe(3)
    })

    it('removes the Alt keyup listener on unmount', () => {
      const add = vi.spyOn(window, 'addEventListener')
      const remove = vi.spyOn(window, 'removeEventListener')
      const { canvas } = setup()
      add.mockClear()
      wheel(canvas, { deltaY: -100, altKey: true }, 0)
      const listener = add.mock.calls.find(([type]) => type === 'keyup')?.[1]
      expect(listener).toBeTypeOf('function')
      cleanup()
      expect(remove).toHaveBeenCalledWith('keyup', listener)
    })

    it('uses deltaX when deltaY is 0', () => {
      const { service, canvas } = setup()
      wheel(canvas, { deltaX: -100, deltaY: 0, altKey: true }, 0)
      expect(size(service)).toBe(2)
      wheel(canvas, { deltaX: 100, deltaY: 0, altKey: true }, 20)
      expect(size(service)).toBe(1)
    })

    it('is default-prevented and neither pans nor zooms, even with Ctrl', () => {
      const onZoom = vi.fn()
      const { service, canvas } = setup(onZoom)
      const beginStroke = vi.spyOn(service, 'beginStroke')
      onZoom.mockClear()
      const event = new WheelEvent('wheel', {
        bubbles: true,
        cancelable: true,
        deltaX: 20,
        deltaY: -100,
        altKey: true,
      })
      act(() => {
        canvas.dispatchEvent(event)
      })
      wheel(canvas, { deltaY: -100, altKey: true, ctrlKey: true }, 200)
      expect(event.defaultPrevented).toBe(true)
      expect(zooms(onZoom)).toEqual([])
      fireEvent.pointerDown(canvas, { button: 0, pointerId: 1, clientX: 10, clientY: 10 })
      expect(beginStroke).toHaveBeenCalledWith({ x: 1, y: 1 })
      expect(size(service)).toBe(3)
    })

    it('updates the brush outline at once', () => {
      const { canvas } = setup()
      fireEvent.pointerMove(canvas, {
        pointerId: 1,
        pointerType: 'mouse',
        clientX: 100,
        clientY: 20,
      })
      wheel(canvas, { deltaY: -100, altKey: true })
      const el = canvas.parentElement?.querySelector<HTMLElement>('.canvas-brush')
      expect([el?.style.width, el?.style.height]).toEqual(['16px', '16px'])
    })

    it.each(['line', 'rect', 'fill', 'picker'] as const)(
      'falls through to pan and zoom for %s',
      (tool) => {
        const onZoom = vi.fn()
        const { service, canvas } = setup(onZoom)
        const beginStroke = vi.spyOn(service, 'beginStroke')
        act(() => service.setActiveTool(tool))
        onZoom.mockClear()
        wheel(canvas, { deltaX: 120, altKey: true })
        expect(zooms(onZoom)).toEqual([8])
        act(() => service.setActiveTool('pencil'))
        fireEvent.pointerDown(canvas, { button: 0, pointerId: 1, clientX: 10, clientY: 10 })
        expect(beginStroke).toHaveBeenCalledWith({ x: 16, y: 1 })
        act(() => service.setActiveTool(tool))
        wheel(canvas, { deltaY: -100, altKey: true, ctrlKey: true }, 200)
        expect(zooms(onZoom)).toEqual([8, 10])
        expect(size(service)).toBe(1)
      },
    )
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

    it('a jittering held spread keeps the zoom level steady', () => {
      const onZoom = vi.fn()
      const { canvas } = setup(onZoom)
      startPinch(canvas)
      fireEvent.pointerMove(canvas, touch(2, 184, 128))
      fireEvent.pointerMove(canvas, touch(2, 184, 129))
      fireEvent.pointerMove(canvas, touch(2, 184, 128))
      expect(zooms(onZoom).slice(-3)).toEqual([12, 12, 12])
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
      // The fingers move one at a time here, so the free zoom passes 8.64 between the two moves.
      expect(zooms(onZoom).at(-1)).toBe(8)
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
      useFrames()
      const { canvas } = setup(undefined, { markers: [marker] })
      wheel(canvas, { deltaY: -100, ctrlKey: true })
      vi.advanceTimersByTime(200)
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
      useFrames()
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
      vi.advanceTimersByTime(200)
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

describe('CanvasView zoom and pan motion', () => {
  const zooms = (onZoom: ReturnType<typeof vi.fn>) => onZoom.mock.calls.map(([zoom]) => zoom)
  const wheel = (canvas: HTMLCanvasElement, init: WheelEventInit) =>
    canvas.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init }))
  /** The last doc border, drawn half a pixel outside the doc: snapped pan and 32 x zoom. */
  const drawn = (canvas: HTMLCanvasElement) => {
    const call = canvas
      .getContext('2d')
      ?.__getDrawCalls()
      .filter((c) => c.type === 'strokeRect')
      .at(-1)
    return { x: call?.props.x + 0.5, y: call?.props.y + 0.5, width: call?.props.width - 1 }
  }
  const mid = (x: number) => ({
    pointerId: 1,
    pointerType: 'mouse',
    button: 1,
    clientX: x,
    clientY: 20,
  })
  const flingRight = (canvas: HTMLCanvasElement) => {
    fireEvent.pointerDown(canvas, mid(100))
    vi.advanceTimersByTime(16)
    fireEvent.pointerMove(canvas, mid(140))
    vi.advanceTimersByTime(16)
    fireEvent.pointerMove(canvas, mid(180))
    fireEvent.pointerUp(canvas, mid(180))
  }

  afterEach(() => {
    Reflect.deleteProperty(window, 'matchMedia')
  })

  it('a wheel zoom eases toward the target, keeps the anchor and ends on the exact camera', () => {
    useFrames()
    const onZoom = vi.fn()
    const { canvas } = setup(onZoom)
    onZoom.mockClear()
    wheel(canvas, { deltaY: -100, ctrlKey: true, clientX: 100, clientY: 20 })
    expect(zooms(onZoom)).toEqual([10])
    expect(drawn(canvas)).toEqual({ x: 0, y: 0, width: 256 })
    vi.advanceTimersByTime(64)
    const between = drawn(canvas)
    const zoom = (between.width ?? 0) / 32
    expect(zoom).toBeGreaterThan(8)
    expect(zoom).toBeLessThan(10)
    expect((100 - (between.x ?? 0)) / zoom).toBeCloseTo(12.5, 0)
    vi.advanceTimersByTime(200)
    expect(drawn(canvas)).toEqual({ x: -25, y: -5, width: 320 })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('a new step mid-animation retargets from the target level without a jump', () => {
    useFrames()
    const onZoom = vi.fn()
    const { canvas } = setup(onZoom)
    onZoom.mockClear()
    fireEvent.keyDown(window, { key: '+' })
    vi.advanceTimersByTime(48)
    const before = drawn(canvas).width ?? 0
    fireEvent.keyDown(window, { key: '+' })
    vi.advanceTimersByTime(16)
    const after = drawn(canvas).width ?? 0
    expect(after).toBeGreaterThan(before)
    expect(after - before).toBeLessThan(40)
    vi.advanceTimersByTime(300)
    expect(zooms(onZoom)).toEqual([10, 13])
    expect(drawn(canvas)).toEqual({ x: -80, y: -80, width: 416 })
  })

  it('zoom buttons and reset animate too and land on the fitted view', () => {
    useFrames()
    const { canvas } = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    vi.advanceTimersByTime(300)
    expect(drawn(canvas).width).toBe(320)
    fireEvent.click(screen.getByRole('button', { name: 'Reset zoom' }))
    vi.advanceTimersByTime(48)
    expect(drawn(canvas).width).not.toBe(256)
    vi.advanceTimersByTime(300)
    expect(drawn(canvas)).toEqual({ x: 0, y: 0, width: 256 })
  })

  it('reduced motion jumps at once, and the setting is read live', () => {
    useFrames()
    const query = { matches: true }
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn(() => query),
    })
    const { canvas } = setup()
    expect(window.matchMedia).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)')
    wheel(canvas, { deltaY: -100, ctrlKey: true, clientX: 100, clientY: 20 })
    expect(drawn(canvas)).toEqual({ x: -25, y: -5, width: 320 })
    expect(vi.getTimerCount()).toBe(0)
    flingRight(canvas)
    expect(drawn(canvas).x).toBe(55)
    expect(vi.getTimerCount()).toBe(0)
    query.matches = false
    fireEvent.keyDown(window, { key: '+' })
    expect(drawn(canvas).width).toBe(320)
    vi.advanceTimersByTime(300)
    expect(drawn(canvas).width).toBe(416)
  })

  it('a middle-button pan glides after release, slows down and stops', () => {
    useFrames()
    const { canvas } = setup()
    flingRight(canvas)
    expect(drawn(canvas).x).toBe(80)
    vi.advanceTimersByTime(16)
    const first = drawn(canvas).x ?? 0
    expect(first).toBeGreaterThan(80)
    vi.advanceTimersByTime(16)
    const second = drawn(canvas).x ?? 0
    expect(second - first).toBeLessThan(first - 80)
    vi.advanceTimersByTime(1000)
    const end = drawn(canvas).x ?? 0
    expect(end).toBeGreaterThan(second)
    expect(end).toBeLessThan(80 + 2.5 * 160)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('a pan released after a rest does not glide', () => {
    useFrames()
    const { canvas } = setup()
    fireEvent.pointerDown(canvas, mid(100))
    vi.advanceTimersByTime(16)
    fireEvent.pointerMove(canvas, mid(180))
    vi.advanceTimersByTime(100)
    fireEvent.pointerUp(canvas, mid(180))
    expect(vi.getTimerCount()).toBe(0)
    expect(drawn(canvas).x).toBe(80)
  })

  it('a new pointer down stops the glide at once and draws on the pixel under it', () => {
    useFrames()
    const { service, canvas } = setup()
    const beginStroke = vi.spyOn(service, 'beginStroke')
    flingRight(canvas)
    vi.advanceTimersByTime(32)
    const x = drawn(canvas).x ?? 0
    fireEvent.pointerDown(canvas, { button: 0, pointerId: 2, clientX: 200, clientY: 20 })
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(500)
    expect(drawn(canvas).x).toBe(x)
    expect(beginStroke).toHaveBeenCalledWith({ x: Math.floor((200 - x) / 8), y: 2 })
  })

  it('a wheel, a zoom key or a reset also stops the glide', () => {
    useFrames()
    const { canvas } = setup()
    flingRight(canvas)
    vi.advanceTimersByTime(16)
    wheel(canvas, { deltaY: 0, deltaX: 1 })
    expect(vi.getTimerCount()).toBe(0)
    flingRight(canvas)
    vi.advanceTimersByTime(16)
    fireEvent.keyDown(window, { key: '0' })
    vi.advanceTimersByTime(300)
    expect(drawn(canvas)).toEqual({ x: 0, y: 0, width: 256 })
  })

  it('a stroke started during a zoom animation finishes it first and draws on the final view', () => {
    useFrames()
    const { service, canvas } = setup()
    const beginStroke = vi.spyOn(service, 'beginStroke')
    wheel(canvas, { deltaY: -100, ctrlKey: true, clientX: 0, clientY: 0 })
    vi.advanceTimersByTime(64)
    expect(drawn(canvas).width).toBeLessThan(320)
    fireEvent.pointerDown(canvas, { button: 0, pointerId: 1, clientX: 250, clientY: 20 })
    expect(drawn(canvas)).toEqual({ x: 0, y: 0, width: 320 })
    expect(vi.getTimerCount()).toBe(0)
    expect(beginStroke).toHaveBeenCalledWith({ x: 25, y: 2 })
    vi.advanceTimersByTime(300)
    expect(drawn(canvas)).toEqual({ x: 0, y: 0, width: 320 })
  })

  it('a press tool started during a zoom animation uses the final view too', () => {
    useFrames()
    const { service, canvas } = setup()
    const pickColor = vi.spyOn(service, 'pickColor')
    act(() => service.setActiveTool('picker'))
    wheel(canvas, { deltaY: -100, ctrlKey: true, clientX: 0, clientY: 0 })
    vi.advanceTimersByTime(64)
    const at = { button: 0, pointerId: 1, clientX: 250, clientY: 20 }
    fireEvent.pointerDown(canvas, at)
    fireEvent.pointerUp(canvas, at)
    expect(pickColor).toHaveBeenCalledWith({ x: 25, y: 2 })
  })

  it('a middle-button press during a zoom animation does not finish it', () => {
    useFrames()
    const { canvas } = setup()
    wheel(canvas, { deltaY: -100, ctrlKey: true, clientX: 0, clientY: 0 })
    vi.advanceTimersByTime(64)
    fireEvent.pointerDown(canvas, mid(100))
    expect(drawn(canvas).width).toBeLessThan(320)
    expect(vi.getTimerCount()).toBe(1)
  })

  it('a zoom key or button at the zoom limit still stops the glide', () => {
    useFrames()
    const { canvas } = setup()
    for (let i = 0; i < 40; i++) fireEvent.keyDown(window, { key: '+' })
    vi.advanceTimersByTime(300)
    expect(drawn(canvas).width).toBe(32 * 64)
    flingRight(canvas)
    vi.advanceTimersByTime(16)
    expect(vi.getTimerCount()).toBe(1)
    fireEvent.keyDown(window, { key: '+' })
    expect(vi.getTimerCount()).toBe(0)
    flingRight(canvas)
    vi.advanceTimersByTime(16)
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(vi.getTimerCount()).toBe(0)
  })

  describe('two-finger pan', () => {
    const finger = (id: number, x: number) => ({
      pointerId: id,
      pointerType: 'touch',
      button: 0,
      clientX: x,
      clientY: 128,
    })
    /** Moves both fingers 80 px right in two 16 ms frames; the spread ends where it began. */
    const dragRight = (canvas: HTMLCanvasElement) => {
      fireEvent.pointerDown(canvas, finger(1, 28))
      fireEvent.pointerDown(canvas, finger(2, 228))
      for (const x of [40, 80]) {
        vi.advanceTimersByTime(16)
        fireEvent.pointerMove(canvas, finger(1, 28 + x))
        fireEvent.pointerMove(canvas, finger(2, 228 + x))
      }
    }
    const swipeRight = (canvas: HTMLCanvasElement) => {
      dragRight(canvas)
      fireEvent.pointerUp(canvas, finger(1, 108))
      fireEvent.pointerUp(canvas, finger(2, 308))
    }

    it('glides after release like a mouse pan, slows down and stops', () => {
      useFrames()
      const { canvas } = setup()
      swipeRight(canvas)
      const released = drawn(canvas)
      expect(released.width).toBe(256)
      vi.advanceTimersByTime(16)
      const first = drawn(canvas).x ?? 0
      expect(first).toBeGreaterThan(released.x ?? 0)
      vi.advanceTimersByTime(1000)
      expect(drawn(canvas).x).toBeGreaterThan(first)
      expect(drawn(canvas).width).toBe(256)
      expect(vi.getTimerCount()).toBe(0)
    })

    it('glides only when the last finger lifts, not while the other finger rests', () => {
      useFrames()
      const { canvas } = setup()
      dragRight(canvas)
      fireEvent.pointerUp(canvas, finger(1, 108))
      expect(vi.getTimerCount()).toBe(0)
      const lifted = drawn(canvas).x ?? 0
      fireEvent.pointerUp(canvas, finger(2, 308))
      expect(vi.getTimerCount()).toBe(1)
      vi.advanceTimersByTime(16)
      expect(drawn(canvas).x).toBeGreaterThan(lifted)
    })

    it('settles at the first lift; a finger that rests before it lifts does not glide', () => {
      useFrames()
      const { canvas } = setup()
      fireEvent.pointerDown(canvas, finger(1, 100))
      fireEvent.pointerDown(canvas, finger(2, 156))
      vi.advanceTimersByTime(16)
      fireEvent.pointerMove(canvas, finger(2, 172.8))
      fireEvent.pointerUp(canvas, finger(2, 172.8))
      vi.advanceTimersByTime(300)
      expect(drawn(canvas).width).toBe(320)
      expect(vi.getTimerCount()).toBe(0)
      fireEvent.pointerUp(canvas, finger(1, 100))
      expect(vi.getTimerCount()).toBe(0)
    })

    it('does not glide with reduced motion', () => {
      useFrames()
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        value: vi.fn(() => ({ matches: true })),
      })
      const { canvas } = setup()
      swipeRight(canvas)
      expect(vi.getTimerCount()).toBe(0)
    })

    it('does not glide when the pinch is cancelled', () => {
      useFrames()
      const { canvas } = setup()
      fireEvent.pointerDown(canvas, finger(1, 28))
      fireEvent.pointerDown(canvas, finger(2, 228))
      vi.advanceTimersByTime(16)
      fireEvent.pointerMove(canvas, finger(1, 68))
      fireEvent.pointerMove(canvas, finger(2, 268))
      fireEvent.pointerCancel(canvas, finger(1, 68))
      expect(vi.getTimerCount()).toBe(0)
    })

    it('a fling with a free zoom settles on the crisp zoom while the pan glides on', () => {
      useFrames()
      const pinchOut = (restMs: number) => {
        const { canvas } = setup()
        fireEvent.pointerDown(canvas, finger(1, 100))
        fireEvent.pointerDown(canvas, finger(2, 156))
        vi.advanceTimersByTime(16)
        fireEvent.pointerMove(canvas, finger(2, 172.8))
        vi.advanceTimersByTime(restMs)
        fireEvent.pointerUp(canvas, finger(2, 172.8))
        fireEvent.pointerUp(canvas, finger(1, 100))
        vi.advanceTimersByTime(1000)
        expect(vi.getTimerCount()).toBe(0)
        const end = drawn(canvas)
        cleanup()
        return end
      }
      const settled = pinchOut(100)
      const flung = pinchOut(0)
      expect(settled.width).toBe(320)
      expect(flung.width).toBe(320)
      expect(flung.x).toBeGreaterThan(settled.x ?? 0)
    })
  })

  it('a touch pinch follows the fingers freely, then settles on the nearest crisp zoom', () => {
    useFrames()
    const onZoom = vi.fn()
    const { canvas } = setup(onZoom)
    const finger = (id: number, x: number) => ({
      pointerId: id,
      pointerType: 'touch',
      button: 0,
      clientX: x,
      clientY: 128,
    })
    fireEvent.pointerDown(canvas, finger(1, 100))
    fireEvent.pointerDown(canvas, finger(2, 156))
    fireEvent.pointerMove(canvas, finger(2, 172.8))
    expect(drawn(canvas).width).toBeCloseTo(32 * 10.4)
    expect(zooms(onZoom).at(-1)).toBe(10)
    fireEvent.pointerUp(canvas, finger(2, 172.8))
    fireEvent.pointerUp(canvas, finger(1, 100))
    vi.advanceTimersByTime(300)
    expect(drawn(canvas).width).toBe(320)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('unmount during an animation cancels the frame', () => {
    useFrames()
    const { canvas } = setup()
    wheel(canvas, { deltaY: -100, ctrlKey: true })
    expect(vi.getTimerCount()).toBe(1)
    cleanup()
    expect(vi.getTimerCount()).toBe(0)
  })
})
