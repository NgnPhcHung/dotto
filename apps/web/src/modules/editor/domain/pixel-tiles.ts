import type { Rgba } from './color.ts'
import type { Rect } from './geometry.ts'

// Sparse layer storage: a 64x64 RGBA tile exists only once a non-transparent pixel lands in it,
// so memory scales with the painted area, not with the document size.
export const TILE = 64
const TILE_BYTES = TILE * TILE * 4

export type PixelTiles = {
  readonly width: number
  readonly height: number
  readonly cols: number
  readonly tiles: (Uint8ClampedArray | undefined)[]
}

export const createPixelTiles = (width: number, height: number): PixelTiles => {
  const cols = Math.ceil(width / TILE)
  const rows = Math.ceil(height / TILE)
  return {
    width,
    height,
    cols,
    tiles: new Array<Uint8ClampedArray | undefined>(cols * rows).fill(undefined),
  }
}

export const tileIndexOf = (buf: PixelTiles, x: number, y: number): number =>
  Math.floor(y / TILE) * buf.cols + Math.floor(x / TILE)

const offsetInTile = (x: number, y: number): number => ((y % TILE) * TILE + (x % TILE)) * 4

// The part of tile `index` that lies inside the document.
const tileArea = (buf: PixelTiles, index: number): Rect => {
  const x = (index % buf.cols) * TILE
  const y = Math.floor(index / buf.cols) * TILE
  return { x, y, w: Math.min(TILE, buf.width - x), h: Math.min(TILE, buf.height - y) }
}

export const readPixel = (buf: PixelTiles, x: number, y: number): Rgba => {
  const tile = buf.tiles[tileIndexOf(buf, x, y)]
  if (!tile) return 0
  const o = offsetInTile(x, y)
  return (
    (((tile[o] ?? 0) << 24) |
      ((tile[o + 1] ?? 0) << 16) |
      ((tile[o + 2] ?? 0) << 8) |
      (tile[o + 3] ?? 0)) >>>
    0
  )
}

export const writePixel = (buf: PixelTiles, x: number, y: number, c: Rgba): void => {
  const index = tileIndexOf(buf, x, y)
  let tile = buf.tiles[index]
  if (!tile) {
    if (c === 0) return
    tile = new Uint8ClampedArray(TILE_BYTES)
    buf.tiles[index] = tile
  }
  const o = offsetInTile(x, y)
  tile[o] = c >>> 24
  tile[o + 1] = (c >>> 16) & 0xff
  tile[o + 2] = (c >>> 8) & 0xff
  tile[o + 3] = c & 0xff
}

// Copies painted tiles; unpainted ones stay undefined.
export const clonePixelTiles = (buf: PixelTiles): PixelTiles => ({
  ...buf,
  tiles: buf.tiles.map((tile) => tile?.slice()),
})

export const tileBytes = (buf: PixelTiles): number =>
  buf.tiles.reduce((sum, tile) => sum + (tile?.byteLength ?? 0), 0)

// -- Dense conversion (file format only) --

// Rows y0 .. y0+rows-1 only, so a caller can stream a big layer in bands.
export const toDense = (
  buf: PixelTiles,
  y0 = 0,
  rows = buf.height - y0,
): Uint8ClampedArray<ArrayBuffer> => {
  const out = new Uint8ClampedArray(buf.width * rows * 4)
  buf.tiles.forEach((tile, index) => {
    if (!tile) return
    const area = tileArea(buf, index)
    const end = Math.min(area.y + area.h, y0 + rows)
    for (let y = Math.max(area.y, y0); y < end; y++) {
      const src = (y - area.y) * TILE * 4
      out.set(tile.subarray(src, src + area.w * 4), ((y - y0) * buf.width + area.x) * 4)
    }
  })
  return out
}

// All-zero tiles are not stored, so an erased layer loads back with no tiles.
export const fromDense = (bytes: Uint8Array, width: number, height: number): PixelTiles => {
  const buf = createPixelTiles(width, height)
  for (let index = 0; index < buf.tiles.length; index++) {
    const area = tileArea(buf, index)
    let tile: Uint8ClampedArray | undefined
    for (let row = 0; row < area.h; row++) {
      const start = ((area.y + row) * width + area.x) * 4
      const src = bytes.subarray(start, start + area.w * 4)
      if (!tile && src.every((v) => v === 0)) continue
      tile ??= new Uint8ClampedArray(TILE_BYTES)
      tile.set(src, row * TILE * 4)
    }
    buf.tiles[index] = tile
  }
  return buf
}
