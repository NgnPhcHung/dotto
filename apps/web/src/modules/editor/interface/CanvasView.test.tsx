// @vitest-environment jsdom
import 'vitest-canvas-mock'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createEditorService } from '../application/editor.service.ts'
import { CanvasView } from './CanvasView.tsx'
import { EditorProvider } from './EditorContext.tsx'

// 256 CSS px for a 32 x 32 doc fits at zoom 8 with no pan, so screen px / 8 = doc px.
vi.stubGlobal(
  'ResizeObserver',
  class {
    constructor(
      private readonly callback: (
        entries: Array<{ contentRect: { width: number; height: number } }>,
      ) => void,
    ) {}
    observe(): void {
      this.callback([{ contentRect: { width: 256, height: 256 } }])
    }
    disconnect(): void {}
  },
)

const setup = (onZoomChange: (zoom: number) => void = () => undefined) => {
  let nextId = 0
  const service = createEditorService({
    now: () => new Date('2026-11-28T10:00:00.000Z'),
    newId: () => `layer${++nextId}`,
    setTimer: () => 0,
    clearTimer: () => undefined,
  })
  const view = render(
    <EditorProvider service={service}>
      <CanvasView onZoomChange={onZoomChange} />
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
    const focusedButton = () => {
      const button = document.createElement('button')
      document.body.append(button)
      button.focus()
      return button
    }

    it('keyup after a space pan is prevented', () => {
      const { canvas } = setup()
      const button = focusedButton()
      fireEvent.keyDown(button, { code: 'Space' })
      fireEvent.pointerDown(canvas, { button: 0, pointerId: 1, clientX: 10, clientY: 10 })
      fireEvent.pointerUp(canvas, { button: 0, pointerId: 1, clientX: 10, clientY: 10 })
      expect(fireEvent.keyUp(button, { code: 'Space' })).toBe(false)
      fireEvent.keyDown(button, { code: 'Space' })
      expect(fireEvent.keyUp(button, { code: 'Space' })).toBe(true)
      button.remove()
    })

    it('keyup after a middle-button space pan is prevented', () => {
      const { canvas } = setup()
      const button = focusedButton()
      fireEvent.keyDown(button, { code: 'Space' })
      fireEvent.pointerDown(canvas, { button: 1, pointerId: 1, clientX: 10, clientY: 10 })
      fireEvent.pointerUp(canvas, { button: 1, pointerId: 1, clientX: 10, clientY: 10 })
      expect(fireEvent.keyUp(button, { code: 'Space' })).toBe(false)
      button.remove()
    })

    it('keyup without a pan is not prevented', () => {
      setup()
      const button = focusedButton()
      fireEvent.keyDown(button, { code: 'Space' })
      expect(fireEvent.keyUp(button, { code: 'Space' })).toBe(true)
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
})
