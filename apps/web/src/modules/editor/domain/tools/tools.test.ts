import { describe, expect, it } from 'vitest'
import { celOf, createLayer } from '../layer.ts'
import { applyPatch } from '../patch.ts'
import { readPixel, tileBytes, toDense, writePixel } from '../pixel-tiles.ts'
import { fillTool } from './fill.tool.ts'
import { linePoints, lineTool } from './line.tool.ts'
import { moveTool } from './move.tool.ts'
import { pencilTool } from './pencil.tool.ts'
import { rectTool } from './rect.tool.ts'

const RED = 0xff0000ff
const GREEN = 0x00ff00ff
const BLUE = 0x0000ffff
const p = (x: number, y: number) => ({ x, y })

describe('tools', () => {
  it('linePoints golden and symmetric', () => {
    const want = [p(0, 0), p(1, 0), p(2, 1), p(3, 1)]
    expect(linePoints(p(0, 0), p(3, 1))).toEqual(want)
    expect(linePoints(p(3, 1), p(0, 0))).toEqual(want)
    expect(linePoints(p(2, 2), p(2, 2))).toEqual([p(2, 2)])
  })

  it('rect hollow, filled, reversed, huge', () => {
    const l = celOf(createLayer('a', 'a', 5, 5), 0)
    const base = { color: RED, from: p(1, 1), to: p(3, 3) }
    expect(rectTool(l, 5, 5, { ...base, filled: false }).indices.length).toBe(8)
    const f = rectTool(l, 5, 5, { ...base, filled: true })
    expect(f.indices.length).toBe(9)
    expect(rectTool(l, 5, 5, { color: RED, from: p(3, 3), to: p(1, 1), filled: true })).toEqual(f)
    expect(
      rectTool(l, 5, 5, { color: RED, from: p(-1e9, -1e9), to: p(1e9, 1e9), filled: true }).indices
        .length,
    ).toBe(25)
  })

  it('fill closed border and big layer', () => {
    const l = celOf(createLayer('a', 'a', 5, 5), 0)
    const border = rectTool(l, 5, 5, { color: RED, from: p(0, 0), to: p(4, 4), filled: false })
    applyPatch(l, border, 'forward')
    expect(fillTool(l, 5, 5, { color: 0x0000ffff, at: p(2, 2) }).indices.length).toBe(9)
    expect(fillTool(l, 5, 5, { color: RED, at: p(0, 0) }).indices.length).toBe(0)
    expect(fillTool(l, 5, 5, { color: RED, at: p(9, 9) }).indices.length).toBe(0)
    const big = celOf(createLayer('b', 'b', 256, 256), 0)
    expect(fillTool(big, 256, 256, { color: RED, at: p(0, 0) }).indices.length).toBe(65536)
  })

  it('pencil clips and layer untouched', () => {
    const l = celOf(createLayer('a', 'a', 3, 3), 0)
    const patch = pencilTool(l, 3, 3, { color: RED, points: [p(0, 0), p(5, 5), p(-1, 0)] })
    expect(patch.indices.length).toBe(1)
    lineTool(l, 3, 3, { color: RED, from: p(0, 0), to: p(2, 2) })
    expect(tileBytes(l.pixels)).toBe(0)
  })

  it('linePoints rejects non-integers', () => {
    expect(() => linePoints(p(0, 0), p(2.5, 0))).toThrow('line points must be integers')
    expect(() => linePoints(p(Number.NaN, 0), p(1, 0))).toThrow('line points must be integers')
  })

  it('linePoints golden shallow, steep, horizontal', () => {
    const want = [p(5, 0), p(4, 0), p(3, 1), p(2, 1), p(1, 2), p(0, 2)]
    expect(linePoints(p(5, 0), p(0, 2))).toEqual(want)
    expect(linePoints(p(0, 2), p(5, 0))).toEqual(want)
    const steep = linePoints(p(3, 0), p(0, 7))
    expect(steep.length).toBe(8)
    expect(linePoints(p(0, 7), p(3, 0))).toEqual(steep)
    steep.slice(1).forEach((q, n) => {
      const r = steep[n] ?? q
      expect(q.y - r.y).toBe(1)
      expect(Math.abs(q.x - r.x)).toBeLessThanOrEqual(1)
    })
    const h = [p(0, 2), p(1, 2), p(2, 2), p(3, 2)]
    expect(linePoints(p(3, 2), p(0, 2))).toEqual(h)
    expect(linePoints(p(0, 2), p(3, 2))).toEqual(h)
  })

  it('hollow rect border is not taken from clipped bounds', () => {
    const l = celOf(createLayer('a', 'a', 5, 5), 0)
    const patch = rectTool(l, 5, 5, { color: RED, from: p(-100, -100), to: p(2, 3), filled: false })
    expect([...patch.indices].sort((a, b) => a - b)).toEqual([2, 7, 12, 15, 16, 17])
  })

  it('fill is 4-connected, exact RGBA, bounds-guarded', () => {
    const l = celOf(createLayer('a', 'a', 3, 3), 0)
    writePixel(l.pixels, 1, 0, 0xff0000ff)
    writePixel(l.pixels, 0, 1, 0xff0000ff)
    expect(fillTool(l, 3, 3, { color: 0x00ff00ff, at: p(0, 0) }).indices.length).toBe(1)
    const m = celOf(createLayer('m', 'm', 2, 1), 0)
    writePixel(m.pixels, 0, 0, 0xff0000ff)
    writePixel(m.pixels, 1, 0, 0xff000080)
    expect(fillTool(m, 2, 1, { color: 0x00ff00ff, at: p(0, 0) }).indices.length).toBe(1)
    const empty = celOf(createLayer('e', 'e', 3, 3), 0)
    expect(fillTool(empty, 3, 3, { color: 0x00ff00ff, at: p(-1, 2) }).indices.length).toBe(0)
  })

  it('no tool mutates cel.pixels', () => {
    const l = celOf(createLayer('a', 'a', 4, 4), 0)
    writePixel(l.pixels, 2, 0, 0x01020304)
    const before = toDense(l.pixels)
    pencilTool(l, 4, 4, { color: RED, points: [p(0, 0), p(1, 1)] })
    lineTool(l, 4, 4, { color: RED, from: p(0, 0), to: p(3, 3) })
    rectTool(l, 4, 4, { color: RED, from: p(0, 0), to: p(3, 3), filled: true })
    fillTool(l, 4, 4, { color: RED, at: p(0, 0) })
    moveTool(l, 4, 4, { from: p(0, 0), to: p(3, 3), by: p(1, 1) })
    expect(toDense(l.pixels)).toEqual(before)
  })

  it('move: overlapping by 1, every source pixel lands and the old place is transparent', () => {
    const l = celOf(createLayer('a', 'a', 8, 8), 0)
    writePixel(l.pixels, 1, 1, RED)
    writePixel(l.pixels, 2, 1, BLUE)

    applyPatch(l, moveTool(l, 8, 8, { from: p(1, 1), to: p(2, 1), by: p(1, 0) }), 'forward')

    expect([0, 1, 2, 3].map((x) => readPixel(l.pixels, x, 1))).toEqual([0, 0, RED, BLUE])
  })

  it('move: a transparent part pixel keeps the pixel under it', () => {
    const l = celOf(createLayer('a', 'a', 8, 8), 0)
    writePixel(l.pixels, 3, 3, GREEN)
    writePixel(l.pixels, 5, 5, BLUE)

    applyPatch(l, moveTool(l, 8, 8, { from: p(4, 4), to: p(5, 5), by: p(-1, -1) }), 'forward')

    expect(readPixel(l.pixels, 3, 3)).toBe(GREEN)
    expect(readPixel(l.pixels, 4, 4)).toBe(BLUE)
    expect(readPixel(l.pixels, 5, 5)).toBe(0)
  })

  it('move: pixels moved past the edge are lost, corners in any order', () => {
    const l = celOf(createLayer('a', 'a', 8, 8), 0)
    writePixel(l.pixels, 6, 0, RED)
    writePixel(l.pixels, 7, 0, BLUE)

    applyPatch(l, moveTool(l, 8, 8, { from: p(7, 0), to: p(6, 0), by: p(1, 0) }), 'forward')

    const row = Array.from({ length: 8 }, (_, x) => readPixel(l.pixels, x, 0))
    expect(row).toEqual([0, 0, 0, 0, 0, 0, 0, RED])
  })

  it('move: a zero offset gives an empty patch', () => {
    const l = celOf(createLayer('a', 'a', 8, 8), 0)
    writePixel(l.pixels, 1, 1, RED)

    expect(moveTool(l, 8, 8, { from: p(0, 0), to: p(7, 7), by: p(0, 0) }).indices.length).toBe(0)
  })
})
