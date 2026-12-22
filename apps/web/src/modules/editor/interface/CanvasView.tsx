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
  easeOutCubic,
  fitCamera,
  glideStep,
  interpolateCamera,
  type MotionSample,
  panBy,
  releaseVelocity,
  screenToDoc,
  settleZoom,
  snapToDevicePixel,
  trackSample,
  type Velocity,
  wheelZoomFactor,
  zoomAt,
  zoomTo,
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
  /** Stops all motion and keeps the live camera, so a pinch can take over from it. */
  hold(): void
  pinchTo(sx: number, sy: number, zoom: number): void
  /** Animates from a pinch's free zoom to the nearest crisp zoom, anchored on the screen point. */
  settle(sx: number, sy: number): void
  /**
   * Coasts the pan from a release velocity. A running tween keeps going and is shifted along by
   * each glide step, so a pinch can settle and glide at once; a new tween drops the glide, so
   * call it after `settle`.
   */
  glide(velocity: Velocity): void
  stopGlide(): void
  /** Ends a running zoom tween at once on its target, so a new stroke starts on the final view. */
  finish(): void
  zoomStep(direction: 1 | -1): void
  resetView(): void
  toDoc(sx: number, sy: number): Point
  camera(): Camera
  size(): { width: number; height: number }
  dispose(): void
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
const BRUSH_WHEEL_STEP = 30
const WHEEL_GAP_MS = 150
const LEADING_STEP_MIN_PX = 2
const LINE_PX = 16
const ZOOM_MS = 150
const GLIDE_MAX_MS = 900
const GLIDE_START_SPEED = 0.1
const GLIDE_STOP_SPEED = 0.02
const REDUCED_MOTION = '(prefers-reduced-motion: reduce)'
const IDLE: Gesture = { kind: 'idle' }

type Tween = { from: Camera; to: Camera; start: number }
type Glide = { velocity: Velocity; start: number; last: number }

/**
 * Adds wheel deltas and returns a step direction once their sum reaches `threshold`. A burst
 * starts with the first event ever, after a gap over `WHEEL_GAP_MS`, or on a direction change;
 * a trackpad sends many small deltas, so a leftover from an older burst does not count. A zero
 * delta keeps the sum. One event gives at most one step, so a big mouse notch moves one step, never two.
 *
 * With `leadingStep`, the first event of a burst steps at once when it moves at least
 * `LEADING_STEP_MIN_PX`, and its delta still counts toward the threshold; a slow mouse notch on
 * macOS sends only a few pixels and would never reach it alone. An event passed with `isNotch`
 * (a line or page delta) always steps and clears the sum, however small it is.
 */
const createWheelSteps = (threshold: number, { leadingStep = false } = {}) => {
  let sum = 0
  let lastAt = 0
  let direction = 0
  return (delta: number, time: number, isNotch = false): -1 | 0 | 1 => {
    if (delta === 0) return 0
    const isBurstStart = time - lastAt > WHEEL_GAP_MS || Math.sign(delta) !== direction
    lastAt = time
    direction = Math.sign(delta)
    sum = isBurstStart ? delta : sum + delta
    const isLeading = leadingStep && isBurstStart && Math.abs(delta) >= LEADING_STEP_MIN_PX
    if (isNotch || Math.abs(sum) >= threshold) sum = 0
    else if (!isLeading) return 0
    return delta < 0 ? -1 : 1
  }
}

const shiftTween = (tween: Tween, dx: number, dy: number): Tween => ({
  ...tween,
  from: panBy(tween.from, dx, dy),
  to: panBy(tween.to, dx, dy),
})

/**
 * `camera` is the live view that is drawn and hit-tested. A zoom step tweens it toward a target
 * camera, and the next step is computed from that target, so fast steps are never lost and the
 * view always ends on the same crisp camera as an instant zoom. Tween and glide share one rAF
 * loop that stops when both are idle.
 */
