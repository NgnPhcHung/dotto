import { LIMITS } from '@dotto/contract'
import type { Point } from '../domain/geometry.ts'

export type Camera = { readonly zoom: number; readonly panX: number; readonly panY: number }

export const MIN_ZOOM = LIMITS.minZoom
export const MAX_ZOOM = LIMITS.maxZoom

const clampZoom = (zoom: number): number => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom))

export const fitCamera = (docW: number, docH: number, viewW: number, viewH: number): Camera => {
  const raw = Math.min(viewW / docW, viewH / docH)
  const zoom = clampZoom(raw >= 1 ? Math.floor(raw) : 2 ** Math.floor(Math.log2(raw)))
  return { zoom, panX: (viewW - docW * zoom) / 2, panY: (viewH - docH * zoom) / 2 }
}

/** Camera at exactly `zoom` (clamped) that keeps the doc point under (sx, sy) in place. */
export const zoomTo = (cam: Camera, sx: number, sy: number, zoom: number): Camera => {
  const next = clampZoom(zoom)
  const ratio = next / cam.zoom
  return { zoom: next, panX: sx - (sx - cam.panX) * ratio, panY: sy - (sy - cam.panY) * ratio }
}

export const zoomAt = (cam: Camera, sx: number, sy: number, factor: number): Camera => {
  if (!(factor > 0) || !Number.isFinite(factor)) return cam
  return zoomTo(cam, sx, sy, cam.zoom * factor)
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

/** Nearest zoom that keeps doc pixels crisp: a whole number from 1 up, a power of two below 1. */
export const settleZoom = (zoom: number): number => {
  const clamped = clampZoom(zoom)
  return clamped >= 1 ? Math.round(clamped) : clampZoom(2 ** Math.round(Math.log2(clamped)))
}

export const easeOutCubic = (t: number): number => 1 - (1 - t) ** 3

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t

/**
 * Camera between `from` (t = 0) and `to` (t = 1), returning `to` itself at the end.
 * Zoom moves in log space so every step feels the same speed. Pan follows the zoom's linear
 * progress, which keeps fixed the one screen point both cameras map to the same doc point,
 * so a zoom made by `zoomAt` stays anchored on its screen point the whole way.
 */
export const interpolateCamera = (from: Camera, to: Camera, t: number): Camera => {
  if (t <= 0) return from
  if (t >= 1) return to
  if (from.zoom === to.zoom) {
    return { zoom: from.zoom, panX: lerp(from.panX, to.panX, t), panY: lerp(from.panY, to.panY, t) }
  }
  const zoom = from.zoom * (to.zoom / from.zoom) ** t
  const u = (zoom - from.zoom) / (to.zoom - from.zoom)
  return { zoom, panX: lerp(from.panX, to.panX, u), panY: lerp(from.panY, to.panY, u) }
}

/** Screen velocity in CSS px per ms. */
export type Velocity = { readonly x: number; readonly y: number }

/** A pointer position at a time in ms, used to measure the speed at release. */
export type MotionSample = { readonly t: number; readonly x: number; readonly y: number }

const VELOCITY_WINDOW_MS = 80
const STILL_MS = 40
const MAX_GLIDE_SPEED = 4
const GLIDE_TAU_MS = 160

/** Adds a sample and drops the ones too old to count for the release speed. */
export const trackSample = (
  samples: readonly MotionSample[],
  sample: MotionSample,
): MotionSample[] => [...samples.filter((s) => sample.t - s.t <= VELOCITY_WINDOW_MS), sample]

/** Speed of the last moves before `now`; zero when the pointer rested before release. */
export const releaseVelocity = (samples: readonly MotionSample[], now: number): Velocity => {
  const last = samples.at(-1)
  const first = samples.find((s) => now - s.t <= VELOCITY_WINDOW_MS)
  if (!last || !first || now - last.t > STILL_MS || last.t <= first.t) return { x: 0, y: 0 }
  const dt = last.t - first.t
  const x = (last.x - first.x) / dt
  const y = (last.y - first.y) / dt
  const scale = Math.min(1, MAX_GLIDE_SPEED / Math.hypot(x, y))
  return { x: x * scale, y: y * scale }
}

/** One glide step of `dt` ms under exponential friction; the same total path at any frame rate. */
export const glideStep = (
  velocity: Velocity,
  dt: number,
): { dx: number; dy: number; velocity: Velocity } => {
  const keep = Math.exp(-dt / GLIDE_TAU_MS)
  const travel = GLIDE_TAU_MS * (1 - keep)
  return {
    dx: velocity.x * travel,
    dy: velocity.y * travel,
    velocity: { x: velocity.x * keep, y: velocity.y * keep },
  }
}
