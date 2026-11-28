import type { Rgba } from './color.ts'
import { inBounds, type Rect } from './geometry.ts'
import { type Layer, readPixel } from './layer.ts'

export type Patch = {
  readonly layerId: string
  readonly indices: Uint32Array
  readonly before: Uint32Array
  readonly after: Uint32Array
}

const fromEntries = (layerId: string, entries: Map<number, [Rgba, Rgba]>): Patch => {
  const kept = [...entries].filter(([, [b, a]]) => b !== a).sort(([i], [j]) => i - j)
  return {
    layerId,
    indices: Uint32Array.from(kept, ([i]) => i),
    before: Uint32Array.from(kept, ([, [b]]) => b),
    after: Uint32Array.from(kept, ([, [, a]]) => a),
  }
}

export type PatchBuilder = { set(x: number, y: number, c: Rgba): void; build(): Patch }

export const createPatchBuilder = (layer: Layer, width: number, height: number): PatchBuilder => {
  const entries = new Map<number, [Rgba, Rgba]>()
  return {
    set(x: number, y: number, c: Rgba): void {
      if (!inBounds(width, height, { x, y })) return
      const index = y * width + x
      const first = entries.get(index)
      entries.set(index, [first ? first[0] : readPixel(layer, width, x, y), c >>> 0])
    },
    build: (): Patch => fromEntries(layer.id, entries),
  }
}

export const applyPatch = (layer: Layer, patch: Patch, direction: 'forward' | 'backward'): void => {
  if (patch.layerId !== layer.id) throw new Error('patch layer mismatch')
  const values = direction === 'forward' ? patch.after : patch.before
  const p = layer.pixels
  patch.indices.forEach((index, n) => {
    const c = values[n] ?? 0
    const o = index * 4
    p[o] = c >>> 24
    p[o + 1] = (c >>> 16) & 0xff
    p[o + 2] = (c >>> 8) & 0xff
    p[o + 3] = c & 0xff
  })
}

export const mergePatches = (a: Patch, b: Patch): Patch => {
  if (a.layerId !== b.layerId) throw new Error('patch layer mismatch')
  const entries = new Map<number, [Rgba, Rgba]>()
  a.indices.forEach((i, n) => {
    entries.set(i, [a.before[n] ?? 0, a.after[n] ?? 0])
  })
  b.indices.forEach((i, n) => {
    const prev = entries.get(i)
    entries.set(i, [prev ? prev[0] : (b.before[n] ?? 0), b.after[n] ?? 0])
  })
  return fromEntries(a.layerId, entries)
}

export const patchBounds = (patch: Patch, width: number): Rect | undefined => {
  if (patch.indices.length === 0) return undefined
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = -1
  let maxY = -1
  for (const i of patch.indices) {
    const x = i % width
    const y = Math.floor(i / width)
    minX = Math.min(minX, x)
    maxX = Math.max(maxX, x)
    minY = Math.min(minY, y)
    maxY = Math.max(maxY, y)
  }
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 }
}
