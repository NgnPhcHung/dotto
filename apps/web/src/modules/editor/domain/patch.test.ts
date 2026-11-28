import { describe, expect, it } from 'vitest'
import { createLayer } from './layer.ts'
import { applyPatch, createPatchBuilder, mergePatches, patchBounds } from './patch.ts'

describe('patch', () => {
  it('skips out-of-bounds points', () => {
    const layer = createLayer('a', 'A', 4, 4)
    const b = createPatchBuilder(layer, 4, 4)
    b.set(-1, 0, 1)
    b.set(4, 0, 1)
    expect(b.build().indices.length).toBe(0)
  })

  it('keeps the first before and last after, drops unchanged', () => {
    const layer = createLayer('a', 'A', 4, 4)
    const b = createPatchBuilder(layer, 4, 4)
    b.set(1, 1, 0x11111111)
    b.set(1, 1, 0x22222222)
    b.set(2, 2, 0)
    const p = b.build()
    expect([...p.indices]).toEqual([5])
    expect([...p.before]).toEqual([0])
    expect([...p.after]).toEqual([0x22222222])
  })

  it('forward then backward restores exact bytes', () => {
    const layer = createLayer('a', 'A', 4, 4)
    const original = layer.pixels.slice()
    const b = createPatchBuilder(layer, 4, 4)
    b.set(0, 0, 0xff0000ff)
    b.set(3, 3, 0x00ff00ff)
    const p = b.build()
    applyPatch(layer, p, 'forward')
    expect(layer.pixels[0]).toBe(0xff)
    expect(layer.pixels).not.toEqual(original)
    applyPatch(layer, p, 'backward')
    expect(layer.pixels).toEqual(original)
  })

  it('merge keeps a.before and b.after on overlap', () => {
    const a = {
      layerId: 'a',
      indices: Uint32Array.of(1, 2),
      before: Uint32Array.of(10, 20),
      after: Uint32Array.of(11, 21),
    }
    const b = {
      layerId: 'a',
      indices: Uint32Array.of(2, 3),
      before: Uint32Array.of(21, 30),
      after: Uint32Array.of(22, 31),
    }
    const m = mergePatches(a, b)
    const byIndex = new Map([...m.indices].map((i, n) => [i, [m.before[n], m.after[n]]]))
    expect(byIndex.get(1)).toEqual([10, 11])
    expect(byIndex.get(2)).toEqual([20, 22])
    expect(byIndex.get(3)).toEqual([30, 31])
  })

  it('computes bounds', () => {
    const p = {
      layerId: 'a',
      indices: Uint32Array.of(1 * 8 + 1, 2 * 8 + 3),
      before: Uint32Array.of(0, 0),
      after: Uint32Array.of(1, 1),
    }
    expect(patchBounds(p, 8)).toEqual({ x: 1, y: 1, w: 3, h: 2 })
  })

  it('has no bounds when empty', () => {
    const empty = {
      layerId: 'a',
      indices: new Uint32Array(0),
      before: new Uint32Array(0),
      after: new Uint32Array(0),
    }
    expect(patchBounds(empty, 8)).toBeUndefined()
  })

  it('painting the same opaque high-red color gives an empty patch', () => {
    const layer = createLayer('a', 'A', 2, 1)
    layer.pixels.set([0xff, 0x00, 0x00, 0xff])
    const b = createPatchBuilder(layer, 2, 1)
    b.set(0, 0, 0xff0000ff)
    expect(b.build().indices.length).toBe(0)
  })

  it('builder ignores non-integer points', () => {
    const b = createPatchBuilder(createLayer('a', 'A', 4, 4), 4, 4)
    b.set(1.5, 0, 1)
    expect(b.build().indices.length).toBe(0)
  })

  it('merge drops an index b reverts to a.before', () => {
    const a = {
      layerId: 'a',
      indices: Uint32Array.of(1),
      before: Uint32Array.of(10),
      after: Uint32Array.of(11),
    }
    const b = {
      layerId: 'a',
      indices: Uint32Array.of(1),
      before: Uint32Array.of(11),
      after: Uint32Array.of(10),
    }
    expect(mergePatches(a, b).indices.length).toBe(0)
  })

  it('applyPatch throws on layer mismatch', () => {
    const p = {
      layerId: 'x',
      indices: new Uint32Array(0),
      before: new Uint32Array(0),
      after: new Uint32Array(0),
    }
    expect(() => applyPatch(createLayer('a', 'A', 1, 1), p, 'forward')).toThrow()
  })

  it('mergePatches throws on layer mismatch', () => {
    const p = {
      layerId: 'x',
      indices: new Uint32Array(0),
      before: new Uint32Array(0),
      after: new Uint32Array(0),
    }
    expect(() => mergePatches(p, { ...p, layerId: 'y' })).toThrow()
  })

  it('keeps the original before when the layer changes between sets', () => {
    const layer = createLayer('a', 'A', 2, 1)
    const b = createPatchBuilder(layer, 2, 1)
    b.set(0, 0, 0xff0000ff)
    applyPatch(layer, b.build(), 'forward')
    b.set(0, 0, 0x0000ffff)
    const p = b.build()
    expect([...p.before]).toEqual([0])
    expect([...p.after]).toEqual([0x0000ffff])
  })

  it('treats the signed form of an opaque color as unchanged', () => {
    const layer = createLayer('a', 'A', 2, 1)
    layer.pixels.set([0xff, 0x00, 0x00, 0xff])
    const b = createPatchBuilder(layer, 2, 1)
    b.set(0, 0, -16776961)
    expect(b.build().indices.length).toBe(0)
  })
})
