import type { Rgba } from './color.ts'
import { inBounds, type Rect } from './geometry.ts'
import type { Cel } from './layer.ts'
import { readPixel, TILE, tileIndexOf, writePixel } from './pixel-tiles.ts'

export type Patch = {
  readonly layerId: string
  readonly frame: number
  readonly indices: Uint32Array
  readonly before: Uint32Array
  readonly after: Uint32Array
}

export type PatchBuilder = {
  set(x: number, y: number, c: Rgba): void
  build(): Patch
  tileCount(): number
}

// Per-tile typed arrays: memory scales with the touched tiles, not with the document.
type Chunk = { seen: Uint8Array; before: Uint32Array; after: Uint32Array }
type TileChunk = { key: number; chunk: Chunk }

const CHUNK_PIXELS = TILE * TILE

const createChunk = (): Chunk => ({
  seen: new Uint8Array(CHUNK_PIXELS),
  before: new Uint32Array(CHUNK_PIXELS),
  after: new Uint32Array(CHUNK_PIXELS),
})

const isChanged = (chunk: Chunk, local: number): boolean =>
  chunk.seen[local] === 1 && chunk.before[local] !== chunk.after[local]

// Chunks grouped by tile row (top-down), each group left to right.
const tileRowsOf = (chunks: ReadonlyMap<number, Chunk>, cols: number): TileChunk[][] => {
  const rows = new Map<number, TileChunk[]>()
  const keys = [...chunks.keys()].sort((a, b) => a - b)
  for (const key of keys) {
    const chunk = chunks.get(key)
    if (!chunk) continue
    const row = Math.floor(key / cols)
    rows.set(row, [...(rows.get(row) ?? []), { key, chunk }])
  }
  return [...rows.values()]
}

// Visits changed pixels in ascending document index without sorting the pixels themselves.
const forEachChanged = (
  chunks: ReadonlyMap<number, Chunk>,
  tiles: { cols: number; width: number },
  visit: (index: number, chunk: Chunk, local: number) => void,
): void => {
  const { cols, width } = tiles
  for (const group of tileRowsOf(chunks, cols)) {
    for (let r = 0; r < TILE; r++) {
      for (const { key, chunk } of group) {
        const rowStart = (Math.floor(key / cols) * TILE + r) * width + (key % cols) * TILE
        for (let c = 0; c < TILE; c++) {
          const local = r * TILE + c
          if (isChanged(chunk, local)) visit(rowStart + c, chunk, local)
        }
      }
    }
  }
}

export const createPatchBuilder = (cel: Cel, width: number, height: number): PatchBuilder => {
  const chunks = new Map<number, Chunk>()
  return {
    set(x: number, y: number, c: Rgba): void {
      if (!inBounds(width, height, { x, y })) return
      const key = tileIndexOf(cel.pixels, x, y)
      let chunk = chunks.get(key)
      if (!chunk) {
        chunk = createChunk()
        chunks.set(key, chunk)
      }
      const local = (y % TILE) * TILE + (x % TILE)
      if (chunk.seen[local] === 0) {
        chunk.seen[local] = 1
        chunk.before[local] = readPixel(cel.pixels, x, y)
      }
      chunk.after[local] = c
    },
    build(): Patch {
      let count = 0
      forEachChanged(chunks, cel.pixels, () => {
        count++
      })
      const patch = {
        layerId: cel.layerId,
        frame: cel.frame,
        indices: new Uint32Array(count),
        before: new Uint32Array(count),
        after: new Uint32Array(count),
      }
      let n = 0
      forEachChanged(chunks, cel.pixels, (index, chunk, local) => {
        patch.indices[n] = index
        patch.before[n] = chunk.before[local] ?? 0
        patch.after[n] = chunk.after[local] ?? 0
        n++
      })
      return patch
    },
    tileCount: () => chunks.size,
  }
}

export const applyPatch = (cel: Cel, patch: Patch, direction: 'forward' | 'backward'): void => {
  if (patch.layerId !== cel.layerId) throw new Error('patch layer mismatch')
  if (patch.frame !== cel.frame) throw new Error('patch frame mismatch')
  const values = direction === 'forward' ? patch.after : patch.before
  const { pixels } = cel
  patch.indices.forEach((index, n) => {
    const x = index % pixels.width
    writePixel(pixels, x, (index - x) / pixels.width, values[n] ?? 0)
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
