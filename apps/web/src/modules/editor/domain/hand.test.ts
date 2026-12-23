import type { Op } from '@dotto/contract'
import { describe, expect, it } from 'vitest'
import { handDelays, handPath } from './hand.ts'

const SIZE = { width: 32, height: 32 }
const INK = { layer: 'a', color: '#000000' }
const at = (x: number, y: number): number => y * SIZE.width + x
const NONE = new Uint32Array(0)

const area = (w: number, h: number, size = SIZE): Uint32Array =>
  Uint32Array.from({ length: w * h }, (_, i) => Math.floor(i / w) * size.width + (i % w))

describe('handPath', () => {
  it.each([
    ['up', { x: 1, y: 3 }, { x: 1, y: 1 }, [at(1, 3), at(1, 2), at(1, 1)]],
    ['to the right', { x: 1, y: 1 }, { x: 3, y: 1 }, [at(1, 1), at(2, 1), at(3, 1)]],
    ['of one pixel', { x: 1, y: 1 }, { x: 1, y: 1 }, [at(1, 1)]],
  ])('draws a line %s from its start to its end', (_, from, to, expected) => {
    expect([...handPath({ op: 'line', ...INK, from, to }, NONE, SIZE).indices]).toEqual(expected)
  })

  it('keeps the order of the points of a pixels op', () => {
    const points = [
      { x: 5, y: 0 },
      { x: 1, y: 2 },
      { x: 5, y: 0 },
    ]
    expect([...handPath({ op: 'pixels', ...INK, points }, NONE, SIZE).indices]).toEqual([
      5,
      at(1, 2),
      5,
    ])
  })

  it('draws a box outline as one stroke around the edge', () => {
    const op: Op = { op: 'rect', ...INK, from: { x: 3, y: 3 }, to: { x: 1, y: 1 }, filled: false }
    expect([...handPath(op, NONE, SIZE).indices]).toEqual([
      at(1, 1),
      at(2, 1),
      at(3, 1),
      at(3, 2),
      at(3, 3),
      at(2, 3),
      at(1, 3),
      at(1, 2),
    ])
  })

  it.each([
    [{ width: 32, height: 32 }, 20, 12],
    [{ width: 5, height: 40 }, 5, 40],
    [{ width: 1, height: 1 }, 1, 1],
    [{ width: 2000, height: 3 }, 2000, 3],
  ])('sweeps every pixel of an area in %o once', (size, w, h) => {
    const changed = area(w, h, size)
    const { indices } = handPath({ op: 'fill', ...INK, at: { x: 0, y: 0 } }, changed, size)
    expect([...indices].sort((a, b) => a - b)).toEqual([...changed])
  })

  it('sweeps an area back and forth, not row by row', () => {
    const { indices, brush } = handPath(
      { op: 'fill', ...INK, at: { x: 0, y: 0 } },
      area(16, 16),
      SIZE,
    )
    const jumps = [...indices].slice(1).filter((index, n) => {
      const before = indices[n] ?? 0
      return Math.hypot((index % 32) - (before % 32), (index >> 5) - (before >> 5)) > brush * 1.5
    })
    expect(jumps).toHaveLength(0)
    expect([...indices].slice(0, 16)).not.toEqual([...area(16, 1)])
  })
})

describe('handDelays', () => {
  it('starts at 0 and slows down at both ends of a stroke', () => {
    const delays = handDelays(area(10, 1), 1, SIZE)
    expect(delays[0]).toBe(0)
    expect(delays[5]).toBeCloseTo(1000 / (0.8 * 32))
    expect(delays[1]).toBeGreaterThan(delays[5] ?? 0)
    expect(delays[9]).toBeGreaterThan(delays[5] ?? 0)
  })

  it('slows down at a corner', () => {
    const corner = Uint32Array.of(
      at(0, 0),
      at(1, 0),
      at(2, 0),
      at(3, 0),
      at(3, 1),
      at(3, 2),
      at(3, 3),
    )
    const delays = handDelays(corner, 1, SIZE)
    expect(delays[3]).toBeGreaterThan(2 * (handDelays(area(7, 1), 1, SIZE)[3] ?? 0))
  })

  it('adds a pen lift between marks that do not touch', () => {
    const delays = handDelays(Uint32Array.of(at(0, 0), at(20, 0)), 1, SIZE)
    expect(delays[1]).toBeGreaterThan(60)
  })

  it('takes the same time for the same picture on a bigger canvas', () => {
    const total = (d: Float32Array): number => d.reduce((sum, ms) => sum + ms, 0)
    const small = total(handDelays(area(16, 1), 1, SIZE))
    const big = total(
      handDelays(area(160, 1, { width: 320, height: 320 }), 1, { width: 320, height: 320 }),
    )
    expect(big / small).toBeGreaterThan(0.8)
    expect(big / small).toBeLessThan(1.2)
  })
})
