import type { Op } from '@pixel-drawer/contract'
import { type JSX, type PointerEvent, useEffect, useRef } from 'react'
import type { Tool } from '../application/editor.service.ts'
import type { FrameView } from '../domain/composite.ts'
import type { Point, Rect } from '../domain/geometry.ts'
import type { EditorDocument } from '../domain/layer.ts'
import {
  type Camera,
  fitCamera,
  MAX_ZOOM,
  panBy,
  screenToDoc,
  wheelZoomFactor,
  zoomAt,
} from '../infrastructure/camera.ts'
import {
  type CanvasRenderer,
  createCanvasRenderer,
} from '../infrastructure/canvas-renderer.adapter.ts'
import { useEditorService } from './EditorContext.tsx'
import { useEditorState } from './use-editor-state.ts'

// -- Types --

type PressTool = 'line' | 'rect' | 'fill' | 'picker'

type Gesture =
  | { kind: 'idle' }
  | { kind: 'stroke' }
  | { kind: 'pan'; lastX: number; lastY: number }
  | { kind: 'press'; tool: PressTool; from: Point }
  | { kind: 'pinch'; startDist: number; startZoom: number; mid: Point }

type Viewport = {
  resize(width: number, height: number, dpr: number): void
  render(
    doc: EditorDocument,
    dirty: Rect | 'all',
    revision: number,
    view: FrameView,
    reveal?: Uint32Array,
  ): void
  panBy(dx: number, dy: number): void
  zoomWheel(sx: number, sy: number, deltaY: number, time: number): void
  zoom(): number
  pinchTo(sx: number, sy: number, target: number): void
  toDoc(sx: number, sy: number): Point
}

type CanvasViewProps = { onZoomChange(zoom: number): void }

// -- Viewport --

const LEFT_BUTTON = 0
const MIDDLE_BUTTON = 1
const ZOOM_WHEEL_STEP = 20
const WHEEL_GAP_MS = 150
const LINE_PX = 16
const IDLE: Gesture = { kind: 'idle' }

const createViewport = (
  renderer: CanvasRenderer,
  onZoomChange: (zoom: number) => void,
): Viewport => {
  let camera: Camera = { zoom: 1, panX: 0, panY: 0 }
  let view = { width: 0, height: 0 }
  let doc: EditorDocument | undefined
  let fittedSize = ''
  let lastRevision: number | undefined
  let wheelSum = 0
  let lastWheelAt = 0

  const setCamera = (next: Camera): void => {
    camera = next
    renderer.setCamera(next)
    onZoomChange(next.zoom)
  }

  // Fit once per document size, and only when the view has a real size.
  const fitIfNeeded = (): void => {
    if (!doc || view.width === 0 || view.height === 0) return
    const size = `${doc.width}x${doc.height}`
    if (size === fittedSize) return
    fittedSize = size
    setCamera(fitCamera(doc.width, doc.height, view.width, view.height))
  }

  return {
    resize(width, height, dpr) {
      view = { width, height }
      renderer.resize(width, height, dpr)
      fitIfNeeded()
    },
    render(next, dirty, revision, frameView, reveal) {
      // The renderer only redraws the rect it is given, so a skipped revision needs a full redraw.
      const isNextRevision = lastRevision !== undefined && revision === lastRevision + 1
      lastRevision = revision
      doc = next
      if (isNextRevision && reveal) renderer.reveal(next, reveal, frameView)
      else renderer.render(next, isNextRevision ? dirty : 'all', frameView)
      fitIfNeeded()
    },
    panBy(dx, dy) {
      setCamera(panBy(camera, dx, dy))
    },
    zoomWheel(sx, sy, deltaY, time) {
      if (deltaY === 0) return
      // A pinch sends many small deltas; a stale or opposite-direction leftover must not count.
      if (time - lastWheelAt > WHEEL_GAP_MS || Math.sign(deltaY) !== Math.sign(wheelSum)) {
        wheelSum = 0
      }
      lastWheelAt = time
      wheelSum += deltaY
      if (Math.abs(wheelSum) < ZOOM_WHEEL_STEP) return
      const sum = wheelSum
      wheelSum = 0
      setCamera(zoomAt(camera, sx, sy, wheelZoomFactor(camera.zoom, sum)))
    },
    zoom: () => camera.zoom,
    pinchTo(sx, sy, target) {
      const zoomIn = wheelZoomFactor(camera.zoom, -1)
      const zoomOut = wheelZoomFactor(camera.zoom, 1)
      // One step per call; the gap between the two levels stops flicker.
      if (target >= camera.zoom * zoomIn && camera.zoom < MAX_ZOOM) {
        setCamera(zoomAt(camera, sx, sy, zoomIn))
      } else if (target <= camera.zoom * zoomOut && zoomOut < 1) {
        setCamera(zoomAt(camera, sx, sy, zoomOut))
      }
    },
    toDoc: (sx, sy) => screenToDoc(camera, sx, sy),
  }
}