const createViewport = (
  renderer: CanvasRenderer,
  onZoomChange: (zoom: number) => void,
  onCamera: () => void,
  reduceMotion: () => boolean,
): Viewport => {
  let camera: Camera = { zoom: 1, panX: 0, panY: 0 }
  let view = { width: 0, height: 0 }
  let doc: EditorDocument | undefined
  let fittedSize = ''
  let lastRevision: number | undefined
  const zoomSteps = createWheelSteps(ZOOM_WHEEL_STEP)
  let tween: Tween | null = null
  let glide: Glide | null = null
  let frame: number | null = null

  const show = (next: Camera): void => {
    camera = next
    renderer.setCamera(next)
    onCamera()
  }

  const target = (): Camera => tween?.to ?? camera

  const report = (): void => onZoomChange(settleZoom(target().zoom))

  const stopFrameIfIdle = (): void => {
    if (tween || glide || frame === null) return
    window.cancelAnimationFrame(frame)
    frame = null
  }

  const stopGlide = (): void => {
    glide = null
    stopFrameIfIdle()
  }

  const stop = (): void => {
    tween = null
    glide = null
    stopFrameIfIdle()
  }

  const jumpTo = (next: Camera): void => {
    stop()
    show(next)
    report()
  }

  const tick = (): void => {
    frame = null
    const now = performance.now()
    let next = camera
    if (glide) {
      const step = glideStep(glide.velocity, now - glide.last)
      if (tween) tween = shiftTween(tween, step.dx, step.dy)
      next = panBy(next, step.dx, step.dy)
      const isDone =
        now - glide.start >= GLIDE_MAX_MS ||
        Math.hypot(step.velocity.x, step.velocity.y) < GLIDE_STOP_SPEED
      glide = isDone ? null : { ...glide, velocity: step.velocity, last: now }
    }
    if (tween) {
      const t = Math.min(1, (now - tween.start) / ZOOM_MS)
      next = interpolateCamera(tween.from, tween.to, easeOutCubic(t))
      if (t >= 1) tween = null
    }
    show(next)
    if (tween || glide) frame = window.requestAnimationFrame(tick)
  }

  const run = (): void => {
    if (frame === null) frame = window.requestAnimationFrame(tick)
  }

  const animateTo = (next: Camera): void => {
    if (reduceMotion()) {
      jumpTo(next)
      return
    }
    glide = null
    tween = { from: camera, to: next, start: performance.now() }
    report()
    run()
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
    if (fit) jumpTo(fit)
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
      stopGlide()
      if (tween) tween = shiftTween(tween, dx, dy)
      show(panBy(camera, dx, dy))
      report()
    },
    zoomWheel(sx, sy, deltaY, time) {
      stopGlide()
      const direction = zoomSteps(deltaY, time)
      if (direction === 0) return
      const from = target()
      animateTo(zoomAt(from, sx, sy, wheelZoomFactor(from.zoom, direction)))
    },
    zoomStep(direction) {
      stopGlide()
      const from = target()
      const next = zoomAt(
        from,
        view.width / 2,
        view.height / 2,
        wheelZoomFactor(from.zoom, -direction),
      )
      if (next.zoom !== from.zoom) animateTo(next)
    },
    resetView() {
      stopGlide()
      const fit = fitCurrent()
      if (fit) animateTo(fit)
    },
    zoom: () => camera.zoom,
    hold: stop,
    pinchTo(sx, sy, zoom) {
      show(zoomTo(camera, sx, sy, zoom))
      report()
    },
    settle(sx, sy) {
      const zoom = settleZoom(camera.zoom)
      if (zoom !== camera.zoom) animateTo(zoomTo(camera, sx, sy, zoom))
    },
    glide(velocity) {
      if (reduceMotion() || Math.hypot(velocity.x, velocity.y) < GLIDE_START_SPEED) return
      const now = performance.now()
      glide = { velocity, start: now, last: now }
      run()
    },
    stopGlide,
    finish() {
      if (!tween) return
      const { to } = tween
      stop()
      show(to)
    },
    toDoc: (sx, sy) => screenToDoc(camera, sx, sy),
    camera: () => camera,
    size: () => view,
    dispose: stop,
  }
}

