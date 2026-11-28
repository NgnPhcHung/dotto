import type { Point } from '../domain/geometry.ts'

export type Camera = { readonly zoom: number; readonly panX: number; readonly panY: number }

export const MIN_ZOOM = 1
export const MAX_ZOOM = 64

const clampZoom = (zoom: number): number => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom))

export const fitCamera = (docW: number, docH: number, viewW: number, viewH: number): Camera => {
  const zoom = clampZoom(Math.floor(Math.min(viewW / docW, viewH / docH)))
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
