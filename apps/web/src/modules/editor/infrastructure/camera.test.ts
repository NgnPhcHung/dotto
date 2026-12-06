import { describe, expect, it } from 'vitest'
import { fitCamera, MAX_ZOOM, MIN_ZOOM, screenToDoc, wheelZoomFactor, zoomAt } from './camera.ts'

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
})
