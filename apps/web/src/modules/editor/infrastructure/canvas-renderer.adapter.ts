import type { Renderer } from '../application/editor.ports.ts'
import { compositeLayers, type FrameView } from '../domain/composite.ts'
import type { Point, Rect } from '../domain/geometry.ts'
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
  reveal(doc: EditorDocument, order: Uint32Array, view: FrameView): void
  dispose(): void
}

const GRID_MIN_ZOOM = 8
const CHECK = 8
const CHUNK = 256
const REVEAL_PX_PER_SEC = 400
const REVEAL_MAX_MS = 4000
const FIRST_FRAME_MS = 1000 / 60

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
  }

  // -- Reveal queue --
  let queue: Uint32Array[] = []
  let readOffset = 0
  let queued = 0
  let deadline = 0
  let pending: number | null = null
  let lastFrame: number | null = null

  const clearQueue = (): void => {
    if (pending !== null) window.cancelAnimationFrame(pending)
    pending = null
    lastFrame = null
    queue = []
    readOffset = 0
    queued = 0
  }

  const take = (n: number): number[] => {
    const out: number[] = []
    while (out.length < n) {
      const seg = queue[0]
      if (!seg) break
      out.push(seg[readOffset] ?? 0)
      readOffset++
      if (readOffset >= seg.length) {
        queue.shift()
        readOffset = 0
      }
    }
    queued -= out.length
    return out
  }

  const frame = (t: number): void => {
    pending = null
    const dt = lastFrame === null ? FIRST_FRAME_MS : t - lastFrame
    lastFrame = t
    const offCtx = offscreen.getContext('2d')
    if (doc && offCtx) {
      if (t >= deadline) {
        render(doc, 'all', view)
        return
      }
      const n = Math.min(
        queued,
        Math.max(
          Math.ceil((REVEAL_PX_PER_SEC * dt) / 1000),
          Math.ceil(queued / Math.max(1, (deadline - t) / dt)),
        ),
      )
      const { width, height } = doc
      const cols = Math.ceil(width / TILE)
      const byTile = new Map<number, number[]>()
      for (const index of take(n)) {
        const key = Math.floor(index / width / TILE) * cols + Math.floor((index % width) / TILE)
        const list = byTile.get(key)
        if (list) list.push(index)
        else byTile.set(key, [index])
      }
      for (const [key, indices] of byTile) {
        const x = (key % cols) * TILE
        const y = Math.floor(key / cols) * TILE
        const rect = { x, y, w: Math.min(TILE, width - x), h: Math.min(TILE, height - y) }
        const fresh = compositeLayers(doc, view, rect)
        const shown = offCtx.getImageData(rect.x, rect.y, rect.w, rect.h)
        for (const index of indices) {
          const o = (((index / width) | 0) - rect.y) * rect.w * 4 + ((index % width) - rect.x) * 4
          shown.data[o] = fresh[o] ?? 0
          shown.data[o + 1] = fresh[o + 1] ?? 0
          shown.data[o + 2] = fresh[o + 2] ?? 0
          shown.data[o + 3] = fresh[o + 3] ?? 0
        }
        offCtx.putImageData(shown, rect.x, rect.y)
      }
      draw()
    }
    if (queued > 0) pending = window.requestAnimationFrame(frame)
    else lastFrame = null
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
        offCtx.putImageData(image, chunk.x, chunk.y)
      }
    }
    draw()
  }

  return {
    render,
    reveal(next: EditorDocument, order: Uint32Array, nextView: FrameView): void {
      if (offscreen.width !== next.width || offscreen.height !== next.height) {
        render(next, 'all', nextView)
        return
      }
      doc = next
      view = nextView
      if (order.length === 0) return
      queue.push(order)
      queued += order.length
      deadline = performance.now() + REVEAL_MAX_MS
      if (pending === null) pending = window.requestAnimationFrame(frame)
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
