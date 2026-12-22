import type { Op } from '@dotto/contract'
import { type JSX, type PointerEvent, useEffect, useLayoutEffect, useRef } from 'react'
import { isModalOpen, isTypingTarget } from '../../../shared/keyboard.ts'
import { Tooltip } from '../../../shared/tooltip/Tooltip.tsx'
import { brushStart, type Tool } from '../application/editor.service.ts'
import type { FrameView } from '../domain/composite.ts'
import type { Point, Rect } from '../domain/geometry.ts'
import type { EditorDocument } from '../domain/layer.ts'
import {
  type Camera,
  fitCamera,
  MAX_ZOOM,
  panBy,
  screenToDoc,
  snapToDevicePixel,
  wheelZoomFactor,
  zoomAt,
} from '../infrastructure/camera.ts'
import {
  type CanvasRenderer,
  createCanvasRenderer,
} from '../infrastructure/canvas-renderer.adapter.ts'
import { useEditorService } from './EditorContext.tsx'
import { MinusIcon, PlusIcon, ZoomFitIcon } from './icons.tsx'
import { useEditorState } from './use-editor-state.ts'
import './zoom-controls.css'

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
  zoomStep(direction: 1 | -1): void
  resetView(): void
  toDoc(sx: number, sy: number): Point
  camera(): Camera
  size(): { width: number; height: number }
}

export type CanvasMarker = { x: number; y: number; color: string; label: string }

