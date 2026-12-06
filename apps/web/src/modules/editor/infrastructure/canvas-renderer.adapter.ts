import type { Renderer } from '../application/editor.ports.ts'
import { compositeLayers } from '../domain/composite.ts'
import type { Rect } from '../domain/geometry.ts'
import type { EditorDocument } from '../domain/layer.ts'
import type { Camera } from './camera.ts'

export type CanvasRenderer = Renderer & {
  setCamera(cam: Camera): void
  resize(cssW: number, cssH: number, dpr: number): void
}

const GRID_MIN_ZOOM = 8
const CHECK = 8
const CHUNK = 256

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
  let cam: Camera = { zoom: 1, panX: 0, panY: 0 }
  let cssW = canvas.width
  let cssH = canvas.height
  let dpr = 1

  const tile = document.createElement('canvas')
  tile.width = CHECK * 2
  tile.height = CHECK * 2
  const tileCtx = tile.getContext('2d')
  if (tileCtx) {
    tileCtx.fillStyle = '#ffffff'
    tileCtx.fillRect(0, 0, CHECK * 2, CHECK * 2)
    tileCtx.fillStyle = '#cccccc'
    tileCtx.fillRect(CHECK, 0, CHECK, CHECK)
    tileCtx.fillRect(0, CHECK, CHECK, CHECK)
  }
  const pattern = ctx.createPattern(tile, 'repeat')

  const draw = (): void => {
    ctx.clearRect(0, 0, cssW, cssH)
    if (!doc) return
    const { zoom } = cam
    const panX = Math.round(cam.panX * dpr) / dpr
    const panY = Math.round(cam.panY * dpr) / dpr
    const w = doc.width * zoom
    const h = doc.height * zoom
    ctx.save()
    ctx.translate(panX, panY)
    ctx.fillStyle = pattern ?? '#ffffff'
    ctx.fillRect(0, 0, w, h)
    ctx.restore()
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(offscreen, panX, panY, w, h)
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
    ctx.strokeStyle = 'rgba(17,17,17,0.12)'
    ctx.lineWidth = 1
    ctx.strokeRect(panX - 0.5, panY - 0.5, w + 1, h + 1)
  }

  return {
    render(next: EditorDocument, dirty: Rect | 'all'): void {
      const resized = offscreen.width !== next.width || offscreen.height !== next.height
      if (resized) {
        offscreen = document.createElement('canvas')
        offscreen.width = next.width
        offscreen.height = next.height
      }
      doc = next
      const rect =
        dirty === 'all' || resized ? { x: 0, y: 0, w: next.width, h: next.height } : dirty
      const offCtx = offscreen.getContext('2d')
      if (offCtx) {
        for (const chunk of chunkRect(rect)) {
          const image = offCtx.createImageData(chunk.w, chunk.h)
          image.data.set(compositeLayers(next, chunk))
          offCtx.putImageData(image, chunk.x, chunk.y)
        }
      }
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
