import type { Renderer } from '../application/editor.ports.ts'
import { unpack } from '../domain/color.ts'
import { compositeLayers, type FrameView } from '../domain/composite.ts'
import type { Point, Rect } from '../domain/geometry.ts'
import type { HandStep } from '../domain/hand.ts'
import type { EditorDocument } from '../domain/layer.ts'
import { TILE } from '../domain/pixel-tiles.ts'
import { type Camera, snapToDevicePixel } from './camera.ts'

export type SelectionOverlay = {
  readonly rect: Rect
  readonly by: Point
  readonly part: Uint8ClampedArray | null
}

export type CanvasRenderer = Renderer & {
  setSelection(overlay: SelectionOverlay | null): void
  setCamera(cam: Camera): void
  resize(cssW: number, cssH: number, dpr: number): void
  /** Plays `steps` after the ones still playing; the canvas ends up showing `doc`. */
  reveal(doc: EditorDocument, steps: readonly HandStep[], view: FrameView): void
  dispose(): void
}

const GRID_MIN_ZOOM = 8
const CHECK = 8
const CHUNK = 256
/** With more than this left to draw, the hand speeds up, so it never falls far behind the AI. */
const MAX_BACKLOG_MS = 30_000
/** Over this many waiting pixels (12 bytes each) the finished drawing shows at once. */
const MAX_QUEUED_PIXELS = 8_000_000

/** A pencil with its tip at 0,0, pointing down-left like in a right hand. */
const drawPencil = (ctx: CanvasRenderingContext2D, x: number, y: number): void => {
  const part = (color: string, points: readonly (readonly [number, number])[]): void => {
    ctx.beginPath()
    for (const [px, py] of points) ctx.lineTo(px, py)
    ctx.closePath()
    ctx.fillStyle = color
    ctx.fill()
  }
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(Math.PI / 5)
  part('#1c1c20', [
    [0, 2],
    [-6, -13],
    [-6, -51],
    [6, -51],
    [6, -13],
  ])
  part('#f0d3a4', [
    [0, 0],
    [-4.5, -13],
    [4.5, -13],
  ])
  part('#3a3a40', [
    [0, 0],
    [-1.6, -4.5],
    [1.6, -4.5],
  ])
  part('#f2b632', [
    [-4.5, -13],
    [-4.5, -41],
    [4.5, -41],
    [4.5, -13],
  ])
  part('#d99a1c', [
    [1.5, -13],
    [1.5, -41],
    [4.5, -41],
    [4.5, -13],
  ])
  part('#c9cbd1', [
    [-4.5, -41],
    [-4.5, -45],
    [4.5, -45],
    [4.5, -41],
  ])
  part('#e58a86', [
    [-4.5, -45],
    [-4.5, -49.5],
    [4.5, -49.5],
    [4.5, -45],
  ])
  ctx.restore()
}

export const chunkRect = (rect: Rect): Rect[] => {
  const out: Rect[] = []
  for (let y = rect.y; y < rect.y + rect.h; ) {
    const h = Math.min(CHUNK - (y % CHUNK), rect.y + rect.h - y)
    for (let x = rect.x; x < rect.x + rect.w; ) {
      const w = Math.min(CHUNK - (x % CHUNK), rect.x + rect.w - x)
      out.push({ x, y, w, h })
      x += w
    }
    y += h
  }
  return out
}

