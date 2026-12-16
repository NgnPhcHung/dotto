import type { Point } from '../domain/geometry.ts'

export type Camera = { readonly zoom: number; readonly panX: number; readonly panY: number }

export const MIN_ZOOM = 1 / 16
export const MAX_ZOOM = 64

const clampZoom = (zoom: number): number => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom))

export const fitCamera = (docW: number, docH: number, viewW: number, viewH: number): Camera => {
  const raw = Math.min(viewW / docW, viewH / docH)
  const zoom = clampZoom(raw >= 1 ? Math.floor(raw) : 2 ** Math.floor(Math.log2(raw)))
  return { zoom, panX: (viewW - docW * zoom) / 2, panY: (viewH - docH * zoom) / 2 }
}

export const zoomAt = (cam: Camera, sx: number, sy: number, factor: number): Camera => {
  if (!(factor > 0) || !Number.isFinite(factor)) return cam
  const zoom = clampZoom(cam.zoom * factor)
  const ratio = zoom / cam.zoom
  return { zoom, panX: sx - (sx - cam.panX) * ratio, panY: sy - (sy - cam.panY) * ratio }
}

export const panBy = (cam: Camera, dx: number, dy: number): Camera => ({
  ...cam,
  panX: cam.panX + dx,
  panY: cam.panY + dy,
})

export const screenToDoc = (cam: Camera, sx: number, sy: number): Point => ({
  x: Math.floor((sx - cam.panX) / cam.zoom),
  y: Math.floor((sy - cam.panY) / cam.zoom),
})

// The canvas draws at whole device pixels; overlays must land on the same ones.
export const snapToDevicePixel = (value: number, dpr: number): number =>
  Math.round(value * dpr) / dpr

// Integer steps at or above 1 keep doc pixels crisp; below 1 zoom halves/doubles.
export const wheelZoomFactor = (zoom: number, deltaY: number): number => {
  if (zoom < 1) return deltaY < 0 ? 2 : zoom <= MIN_ZOOM ? 1 : 0.5
  const current = Math.round(zoom)
  const step = Math.max(1, Math.round(current / 4))
  if (deltaY < 0) return (current + step) / zoom
  return current === 1 ? 0.5 : Math.max(current - step, 1) / zoom
}
