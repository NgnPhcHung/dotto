import { describe, expect, it } from 'vitest'
import { fitCamera, MAX_ZOOM, MIN_ZOOM, screenToDoc, zoomAt } from './camera.ts'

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
})
