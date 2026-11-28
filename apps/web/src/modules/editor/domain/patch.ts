import type { Rgba } from './color.ts'
import { inBounds, type Rect } from './geometry.ts'
import { type Layer, readPixel } from './layer.ts'

export type Patch = {
  readonly layerId: string
  readonly indices: Uint32Array
  readonly before: Uint32Array
  readonly after: Uint32Array
}

// A scan of `seen` is O(size); sorting is O(k log k). Pick the cheaper one for k touched pixels.
const touchedAscending = (seen: Uint8Array, touched: readonly number[]): Uint32Array => {
  const isFewTouched = touched.length * Math.log2(seen.length + 1) < seen.length
  if (isFewTouched) return Uint32Array.from(touched).sort()
  const order = new Uint32Array(touched.length)
  let n = 0
  for (let i = 0; i < seen.length; i++) if (seen[i] === 1) order[n++] = i
  return order
}

export type PatchBuilder = { set(x: number, y: number, c: Rgba): void; build(): Patch }

// Pixel-indexed typed arrays: no per-pixel objects, and build() needs no Map copy.
export const createPatchBuilder = (layer: Layer, width: number, height: number): PatchBuilder => {
  const size = width * height
  const seen = new Uint8Array(size)
  const before = new Uint32Array(size)
  const after = new Uint32Array(size)
  const touched: number[] = []
  return {
    set(x: number, y: number, c: Rgba): void {
      if (!inBounds(width, height, { x, y })) return
      const index = y * width + x
      if (seen[index] === 0) {
        seen[index] = 1
        before[index] = readPixel(layer, width, x, y)
        touched.push(index)
      }
      after[index] = c
    },
    build(): Patch {
      const order = touchedAscending(seen, touched)
      let count = 0
      for (const i of order) if (before[i] !== after[i]) count++
      const patch = {
        layerId: layer.id,
        indices: new Uint32Array(count),
        before: new Uint32Array(count),
        after: new Uint32Array(count),
      }
      let n = 0
      for (const i of order) {
        if (before[i] === after[i]) continue
        patch.indices[n] = i
        patch.before[n] = before[i] ?? 0
        patch.after[n] = after[i] ?? 0
        n++
      }
      return patch
    },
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
