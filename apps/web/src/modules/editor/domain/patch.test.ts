import { describe, expect, it } from 'vitest'
import { celOf, createLayer } from './layer.ts'
import { applyPatch, createPatchBuilder, patchBounds } from './patch.ts'
import { readPixel, toDense, writePixel } from './pixel-tiles.ts'

describe('patch', () => {
  it('skips out-of-bounds points', () => {
    const layer = celOf(createLayer('a', 'A', 4, 4), 0)
    const b = createPatchBuilder(layer, 4, 4)
    b.set(-1, 0, 1)
    b.set(4, 0, 1)
    expect(b.build().indices.length).toBe(0)
  })

  it('keeps the first before and last after, drops unchanged', () => {
    const layer = celOf(createLayer('a', 'A', 4, 4), 0)
    const b = createPatchBuilder(layer, 4, 4)
    b.set(1, 1, 0x11111111)
    b.set(1, 1, 0x22222222)
    b.set(2, 2, 0)
    const p = b.build()
    expect([...p.indices]).toEqual([5])
    expect([...p.before]).toEqual([0])
    expect([...p.after]).toEqual([0x22222222])
  })

  it('sorts indices ascending with aligned values when most pixels are touched', () => {
    const layer = celOf(createLayer('a', 'A', 4, 4), 0)
    writePixel(layer.pixels, 3, 1, 0x00000007)
    const b = createPatchBuilder(layer, 4, 4)
    for (let i = 15; i >= 1; i--) b.set(i % 4, (i - (i % 4)) / 4, i)
    const p = b.build()
    expect([...p.indices]).toEqual([1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14, 15])
    expect([...p.before]).toEqual(Array(14).fill(0))
    expect([...p.after]).toEqual([1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14, 15])
  })

  it('sorts indices ascending with aligned values when few pixels are touched', () => {
    const layer = celOf(createLayer('a', 'A', 4, 4), 0)
    const b = createPatchBuilder(layer, 4, 4)
    b.set(2, 3, 0x11111111)
    b.set(1, 0, 0x22222222)
    const p = b.build()
    expect([...p.indices]).toEqual([1, 14])
    expect([...p.before]).toEqual([0, 0])
    expect([...p.after]).toEqual([0x22222222, 0x11111111])
  })

  it('forward then backward restores exact bytes', () => {
    const layer = celOf(createLayer('a', 'A', 4, 4), 0)
    const original = toDense(layer.pixels)
    const b = createPatchBuilder(layer, 4, 4)
    b.set(0, 0, 0xff0000ff)
    b.set(3, 3, 0x00ff00ff)
    const p = b.build()
    applyPatch(layer, p, 'forward')
    expect(readPixel(layer.pixels, 0, 0)).toBe(0xff0000ff)
    expect(toDense(layer.pixels)).not.toEqual(original)
    applyPatch(layer, p, 'backward')
    expect(toDense(layer.pixels)).toEqual(original)
  })

  it('computes bounds', () => {
    const p = {
      layerId: 'a',
      frame: 0,
      indices: Uint32Array.of(1 * 8 + 1, 2 * 8 + 3),
      before: Uint32Array.of(0, 0),
      after: Uint32Array.of(1, 1),
    }
    expect(patchBounds(p, 8)).toEqual({ x: 1, y: 1, w: 3, h: 2 })
  })

  it('has no bounds when empty', () => {
    const empty = {
      layerId: 'a',
      frame: 0,
      indices: new Uint32Array(0),
      before: new Uint32Array(0),
      after: new Uint32Array(0),
    }
    expect(patchBounds(empty, 8)).toBeUndefined()
  })

  it('painting the same opaque high-red color gives an empty patch', () => {
    const layer = celOf(createLayer('a', 'A', 2, 1), 0)
    writePixel(layer.pixels, 0, 0, 0xff0000ff)
    const b = createPatchBuilder(layer, 2, 1)
    b.set(0, 0, 0xff0000ff)
    expect(b.build().indices.length).toBe(0)
  })

  it('builder ignores non-integer points', () => {
    const b = createPatchBuilder(celOf(createLayer('a', 'A', 4, 4), 0), 4, 4)
    b.set(1.5, 0, 1)
    expect(b.build().indices.length).toBe(0)
  })

  it('applyPatch throws on layer mismatch', () => {
    const p = {
      layerId: 'x',
      frame: 0,
      indices: new Uint32Array(0),
      before: new Uint32Array(0),
      after: new Uint32Array(0),
    }
    expect(() => applyPatch(celOf(createLayer('a', 'A', 1, 1), 0), p, 'forward')).toThrow()
  })

  it('applyPatch: given a patch built for another frame, throws and writes nothing', () => {
    const layer = createLayer('a', 'A', 2, 1, 2)
    const b = createPatchBuilder(celOf(layer, 0), 2, 1)
    b.set(0, 0, 0xff0000ff)
    const p = b.build()

    expect(p.frame).toBe(0)
    expect(() => applyPatch(celOf(layer, 1), p, 'forward')).toThrow('patch frame mismatch')
    expect(readPixel(celOf(layer, 1).pixels, 0, 0)).toBe(0)
  })

  it('keeps the original before when the layer changes between sets', () => {
    const layer = celOf(createLayer('a', 'A', 2, 1), 0)
    const b = createPatchBuilder(layer, 2, 1)
    b.set(0, 0, 0xff0000ff)
    applyPatch(layer, b.build(), 'forward')
    b.set(0, 0, 0x0000ffff)
    const p = b.build()
    expect([...p.before]).toEqual([0])
    expect([...p.after]).toEqual([0x0000ffff])
  })

  it('treats the signed form of an opaque color as unchanged', () => {
    const layer = celOf(createLayer('a', 'A', 2, 1), 0)
    writePixel(layer.pixels, 0, 0, 0xff0000ff)
    const b = createPatchBuilder(layer, 2, 1)
    b.set(0, 0, -16776961)
    expect(b.build().indices.length).toBe(0)
  })

  it('one pixel on an empty 2000x2000 layer allocates one tile in the builder and the layer', () => {
    const layer = celOf(createLayer('a', 'A', 2000, 2000), 0)
    const b = createPatchBuilder(layer, 2000, 2000)
    b.set(1999, 1999, 0xff0000ff)
    expect(b.tileCount()).toBe(1)
    applyPatch(layer, b.build(), 'forward')
    expect(layer.pixels.tiles.filter((t) => t !== undefined)).toHaveLength(1)
  })

  it('builds indices in ascending document order across tiles', () => {
    const layer = celOf(createLayer('a', 'A', 200, 200), 0)
    const b = createPatchBuilder(layer, 200, 200)
    b.set(0, 64, 4)
    b.set(130, 0, 3)
    b.set(5, 1, 2)
    b.set(70, 0, 1)
    const p = b.build()
    expect([...p.indices]).toEqual([70, 130, 205, 12_800])
    expect([...p.after]).toEqual([1, 3, 2, 4])
  })

  it('erasing an unpainted pixel gives an empty patch and allocates no tile', () => {
    const layer = celOf(createLayer('a', 'A', 200, 200), 0)
    const b = createPatchBuilder(layer, 200, 200)
    b.set(150, 150, 0)
    expect(b.build().indices.length).toBe(0)
    expect(layer.pixels.tiles.every((t) => t === undefined)).toBe(true)
  })
})