type CanvasViewProps = {
  onZoomChange(zoom: number): void
  onHover?(point: Point | null): void
  markers?: readonly CanvasMarker[]
}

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
  onCamera: () => void,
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
    onCamera()
  }

  const fitCurrent = (): Camera | undefined =>
    doc && view.width > 0 && view.height > 0
      ? fitCamera(doc.width, doc.height, view.width, view.height)
      : undefined

  // Fit once per document size, and only when the view has a real size.
  const fitIfNeeded = (): void => {
    if (!doc || view.width === 0 || view.height === 0) return
    const size = `${doc.width}x${doc.height}`
    if (size === fittedSize) return
    fittedSize = size
    const fit = fitCurrent()
    if (fit) setCamera(fit)
  }

  return {
    resize(width, height, dpr) {
      view = { width, height }
      renderer.resize(width, height, dpr)
      fitIfNeeded()
      onCamera()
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
    zoomStep(direction) {
      const next = zoomAt(
        camera,
        view.width / 2,
        view.height / 2,
        wheelZoomFactor(camera.zoom, -direction),
      )
      if (next.zoom !== camera.zoom) setCamera(next)
    },
    resetView() {
      const fit = fitCurrent()
      if (fit) setCamera(fit)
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
    camera: () => camera,
    size: () => view,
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

export function CanvasView({ onZoomChange, onHover, markers }: CanvasViewProps): JSX.Element {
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
    brushSize,
  } = useEditorState()
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const viewportRef = useRef<Viewport | null>(null)
  const gestureRef = useRef<Gesture>(IDLE)
  const isSpaceHeldRef = useRef(false)
  const activePointerRef = useRef<number | null>(null)
  // Screen points of at most two touch pointers; mouse and pen never enter.
  const touchesRef = useRef(new Map<number, Point>())
  const layerRef = useRef<HTMLDivElement>(null)
  const placeMarkersRef = useRef<() => void>(() => undefined)
  const hoverRef = useRef<Point | null>(null)
  const pointerRef = useRef<Point | null>(null)
  const recheckHoverRef = useRef<() => void>(() => undefined)
  const brushRef = useRef<HTMLDivElement>(null)
  const placeBrushRef = useRef<() => void>(() => undefined)
  const isTouchRef = useRef(false)

  useEffect(() => {
    const canvas = canvasRef.current
    const container = containerRef.current
    if (!canvas || !container) return
    const renderer = createCanvasRenderer(canvas)
    const viewport = createViewport(renderer, onZoomChange, () => {
      placeMarkersRef.current()
      recheckHoverRef.current()
    })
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
        const screen = toScreen(event, container)
        viewport.zoomWheel(screen.x, screen.y, deltaY, event.timeStamp)
      } else {
        viewport.panBy(-deltaX, -deltaY)
      }
    }
    container.addEventListener('wheel', handleWheel, { passive: false })

    return () => {
      observer.disconnect()
      container.removeEventListener('wheel', handleWheel)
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

  // Markers move by direct style writes, so a pan or zoom never re-renders React.
  useLayoutEffect(() => {
    const place = (): void => {
      const viewport = viewportRef.current
      const layer = layerRef.current
      if (!viewport || !layer) return
      const { zoom, panX, panY } = viewport.camera()
      const { width, height } = viewport.size()
      markers?.forEach((marker, index) => {
        const el = layer.children[index]
        if (!(el instanceof HTMLElement)) return
        const x = panX + (marker.x + 0.5) * zoom
        const y = panY + (marker.y + 0.5) * zoom
        el.hidden = x < 0 || y < 0 || x > width || y > height
        el.style.transform = `translate(${x}px, ${y}px)`
        el.style.setProperty('--marker-color', marker.color)
      })
    }
    placeMarkersRef.current = place
    place()
  }, [markers])

  // The brush outline moves by direct style writes too; touch has no hover, so it hides.
  useLayoutEffect(() => {
    const place = (): void => {
      const viewport = viewportRef.current
      const el = brushRef.current
      if (!viewport || !el) return
      const screen = pointerRef.current
      const point = screen && viewport.toDoc(screen.x, screen.y)
      const isBrush = activeTool === 'pencil' || activeTool === 'eraser'
      el.hidden = !point || !isBrush || isTouchRef.current || gestureRef.current.kind === 'pan'
      if (el.hidden || !point) return
      const { zoom, panX, panY } = viewport.camera()
      const dpr = window.devicePixelRatio
      const x = snapToDevicePixel(panX, dpr) + brushStart(point.x, brushSize) * zoom
      const y = snapToDevicePixel(panY, dpr) + brushStart(point.y, brushSize) * zoom
      el.style.transform = `translate(${x}px, ${y}px)`
      el.style.width = `${brushSize * zoom}px`
      el.style.height = `${brushSize * zoom}px`
    }
    placeBrushRef.current = place
    place()
  }, [activeTool, brushSize])

  useEffect(() => {
    const handleKey = (event: KeyboardEvent): void => {
      if (event.code !== 'Space') return
      isSpaceHeldRef.current = event.type === 'keydown'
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

  // Ctrl, Cmd and Alt stay free for the browser zoom and other shortcuts.
  useEffect(() => {
    const handleZoomKey = (event: KeyboardEvent): void => {
      if (event.ctrlKey || event.metaKey || event.altKey) return
      if (isTypingTarget(event.target) || isModalOpen()) return
      const viewport = viewportRef.current
      if (!viewport) return
      if (event.key === '+' || event.key === '=') viewport.zoomStep(1)
      else if (event.key === '-') viewport.zoomStep(-1)
      else if (event.key === '0') viewport.resetView()
    }
    window.addEventListener('keydown', handleZoomKey)
    return () => window.removeEventListener('keydown', handleZoomKey)
  }, [])

  const toDocPoint = (event: PointerEvent<HTMLCanvasElement>): Point | undefined => {
    const screen = toScreen(event, event.currentTarget)
    return viewportRef.current?.toDoc(screen.x, screen.y)
  }

  // Only the pixel under the pointer matters, so a move inside one pixel is silent.
  const reportHover = (point: Point | null): void => {
    placeBrushRef.current()
    const last = hoverRef.current
    if (last?.x === point?.x && last?.y === point?.y) return
    hoverRef.current = point
    onHover?.(point)
  }

  const hoverPixel = (point: Point | undefined): void => {
    const isInside =
      point && point.x >= 0 && point.y >= 0 && point.x < doc.width && point.y < doc.height
    reportHover(isInside ? point : null)
  }

  // Runs on every camera change, so a pan or zoom under a resting pointer updates the hover.
  useLayoutEffect(() => {
    recheckHoverRef.current = () => {
      const screen = pointerRef.current
      if (screen) hoverPixel(viewportRef.current?.toDoc(screen.x, screen.y))
    }
  })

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
    pointerRef.current = null
    reportHover(null)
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
    const screen = toScreen(event, event.currentTarget)
    // Fingers are ignored while a pen or mouse stroke is active.
    const isTouchOwned = activePointerRef.current === null || touches.has(activePointerRef.current)
    if (event.pointerType === 'touch' && touches.size < 2 && isTouchOwned) {
      touches.set(event.pointerId, screen)
      if (touches.size === 2) {
        startPinch(event)
        return
      }
    }
    // The pointer that owns a gesture, or a pinch, owns the hover; other contacts are ignored.
    if (gestureRef.current.kind !== 'idle') return
    pointerRef.current = screen
    isTouchRef.current = event.pointerType === 'touch'
    const point = viewportRef.current?.toDoc(screen.x, screen.y)
    hoverPixel(point)
    const isPan =
      event.button === MIDDLE_BUTTON || (event.button === LEFT_BUTTON && isSpaceHeldRef.current)
    if ((!isPan && event.button !== LEFT_BUTTON) || !point) return
    // preventDefault stops the native focus change, so blur by hand (drops the Size draft).
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    activePointerRef.current = event.pointerId
    if (isPan) {
      gestureRef.current = { kind: 'pan', lastX: event.clientX, lastY: event.clientY }
      placeBrushRef.current()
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
    const screen = toScreen(event, event.currentTarget)
    const isTouch = touchesRef.current.has(event.pointerId)
    if (isTouch) touchesRef.current.set(event.pointerId, screen)
    const gesture = gestureRef.current
    if (gesture.kind === 'pinch') {
      if (isTouch) movePinch(gesture)
      return
    }
    const owner = activePointerRef.current
    if (owner !== null && event.pointerId !== owner) return
    pointerRef.current = screen
    isTouchRef.current = event.pointerType === 'touch'
    if (owner !== null && gesture.kind === 'pan') {
      // The camera change re-checks the hover with the pointer's new position.
      viewportRef.current?.panBy(event.clientX - gesture.lastX, event.clientY - gesture.lastY)
      gestureRef.current = { ...gesture, lastX: event.clientX, lastY: event.clientY }
      return
    }
    const point = viewportRef.current?.toDoc(screen.x, screen.y)
    hoverPixel(point)
    if (owner === null) return
    if (gesture.kind === 'stroke' && point) service.strokeTo(point)
  }

  const handlePointerUp = (event: PointerEvent<HTMLCanvasElement>): void => {
    if (releaseTouch(event)) return
    if (event.pointerId !== activePointerRef.current) return
    const gesture = gestureRef.current
    const point = toDocPoint(event)
    gestureRef.current = IDLE
    activePointerRef.current = null
    placeBrushRef.current()
    if (gesture.kind === 'stroke') service.endStroke()
    if (gesture.kind === 'press' && point) runPressTool(gesture.tool, gesture.from, point)
  }

  const cancelGesture = (event: PointerEvent<HTMLCanvasElement>): void => {
    if (releaseTouch(event)) return
    if (event.pointerId !== activePointerRef.current) return
    if (gestureRef.current.kind === 'stroke') service.endStroke()
    gestureRef.current = IDLE
    activePointerRef.current = null
    placeBrushRef.current()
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
        onPointerLeave={(event) => {
          const owner = activePointerRef.current
          if (owner !== null && event.pointerId !== owner) return
          pointerRef.current = null
          reportHover(null)
        }}
        onPointerCancel={cancelGesture}
        onLostPointerCapture={cancelGesture}
      />
      <div ref={layerRef} className="canvas-markers" aria-hidden="true">
        {markers?.map((marker) => (
          <div key={`${marker.label}:${marker.color}`} className="canvas-marker">
            <span className="canvas-marker__pointer" />
            <span className="canvas-marker__label">{marker.label}</span>
          </div>
        ))}
      </div>
      <div ref={brushRef} className="canvas-brush" aria-hidden="true" hidden />
      <fieldset className="zoom-controls" aria-label="Zoom">
        <Tooltip content="Zoom out" shortcut="-" placement="top">
          <button
            type="button"
            className="btn zoom-controls__button"
            aria-label="Zoom out"
            onClick={() => viewportRef.current?.zoomStep(-1)}
          >
            <MinusIcon />
          </button>
        </Tooltip>
        <Tooltip content="Reset zoom" shortcut="0" placement="top">
          <button
            type="button"
            className="btn zoom-controls__button"
            aria-label="Reset zoom"
            onClick={() => viewportRef.current?.resetView()}
          >
            <ZoomFitIcon />
          </button>
        </Tooltip>
        <Tooltip content="Zoom in" shortcut="+" placement="top">
          <button
            type="button"
            className="btn zoom-controls__button"
            aria-label="Zoom in"
            onClick={() => viewportRef.current?.zoomStep(1)}
          >
            <PlusIcon />
          </button>
        </Tooltip>
      </fieldset>
    </div>
  )
}
