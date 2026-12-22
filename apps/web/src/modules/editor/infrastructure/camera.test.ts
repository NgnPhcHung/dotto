import { describe, expect, it } from 'vitest'
import {
  easeOutCubic,
  fitCamera,
  glideStep,
  interpolateCamera,
  MAX_ZOOM,
  MIN_ZOOM,
  releaseVelocity,
  screenToDoc,
  settleZoom,
  trackSample,
  wheelZoomFactor,
  zoomAt,
  zoomTo,
} from './camera.ts'

const docPoint = (cam: { zoom: number; panX: number; panY: number }, sx: number, sy: number) => ({
  x: (sx - cam.panX) / cam.zoom,
  y: (sy - cam.panY) / cam.zoom,
})

describe('camera', () => {
  it('zoomAt keeps the doc point under the cursor', () => {
    const cam = { zoom: 4, panX: 10, panY: 20 }
    for (const factor of [2, 0.5]) {
      const next = zoomAt(cam, 100, 80, factor)
      expect(docPoint(next, 100, 80).x).toBeCloseTo(docPoint(cam, 100, 80).x)
      expect(docPoint(next, 100, 80).y).toBeCloseTo(docPoint(cam, 100, 80).y)
    }
  })

  it('clamps zoom', () => {
    const cam = { zoom: 4, panX: 0, panY: 0 }
    expect(zoomAt(cam, 0, 0, 1000).zoom).toBe(MAX_ZOOM)
    expect(zoomAt(cam, 0, 0, 0.0001).zoom).toBe(MIN_ZOOM)
  })

  it('screenToDoc round trip', () => {
    const cam = { zoom: 8, panX: 13, panY: -7 }
    const p = screenToDoc(cam, 13 + 8 * 5 + 3, -7 + 8 * 9 + 1)
    expect(p).toEqual({ x: 5, y: 9 })
  })

  it('zoomAt ignores invalid factors', () => {
    const cam = { zoom: 4, panX: 1, panY: 2 }
    for (const f of [Number.NaN, 0, -2, Number.POSITIVE_INFINITY]) {
      expect(zoomAt(cam, 10, 10, f)).toBe(cam)
    }
  })

  it('fitCamera gives integer zoom and centers', () => {
    const cam = fitCamera(16, 16, 100, 70)
    expect(cam.zoom).toBe(4)
    expect(cam.panX).toBe(18)
    expect(cam.panY).toBe(3)
  })

  it('fitCamera uses power-of-two zoom below 1 and fits 2000x200', () => {
    const cam = fitCamera(2000, 200, 900, 600)
    expect(cam.zoom).toBe(0.25)
    expect(2000 * cam.zoom).toBeLessThanOrEqual(900)
    expect(fitCamera(100000, 100000, 100, 100).zoom).toBe(MIN_ZOOM)
  })

  it('wheel steps halve/double below 1 and cross 1 both ways', () => {
    expect(wheelZoomFactor(0.25, -1)).toBe(2)
    expect(wheelZoomFactor(0.25, 1)).toBe(0.5)
    expect(wheelZoomFactor(MIN_ZOOM, 1)).toBe(1)
    expect(wheelZoomFactor(0.5, -1) * 0.5).toBe(1)
    expect(wheelZoomFactor(1, 1) * 1).toBe(0.5)
    expect(wheelZoomFactor(4, -1) * 4).toBe(5)
  })

  it('screenToDoc is right with fractional zoom', () => {
    expect(
      screenToDoc({ zoom: 0.25, panX: 10, panY: 0 }, 10 + 7 * 0.25 + 0.1, 2 * 0.25 + 0.1),
    ).toEqual({
      x: 7,
      y: 2,
    })
  })

  it('zoomTo lands on the exact zoom and keeps the anchor', () => {
    const cam = { zoom: 10.4, panX: -7.3, panY: 3.1 }
    const next = zoomTo(cam, 128, 90, 10)
    expect(next.zoom).toBe(10)
    expect(docPoint(next, 128, 90).x).toBeCloseTo(docPoint(cam, 128, 90).x)
    expect(docPoint(next, 128, 90).y).toBeCloseTo(docPoint(cam, 128, 90).y)
    expect(zoomTo(cam, 0, 0, 1000).zoom).toBe(MAX_ZOOM)
  })

  it('settleZoom picks the nearest crisp zoom', () => {
    expect(settleZoom(10.4)).toBe(10)
    expect(settleZoom(10.6)).toBe(11)
    expect(settleZoom(1.2)).toBe(1)
    expect(settleZoom(0.9)).toBe(1)
    expect(settleZoom(0.3)).toBe(0.25)
    expect(settleZoom(0.01)).toBe(MIN_ZOOM)
    expect(settleZoom(500)).toBe(MAX_ZOOM)
    for (const zoom of [MIN_ZOOM, 0.5, 1, 7, MAX_ZOOM]) expect(settleZoom(zoom)).toBe(zoom)
  })

  it('easeOutCubic runs from 0 to 1 and starts fast', () => {
    expect(easeOutCubic(0)).toBe(0)
    expect(easeOutCubic(1)).toBe(1)
    expect(easeOutCubic(0.5)).toBeGreaterThan(0.5)
  })

  it('interpolateCamera keeps the zoom anchor fixed and ends on the exact target', () => {
    const from = { zoom: 8, panX: 10, panY: 20 }
    for (const [factor, anchor] of [
      [1.25, { x: 100, y: 80 }],
      [0.5, { x: 3, y: 250 }],
    ] as const) {
      const to = zoomAt(from, anchor.x, anchor.y, factor)
      for (const t of [0.1, 0.5, 0.9]) {
        const mid = interpolateCamera(from, to, t)
        expect(mid.zoom).toBeGreaterThan(Math.min(from.zoom, to.zoom))
        expect(mid.zoom).toBeLessThan(Math.max(from.zoom, to.zoom))
        expect(docPoint(mid, anchor.x, anchor.y).x).toBeCloseTo(
          docPoint(from, anchor.x, anchor.y).x,
        )
        expect(docPoint(mid, anchor.x, anchor.y).y).toBeCloseTo(
          docPoint(from, anchor.x, anchor.y).y,
        )
      }
      expect(interpolateCamera(from, to, 1)).toBe(to)
      expect(interpolateCamera(from, to, 0)).toBe(from)
    }
  })

  it('interpolateCamera moves the pan in a straight line when the zoom is the same', () => {
    const mid = interpolateCamera(
      { zoom: 4, panX: 0, panY: 10 },
      { zoom: 4, panX: 100, panY: 30 },
      0.25,
    )
    expect(mid).toEqual({ zoom: 4, panX: 25, panY: 15 })
  })

  it('interpolateCamera from a mid-tween camera starts where the view is', () => {
    const start = { zoom: 8, panX: 0, panY: 0 }
    const first = zoomAt(start, 100, 100, 10 / 8)
    const live = interpolateCamera(start, first, 0.6)
    const second = zoomAt(first, 100, 100, 13 / 10)
    expect(interpolateCamera(live, second, 0)).toBe(live)
    const next = interpolateCamera(live, second, 0.01)
    expect(Math.abs(next.zoom - live.zoom)).toBeLessThan(0.05)
    expect(interpolateCamera(live, second, 1)).toBe(second)
    expect(second).toEqual({ zoom: 13, panX: -62.5, panY: -62.5 })
  })

  it('releaseVelocity measures the last moves and is zero after a rest', () => {
    let samples = [{ t: 0, x: 0, y: 0 }]
    samples = trackSample(samples, { t: 16, x: 16, y: -8 })
    samples = trackSample(samples, { t: 32, x: 32, y: -16 })
    expect(releaseVelocity(samples, 32)).toEqual({ x: 1, y: -0.5 })
    expect(releaseVelocity(samples, 32 + 41)).toEqual({ x: 0, y: 0 })
    expect(releaseVelocity([{ t: 0, x: 5, y: 5 }], 0)).toEqual({ x: 0, y: 0 })
    expect(releaseVelocity([], 0)).toEqual({ x: 0, y: 0 })
  })

  it('releaseVelocity caps a flick', () => {
    const v = releaseVelocity(
      [
        { t: 0, x: 0, y: 0 },
        { t: 10, x: 300, y: 400 },
      ],
      10,
    )
    expect(Math.hypot(v.x, v.y)).toBeCloseTo(4)
    expect(v.x / v.y).toBeCloseTo(0.75)
  })

  it('trackSample drops samples older than the speed window', () => {
    const samples = trackSample(
      [
        { t: 0, x: 0, y: 0 },
        { t: 50, x: 5, y: 0 },
      ],
      { t: 100, x: 10, y: 0 },
    )
    expect(samples.map((s) => s.t)).toEqual([50, 100])
  })

  it('glideStep slows down and covers the same path at any frame rate', () => {
    const v = { x: 2, y: -1 }
    const whole = glideStep(v, 32)
    const half = glideStep(v, 16)
    const rest = glideStep(half.velocity, 16)
    expect(half.dx + rest.dx).toBeCloseTo(whole.dx)
    expect(half.dy + rest.dy).toBeCloseTo(whole.dy)
    expect(rest.velocity.x).toBeCloseTo(whole.velocity.x)
    expect(Math.abs(whole.velocity.x)).toBeLessThan(2)
    expect(whole.dx).toBeGreaterThan(0)
    expect(whole.dx).toBeLessThan(2 * 32)
  })
})