const toScreen = (event: { clientX: number; clientY: number }, el: Element): Point => {
  const box = el.getBoundingClientRect()
  return { x: event.clientX - box.left, y: event.clientY - box.top }
}

const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y)

const midpoint = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })

const isPressTool = (tool: Tool): tool is PressTool =>
  tool === 'line' || tool === 'rect' || tool === 'fill' || tool === 'picker'

// -- Component --

export function CanvasView({ onZoomChange }: CanvasViewProps): JSX.Element {
  const service = useEditorService()
  const {
    document: doc,
    dirty,
    revision,
    reveal,
    activeTool,
    activeLayerId,
    activeColor,
    activeFrame,
    onionSkin,
  } = useEditorState()
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const viewportRef = useRef<Viewport | null>(null)
  const gestureRef = useRef<Gesture>(IDLE)
  const isSpaceHeldRef = useRef(false)
  const spacePannedRef = useRef(false)
  const activePointerRef = useRef<number | null>(null)
  // Screen points of at most two touch pointers; mouse and pen never enter.
  const touchesRef = useRef(new Map<number, Point>())

  useEffect(() => {
    const canvas = canvasRef.current
    const container = containerRef.current
    if (!canvas || !container) return
    const renderer = createCanvasRenderer(canvas)
    const viewport = createViewport(renderer, onZoomChange)
    viewportRef.current = viewport
    const {
      document: current,
      dirty: currentDirty,
      revision: currentRevision,
      activeFrame: currentFrame,
      onionSkin: currentOnion,
    } = service.getSnapshot()
    viewport.render(current, currentDirty, currentRevision, {
      frame: currentFrame,
      onion: currentOnion,
    })

    const observer = new ResizeObserver(([entry]) => {
      if (entry) {
        viewport.resize(entry.contentRect.width, entry.contentRect.height, window.devicePixelRatio)
      }
    })
    observer.observe(container)

    const handleWheel = (event: WheelEvent): void => {
      event.preventDefault()
      const scale =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? LINE_PX
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? canvas.clientHeight
            : 1
      const deltaX = event.deltaX * scale
      const deltaY = event.deltaY * scale
      // Chrome and Firefox send a trackpad pinch as ctrl + wheel.
      if (event.ctrlKey || event.metaKey) {
        const screen = toScreen(event, canvas)
        viewport.zoomWheel(screen.x, screen.y, deltaY, event.timeStamp)
      } else {
        viewport.panBy(-deltaX, -deltaY)
      }
    }
    canvas.addEventListener('wheel', handleWheel, { passive: false })

    return () => {
      observer.disconnect()
      canvas.removeEventListener('wheel', handleWheel)
      viewportRef.current = null
      renderer.dispose()
    }
  }, [service, onZoomChange])

  useEffect(() => {
    viewportRef.current?.render(
      doc,
      dirty,
      revision,
      { frame: activeFrame, onion: onionSkin },
      reveal,
    )
  }, [doc, dirty, revision, reveal, activeFrame, onionSkin])

  useEffect(() => {
    const handleKey = (event: KeyboardEvent): void => {
      if (event.code !== 'Space') return
      isSpaceHeldRef.current = event.type === 'keydown'
      // Stops the keyup that would click a focused button after a Space + drag pan.
      if (event.type === 'keyup' && spacePannedRef.current) {
        event.preventDefault()
        spacePannedRef.current = false
      }
    }
    // A key released while the window is in the background never sends keyup.
    const handleBlur = (): void => {
      isSpaceHeldRef.current = false
      spacePannedRef.current = false
    }
    window.addEventListener('keydown', handleKey)
    window.addEventListener('keyup', handleKey)
    window.addEventListener('blur', handleBlur)
    return () => {
      window.removeEventListener('keydown', handleKey)
      window.removeEventListener('keyup', handleKey)
      window.removeEventListener('blur', handleBlur)
    }
  }, [])

  const toDocPoint = (event: PointerEvent<HTMLCanvasElement>): Point | undefined => {
    const screen = toScreen(event, event.currentTarget)
    return viewportRef.current?.toDoc(screen.x, screen.y)
  }

  const runPressTool = (tool: PressTool, from: Point, to: Point): void => {
    if (tool === 'picker') {
      service.pickColor(from)
      return
    }
    const base = { layer: activeLayerId, color: activeColor }
    const opByTool: Record<Exclude<PressTool, 'picker'>, Op> = {
      line: { ...base, op: 'line', from, to },
      rect: { ...base, op: 'rect', from, to, filled: false },
      fill: { ...base, op: 'fill', at: from },
    }
    service.applyOps([opByTool[tool]], 'user')
  }

  // -- Touch pinch --

  const startPinch = (event: PointerEvent<HTMLCanvasElement>): void => {
    const [a, b] = [...touchesRef.current.values()]
    const viewport = viewportRef.current
    if (!a || !b || !viewport) return
    // The first finger was the start of a pinch, not a stroke, so its pixels must not stay.
    if (gestureRef.current.kind === 'stroke') service.cancelStroke()
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    activePointerRef.current = null
    gestureRef.current = {
      kind: 'pinch',
      startDist: distance(a, b),
      startZoom: viewport.zoom(),
      mid: midpoint(a, b),
    }
  }

  const movePinch = (gesture: Extract<Gesture, { kind: 'pinch' }>): void => {
    const [a, b] = [...touchesRef.current.values()]
    const viewport = viewportRef.current
    if (!a || !b || !viewport) return
    const mid = midpoint(a, b)
    const dist = distance(a, b)
    viewport.panBy(mid.x - gesture.mid.x, mid.y - gesture.mid.y)
    gestureRef.current = { ...gesture, mid }
    if (dist > 0 && gesture.startDist > 0) {
      viewport.pinchTo(mid.x, mid.y, (gesture.startZoom * dist) / gesture.startDist)
    }
  }

  // True when the touch ended a pinch, so the single-pointer path must skip the event.
  const releaseTouch = (event: PointerEvent<HTMLCanvasElement>): boolean => {
    if (!touchesRef.current.delete(event.pointerId)) return false
    if (gestureRef.current.kind !== 'pinch') return false
    gestureRef.current = IDLE
    return true
  }

  // -- Pointer handlers --

  const handlePointerDown = (event: PointerEvent<HTMLCanvasElement>): void => {
    const touches = touchesRef.current
    // Fingers are ignored while a pen or mouse stroke is active.
    const isTouchOwned = activePointerRef.current === null || touches.has(activePointerRef.current)
    if (event.pointerType === 'touch' && touches.size < 2 && isTouchOwned) {
      touches.set(event.pointerId, toScreen(event, event.currentTarget))
      if (touches.size === 2) {
        startPinch(event)
        return
      }
    }
    if (gestureRef.current.kind !== 'idle') return
    const isPan =
      event.button === MIDDLE_BUTTON || (event.button === LEFT_BUTTON && isSpaceHeldRef.current)
    const point = toDocPoint(event)
    if ((!isPan && event.button !== LEFT_BUTTON) || !point) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    activePointerRef.current = event.pointerId
    if (isPan) {
      if (isSpaceHeldRef.current) spacePannedRef.current = true
      gestureRef.current = { kind: 'pan', lastX: event.clientX, lastY: event.clientY }
      return
    }
    if (isPressTool(activeTool)) {
      gestureRef.current = { kind: 'press', tool: activeTool, from: point }
      return
    }
    gestureRef.current = { kind: 'stroke' }
    service.beginStroke(point)
  }

  const handlePointerMove = (event: PointerEvent<HTMLCanvasElement>): void => {
    if (touchesRef.current.has(event.pointerId)) {
      touchesRef.current.set(event.pointerId, toScreen(event, event.currentTarget))
      const gesture = gestureRef.current
      if (gesture.kind === 'pinch') {
        movePinch(gesture)
        return
      }
    }
    if (event.pointerId !== activePointerRef.current) return
    const gesture = gestureRef.current
    if (gesture.kind === 'pan') {
      viewportRef.current?.panBy(event.clientX - gesture.lastX, event.clientY - gesture.lastY)
      gestureRef.current = { ...gesture, lastX: event.clientX, lastY: event.clientY }
      return
    }
    const point = toDocPoint(event)
    if (gesture.kind === 'stroke' && point) service.strokeTo(point)
  }

  const handlePointerUp = (event: PointerEvent<HTMLCanvasElement>): void => {
    if (releaseTouch(event)) return
    if (event.pointerId !== activePointerRef.current) return
    const gesture = gestureRef.current
    const point = toDocPoint(event)
    gestureRef.current = IDLE
    activePointerRef.current = null
    if (gesture.kind === 'stroke') service.endStroke()
    if (gesture.kind === 'press' && point) runPressTool(gesture.tool, gesture.from, point)
  }

  const cancelGesture = (event: PointerEvent<HTMLCanvasElement>): void => {
    if (releaseTouch(event)) return
    if (event.pointerId !== activePointerRef.current) return
    if (gestureRef.current.kind === 'stroke') service.endStroke()
    gestureRef.current = IDLE
    activePointerRef.current = null
  }

  return (
    <div ref={containerRef} className="canvas-view">
      <canvas
        ref={canvasRef}
        className="canvas-view__canvas"
        aria-label="Drawing canvas"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={cancelGesture}
        onLostPointerCapture={cancelGesture}
      />
    </div>
  )
}