const toScreen = (event: { clientX: number; clientY: number }, el: Element): Point => {
  const box = el.getBoundingClientRect()
  return { x: event.clientX - box.left, y: event.clientY - box.top }
}

const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y)

const midpoint = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })

const isBrushTool = (tool: Tool): boolean => tool === 'pencil' || tool === 'eraser'

/** Distance along the larger wheel axis: Alt or Shift + wheel can arrive as a horizontal scroll. */
const wheelDistance = (deltaX: number, deltaY: number): number =>
  Math.abs(deltaY) >= Math.abs(deltaX) ? deltaY : deltaX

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
  const panSamplesRef = useRef<MotionSample[]>([])
  const isPinchGlidePendingRef = useRef(false)

  useEffect(() => {
    const canvas = canvasRef.current
    const container = containerRef.current
    if (!canvas || !container) return
    const renderer = createCanvasRenderer(canvas)
    // jsdom and old browsers have no matchMedia; `matches` stays live as the setting changes.
    const motionQuery =
      typeof window.matchMedia === 'function' ? window.matchMedia(REDUCED_MOTION) : null
    const viewport = createViewport(
      renderer,
      onZoomChange,
      () => {
        placeMarkersRef.current()
        recheckHoverRef.current()
      },
      () => motionQuery?.matches ?? false,
    )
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

    const brushSteps = createWheelSteps(BRUSH_WHEEL_STEP, { leadingStep: true })
    // On Windows, an Alt released alone moves focus to the browser menu, even after an Alt + wheel.
    let stopAltKeyUp: (() => void) | null = null
    const preventNextAltKeyUp = (): void => {
      if (stopAltKeyUp) return
      const handleAltKeyUp = (event: KeyboardEvent): void => {
        if (event.key !== 'Alt') return
        event.preventDefault()
        stopAltKeyUp?.()
      }
      const handleBlur = (): void => stopAltKeyUp?.()
      window.addEventListener('keyup', handleAltKeyUp)
      window.addEventListener('blur', handleBlur)
      stopAltKeyUp = () => {
        window.removeEventListener('keyup', handleAltKeyUp)
        window.removeEventListener('blur', handleBlur)
        stopAltKeyUp = null
      }
    }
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
      const { activeTool: tool, brushSize: size } = service.getSnapshot()
      if (event.altKey && isBrushTool(tool)) {
        const isNotch = event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL
        const direction = brushSteps(wheelDistance(deltaX, deltaY), event.timeStamp, isNotch)
        preventNextAltKeyUp()
        if (direction === 0) return
        service.setBrushSize(size - direction)
        return
      }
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
      stopAltKeyUp?.()
      viewport.dispose()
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
      el.hidden =
        !point ||
        !isBrushTool(activeTool) ||
        isTouchRef.current ||
        gestureRef.current.kind === 'pan'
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

  const sampleMotion = (point: Point): void => {
    const sample = { t: performance.now(), x: point.x, y: point.y }
    panSamplesRef.current = trackSample(panSamplesRef.current, sample)
  }

  // -- Touch pinch --

  const startPinch = (event: PointerEvent<HTMLCanvasElement>): void => {
    const [a, b] = [...touchesRef.current.values()]
    const viewport = viewportRef.current
    if (!a || !b || !viewport) return
    viewport.hold()
    // The first finger was the start of a pinch, not a stroke, so its pixels must not stay.
    if (gestureRef.current.kind === 'stroke') service.cancelStroke()
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    activePointerRef.current = null
    pointerRef.current = null
    reportHover(null)
    const mid = midpoint(a, b)
    gestureRef.current = {
      kind: 'pinch',
      startDist: distance(a, b),
      startZoom: viewport.zoom(),
      mid,
    }
    panSamplesRef.current = []
    sampleMotion(mid)
  }

  const movePinch = (gesture: Extract<Gesture, { kind: 'pinch' }>): void => {
    const [a, b] = [...touchesRef.current.values()]
    const viewport = viewportRef.current
    if (!a || !b || !viewport) return
    const mid = midpoint(a, b)
    const dist = distance(a, b)
    viewport.panBy(mid.x - gesture.mid.x, mid.y - gesture.mid.y)
    gestureRef.current = { ...gesture, mid }
    sampleMotion(mid)
    if (dist > 0 && gesture.startDist > 0) {
      viewport.pinchTo(mid.x, mid.y, (gesture.startZoom * dist) / gesture.startDist)
    }
  }

  /**
   * True when the touch ended a pinch or was its last finger, so the single-pointer path must skip
   * the event. The first finger up ends the pinch, which settles on a crisp zoom at once. When the
   * last finger lifts, the pan glides on with the speed of the pinch midpoint, like a mouse pan; a
   * finger that rests first lets that speed fall to zero, and a cancel drops the glide. The glide
   * shifts the settle tween, so the zoom still lands crisp.
   */
  const releaseTouch = (event: PointerEvent<HTMLCanvasElement>, isLift: boolean): boolean => {
    const touches = touchesRef.current
    if (!touches.delete(event.pointerId)) return false
    const gesture = gestureRef.current
    const viewport = viewportRef.current
    if (gesture.kind === 'pinch') {
      gestureRef.current = IDLE
      viewport?.settle(gesture.mid.x, gesture.mid.y)
    } else if (!isPinchGlidePendingRef.current) {
      return false
    }
    isPinchGlidePendingRef.current = isLift && touches.size > 0
    if (isLift && touches.size === 0) {
      viewport?.glide(releaseVelocity(panSamplesRef.current, performance.now()))
    }
    return true
  }

  // -- Pointer handlers --

  const handlePointerDown = (event: PointerEvent<HTMLCanvasElement>): void => {
    viewportRef.current?.stopGlide()
    isPinchGlidePendingRef.current = false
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
    const isPan =
      event.button === MIDDLE_BUTTON || (event.button === LEFT_BUTTON && isSpaceHeldRef.current)
    const isDraw = !isPan && event.button === LEFT_BUTTON
    if (isDraw) viewportRef.current?.finish()
    const point = viewportRef.current?.toDoc(screen.x, screen.y)
    hoverPixel(point)
    if ((!isPan && !isDraw) || !point) return
    // preventDefault stops the native focus change, so blur by hand (drops the Size draft).
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    activePointerRef.current = event.pointerId
    if (isPan) {
      gestureRef.current = { kind: 'pan', lastX: event.clientX, lastY: event.clientY }
      panSamplesRef.current = []
      sampleMotion({ x: event.clientX, y: event.clientY })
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
      sampleMotion({ x: event.clientX, y: event.clientY })
      return
    }
    const point = viewportRef.current?.toDoc(screen.x, screen.y)
    hoverPixel(point)
    if (owner === null) return
    if (gesture.kind === 'stroke' && point) service.strokeTo(point)
  }

  const handlePointerUp = (event: PointerEvent<HTMLCanvasElement>): void => {
    if (releaseTouch(event, true)) return
    if (event.pointerId !== activePointerRef.current) return
    const gesture = gestureRef.current
    const point = toDocPoint(event)
    gestureRef.current = IDLE
    activePointerRef.current = null
    placeBrushRef.current()
    if (gesture.kind === 'pan') {
      viewportRef.current?.glide(releaseVelocity(panSamplesRef.current, performance.now()))
    }
    if (gesture.kind === 'stroke') service.endStroke()
    if (gesture.kind === 'press' && point) runPressTool(gesture.tool, gesture.from, point)
  }

  const cancelGesture = (event: PointerEvent<HTMLCanvasElement>): void => {
    if (releaseTouch(event, false)) return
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