export const createCanvasRenderer = (canvas: HTMLCanvasElement): CanvasRenderer => {
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('2d context unavailable')
  let offscreen = document.createElement('canvas')
  let doc: EditorDocument | null = null
  let view: FrameView = { frame: 0, onion: false }
  let cam: Camera = { zoom: 1, panX: 0, panY: 0 }
  let cssW = canvas.width
  let cssH = canvas.height
  let dpr = 1
  let selection: SelectionOverlay | null = null
  let partCanvas: HTMLCanvasElement | null = null
  let pencil: Point | null = null

  const tile = document.createElement('canvas')
  tile.width = CHECK * 2
  tile.height = CHECK * 2
  const tileCtx = tile.getContext('2d')
  if (tileCtx) {
    tileCtx.fillStyle = '#9e9ea4'
    tileCtx.fillRect(0, 0, CHECK * 2, CHECK * 2)
    tileCtx.fillStyle = '#85858b'
    tileCtx.fillRect(CHECK, 0, CHECK, CHECK)
    tileCtx.fillRect(0, CHECK, CHECK, CHECK)
  }
  const pattern = ctx.createPattern(tile, 'repeat')

  const draw = (): void => {
    ctx.clearRect(0, 0, cssW, cssH)
    if (!doc) return
    const { zoom } = cam
    const panX = snapToDevicePixel(cam.panX, dpr)
    const panY = snapToDevicePixel(cam.panY, dpr)
    const w = doc.width * zoom
    const h = doc.height * zoom
    ctx.save()
    ctx.translate(panX, panY)
    ctx.fillStyle = pattern ?? '#9e9ea4'
    ctx.fillRect(0, 0, w, h)
    ctx.restore()
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(offscreen, panX, panY, w, h)
    if (selection && partCanvas) {
      const { rect, by } = selection
      ctx.save()
      ctx.translate(panX, panY)
      ctx.beginPath()
      ctx.rect(0, 0, w, h)
      ctx.clip()
      ctx.fillStyle = pattern ?? '#9e9ea4'
      ctx.fillRect(rect.x * zoom, rect.y * zoom, rect.w * zoom, rect.h * zoom)
      ctx.drawImage(
        partCanvas,
        (rect.x + by.x) * zoom,
        (rect.y + by.y) * zoom,
        rect.w * zoom,
        rect.h * zoom,
      )
      ctx.restore()
    }
    if (zoom >= GRID_MIN_ZOOM) {
      ctx.strokeStyle = 'rgba(0,0,0,0.25)'
      ctx.lineWidth = 1 / dpr
      ctx.beginPath()
      const o = 0.5 / dpr
      const x0 = Math.max(0, Math.floor(-panX / zoom))
      const x1 = Math.min(doc.width, Math.ceil((cssW - panX) / zoom))
      const y0 = Math.max(0, Math.floor(-panY / zoom))
      const y1 = Math.min(doc.height, Math.ceil((cssH - panY) / zoom))
      for (let x = x0; x <= x1; x++) {
        ctx.moveTo(panX + x * zoom + o, panY + y0 * zoom)
        ctx.lineTo(panX + x * zoom + o, panY + y1 * zoom)
      }
      for (let y = y0; y <= y1; y++) {
        ctx.moveTo(panX + x0 * zoom, panY + y * zoom + o)
        ctx.lineTo(panX + x1 * zoom, panY + y * zoom + o)
      }
      ctx.stroke()
    }
    if (selection) {
      const { rect, by } = selection
      const x = panX + (rect.x + by.x) * zoom
      const y = panY + (rect.y + by.y) * zoom
      ctx.lineWidth = 1
      ctx.strokeStyle = '#000'
      ctx.strokeRect(x - 0.5, y - 0.5, rect.w * zoom + 1, rect.h * zoom + 1)
      ctx.strokeStyle = '#fff'
      ctx.setLineDash([4, 4])
      ctx.strokeRect(x - 0.5, y - 0.5, rect.w * zoom + 1, rect.h * zoom + 1)
      ctx.setLineDash([])
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.12)'
    ctx.lineWidth = 1
    ctx.strokeRect(panX - 0.5, panY - 0.5, w + 1, h + 1)
    if (pencil) drawPencil(ctx, panX + (pencil.x + 0.5) * zoom, panY + (pencil.y + 0.5) * zoom)
  }

  // -- Drawn by hand --
  // `colors` is a copy: `settle` changes it, and the editor state shares the step.
  let queue: { step: HandStep; colors: Uint32Array }[] = []
  /** The next pixel of queue[0], and the time already spent on the way to it. */
  let at = 0
  let spent = 0
  let backlog = 0
  let waiting = 0
  let last: Point | null = null
  let pending: number | null = null
  let lastFrame = 0

  const clearQueue = (): void => {
    if (pending !== null) window.cancelAnimationFrame(pending)
    pending = null
    queue = []
    at = 0
    spent = 0
    backlog = 0
    waiting = 0
    last = null
    pencil = null
  }

  const pointOf = (index: number, width: number): Point => ({
    x: index % width,
    y: Math.floor(index / width),
  })

  /** Moves the hand on by `ms` and returns the new color of every pixel it painted. */
  const advance = (ms: number, width: number): Map<number, number> => {
    const painted = new Map<number, number>()
    let left = ms
    for (let head = queue[0]; head; head = queue[0]) {
      const { step, colors } = head
      for (; at < step.indices.length; at++) {
        const index = step.indices[at] ?? 0
        const delay = step.delays[at] ?? 0
        if (left < delay - spent) {
          spent += left
          pencil = last
          if (step.isDrawn) {
            const to = pointOf(index, width)
            const from = last ?? to
            const way = spent / delay
            pencil = { x: from.x + (to.x - from.x) * way, y: from.y + (to.y - from.y) * way }
          }
          return painted
        }
        left -= delay - spent
        spent = 0
        backlog -= delay
        waiting -= 1
        painted.set(index, colors[at] ?? 0)
        if (step.isDrawn) last = pointOf(index, width)
      }
      queue.shift()
      at = 0
    }
    return painted
  }

  const paint = (painted: ReadonlyMap<number, number>, { width, height }: EditorDocument): void => {
    const offCtx = offscreen.getContext('2d')
    if (!offCtx) return
    const cols = Math.ceil(width / TILE)
    const byTile = new Map<number, number[]>()
    for (const index of painted.keys()) {
      const { x, y } = pointOf(index, width)
      const key = Math.floor(y / TILE) * cols + Math.floor(x / TILE)
      const list = byTile.get(key)
      if (list) list.push(index)
      else byTile.set(key, [index])
    }
    for (const [key, indices] of byTile) {
      const x0 = (key % cols) * TILE
      const y0 = Math.floor(key / cols) * TILE
      const w = Math.min(TILE, width - x0)
      const shown = offCtx.getImageData(x0, y0, w, Math.min(TILE, height - y0))
      for (const index of indices) {
        const { x, y } = pointOf(index, width)
        shown.data.set(unpack(painted.get(index) ?? 0), ((y - y0) * w + x - x0) * 4)
      }
      offCtx.putImageData(shown, x0, y0)
    }
  }

  const frame = (t: number): void => {
    pending = null
    if (!doc) return
    const dt = Math.max(0, t - lastFrame)
    lastFrame = t
    const painted = advance(dt * Math.max(1, backlog / MAX_BACKLOG_MS), doc.width)
    if (queue.length === 0) {
      render(doc, 'all', view)
      return
    }
    paint(painted, doc)
    draw()
    pending = window.requestAnimationFrame(frame)
  }

  /** Someone changed `rect` while the hand draws: older steps must not cover it any more. */
  const settle = (rect: Rect, shown: Uint8ClampedArray, width: number): void => {
    for (const { step, colors } of queue) {
      step.indices.forEach((index, n) => {
        const { x, y } = pointOf(index, width)
        const isInside = x >= rect.x && y >= rect.y && x < rect.x + rect.w && y < rect.y + rect.h
        if (!isInside) return
        const o = ((y - rect.y) * rect.w + x - rect.x) * 4
        const [r = 0, g = 0, b = 0, a = 0] = shown.subarray(o, o + 4)
        colors[n] = (r << 24) | (g << 16) | (b << 8) | a
      })
    }
  }

  const render = (next: EditorDocument, dirty: Rect | 'all', nextView: FrameView): void => {
    const resized = offscreen.width !== next.width || offscreen.height !== next.height
    if (resized) {
      offscreen = document.createElement('canvas')
      offscreen.width = next.width
      offscreen.height = next.height
    }
    doc = next
    view = nextView
    if (resized || dirty === 'all') clearQueue()
    const rect = dirty === 'all' || resized ? { x: 0, y: 0, w: next.width, h: next.height } : dirty
    const offCtx = offscreen.getContext('2d')
    if (offCtx) {
      for (const chunk of chunkRect(rect)) {
        const image = offCtx.createImageData(chunk.w, chunk.h)
        image.data.set(compositeLayers(next, nextView, chunk))
        settle(chunk, image.data, next.width)
        offCtx.putImageData(image, chunk.x, chunk.y)
      }
    }
    draw()
  }

  return {
    render,
    reveal(next: EditorDocument, steps: readonly HandStep[], nextView: FrameView): void {
      const isResized = offscreen.width !== next.width || offscreen.height !== next.height
      const added = steps.reduce((sum, step) => sum + step.indices.length, 0)
      if (isResized || waiting + added > MAX_QUEUED_PIXELS) {
        render(next, 'all', nextView)
        return
      }
      doc = next
      view = nextView
      if (added === 0) return
      for (const step of steps) {
        queue.push({ step, colors: step.colors.slice() })
        backlog += step.delays.reduce((sum, ms) => sum + ms, 0)
      }
      waiting += added
      if (pending !== null) return
      lastFrame = performance.now()
      pending = window.requestAnimationFrame(frame)
    },
    dispose: clearQueue,
    setSelection(overlay: SelectionOverlay | null): void {
      const part = overlay?.part ?? null
      if (part !== (selection?.part ?? null)) {
        partCanvas = null
        if (overlay && part) {
          partCanvas = document.createElement('canvas')
          partCanvas.width = overlay.rect.w
          partCanvas.height = overlay.rect.h
          const partCtx = partCanvas.getContext('2d')
          if (partCtx) {
            const image = partCtx.createImageData(overlay.rect.w, overlay.rect.h)
            image.data.set(part)
            partCtx.putImageData(image, 0, 0)
          }
        }
      }
      selection = overlay
      draw()
    },
    setCamera(next: Camera): void {
      cam = next
      draw()
    },
    resize(w: number, h: number, ratio: number): void {
      cssW = w
      cssH = h
      dpr = ratio
      canvas.width = w * ratio
      canvas.height = h * ratio
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      draw()
    },
  }
}
