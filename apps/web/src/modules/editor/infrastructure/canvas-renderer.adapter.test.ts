// @vitest-environment jsdom
import 'vitest-canvas-mock'
import { describe, expect, it, vi } from 'vitest'
import { createLayer } from '../domain/layer.ts'
import { chunkRect, createCanvasRenderer } from './canvas-renderer.adapter.ts'

const doc = {
  width: 16,
  height: 16,
  layers: [createLayer('a', 'A', 16, 16)],
  palette: [],
  modifiedAt: '2026-01-01T00:00:00.000Z',
}

const setup = () => {
  const canvas = document.createElement('canvas')
  const renderer = createCanvasRenderer(canvas)
  renderer.resize(200, 200, 1)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('no ctx')
  return { renderer, ctx }
}

describe('canvas renderer', () => {
  it('puts the dirty rect size and disables smoothing', () => {
    const spy = vi.spyOn(CanvasRenderingContext2D.prototype, 'putImageData')
    const { renderer, ctx } = setup()
    renderer.render(doc, 'all')
    renderer.render(doc, { x: 2, y: 3, w: 4, h: 5 })
    const img = spy.mock.calls.at(-1)?.[0]
    expect([img?.width, img?.height]).toEqual([4, 5])
    expect(ctx.imageSmoothingEnabled).toBe(false)
    spy.mockRestore()
  })

  it('fills the checkerboard with a pattern, few fillRect calls', () => {
    const big = { ...doc, width: 256, height: 256, layers: [createLayer('a', 'A', 256, 256)] }
    const { renderer, ctx } = setup()
    renderer.render(big, 'all')
    const fill = vi.spyOn(ctx, 'fillRect')
    renderer.setCamera({ zoom: 64, panX: 0, panY: 0 })
    expect(fill.mock.calls.length).toBeLessThan(5)
  })

  it('keeps the transform after setCamera calls', () => {
    const { renderer, ctx } = setup()
    const { a, b, c, d, e, f } = ctx.getTransform()
    renderer.render(doc, 'all')
    renderer.setCamera({ zoom: 4, panX: 10, panY: 20 })
    renderer.setCamera({ zoom: 8, panX: 5, panY: 7 })
    expect(ctx.getTransform()).toMatchObject({ a, b, c, d, e, f })
  })

  it('fills the checkerboard with a CanvasPattern', () => {
    const { renderer, ctx } = setup()
    const styles: unknown[] = []
    vi.spyOn(ctx, 'fillRect').mockImplementation(() => {
      styles.push(ctx.fillStyle)
    })
    renderer.render(doc, 'all')
    expect(styles.length).toBeGreaterThan(0)
    expect(styles.every((s) => s instanceof CanvasPattern)).toBe(true)
  })

  it('repaints fully when the doc size changes', () => {
    const spy = vi.spyOn(CanvasRenderingContext2D.prototype, 'putImageData')
    const { renderer } = setup()
    renderer.render(doc, 'all')
    const big = { ...doc, width: 32, height: 32, layers: [createLayer('a', 'A', 32, 32)] }
    renderer.render(big, { x: 2, y: 3, w: 4, h: 5 })
    const img = spy.mock.calls.at(-1)?.[0]
    expect([img?.width, img?.height]).toEqual([32, 32])
    spy.mockRestore()
  })

  it('draws grid only at zoom >= 8', () => {
    const { renderer, ctx } = setup()
    renderer.render(doc, 'all')
    const stroke = vi.spyOn(ctx, 'stroke')
    renderer.setCamera({ zoom: 4, panX: 0, panY: 0 })
    expect(stroke).not.toHaveBeenCalled()
    renderer.setCamera({ zoom: 8, panX: 0, panY: 0 })
    expect(stroke).toHaveBeenCalledTimes(1)
  })

  it('draws only grid lines inside the viewport on a 2000x2000 doc', () => {
    const big = { ...doc, width: 2000, height: 2000, layers: [createLayer('a', 'A', 2000, 2000)] }
    const { renderer, ctx } = setup()
    renderer.render(big, 'all')
    const move = vi.spyOn(ctx, 'moveTo')
    renderer.setCamera({ zoom: 8, panX: 0, panY: 0 })
    expect(move.mock.calls.length).toBeLessThan(100)
  })
})

describe('chunkRect', () => {
  it('splits into tile-aligned chunks of at most 256x256 covering the rect', () => {
    const chunks = chunkRect({ x: 0, y: 0, w: 2000, h: 2000 })
    expect(chunks).toHaveLength(64)
    expect(chunks.every((c) => c.w <= 256 && c.h <= 256)).toBe(true)
    expect(chunks.reduce((n, c) => n + c.w * c.h, 0)).toBe(2000 * 2000)
    const odd = chunkRect({ x: 250, y: 3, w: 10, h: 2 })
    expect(odd).toEqual([
      { x: 250, y: 3, w: 6, h: 2 },
      { x: 256, y: 3, w: 4, h: 2 },
    ])
  })
})
