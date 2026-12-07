import type { Op } from '@pixel-drawer/contract'
import { type JSX, type PointerEvent, useEffect, useRef } from 'react'
import type { Tool } from '../application/editor.service.ts'
import type { FrameView } from '../domain/composite.ts'
import type { Point, Rect } from '../domain/geometry.ts'
import type { EditorDocument } from '../domain/layer.ts'
import {
  type Camera,
  fitCamera,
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
  zoomWheel(sx: number, sy: number, deltaY: number): void
  toDoc(sx: number, sy: number): Point
}

type CanvasViewProps = { onZoomChange(zoom: number): void }

// -- Viewport --

const LEFT_BUTTON = 0
const MIDDLE_BUTTON = 1
const WHEEL_NOTCH = 100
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
    zoomWheel(sx, sy, deltaY) {
      // A trackpad flick sends many small deltas; zoom one step per notch worth of them.
      wheelSum += deltaY
      if (Math.abs(wheelSum) < WHEEL_NOTCH) return
      const sum = wheelSum
      wheelSum = 0
      setCamera(zoomAt(camera, sx, sy, wheelZoomFactor(camera.zoom, sum)))
    },
    toDoc: (sx, sy) => screenToDoc(camera, sx, sy),
  }
}

const toScreen = (event: { clientX: number; clientY: number }, el: Element): Point => {
  const box = el.getBoundingClientRect()
  return { x: event.clientX - box.left, y: event.clientY - box.top }
}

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
  const activePointerRef = useRef<number | null>(null)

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
      const screen = toScreen(event, canvas)
      viewport.zoomWheel(screen.x, screen.y, event.deltaY)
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
      if (event.code === 'Space') isSpaceHeldRef.current = event.type === 'keydown'
    }
    // A key released while the window is in the background never sends keyup.
    const handleBlur = (): void => {
      isSpaceHeldRef.current = false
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

  const handlePointerDown = (event: PointerEvent<HTMLCanvasElement>): void => {
    if (gestureRef.current.kind !== 'idle') return
    const isPan =
      event.button === MIDDLE_BUTTON || (event.button === LEFT_BUTTON && isSpaceHeldRef.current)
    const point = toDocPoint(event)
    if ((!isPan && event.button !== LEFT_BUTTON) || !point) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    activePointerRef.current = event.pointerId
    if (isPan) {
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
    if (event.pointerId !== activePointerRef.current) return
    const gesture = gestureRef.current
    const point = toDocPoint(event)
    gestureRef.current = IDLE
    activePointerRef.current = null
    if (gesture.kind === 'stroke') service.endStroke()
    if (gesture.kind === 'press' && point) runPressTool(gesture.tool, gesture.from, point)
  }

  const cancelGesture = (event: PointerEvent<HTMLCanvasElement>): void => {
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
