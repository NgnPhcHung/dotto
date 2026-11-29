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
      for (let x = 0; x <= doc.width; x++) {
        ctx.moveTo(panX + x * zoom + o, panY)
        ctx.lineTo(panX + x * zoom + o, panY + h)
      }
      for (let y = 0; y <= doc.height; y++) {
        ctx.moveTo(panX, panY + y * zoom + o)
        ctx.lineTo(panX + w, panY + y * zoom + o)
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
        const image = offCtx.createImageData(rect.w, rect.h)
        image.data.set(compositeLayers(next, rect))
        offCtx.putImageData(image, rect.x, rect.y)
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
