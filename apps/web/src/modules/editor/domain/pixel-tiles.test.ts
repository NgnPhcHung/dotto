import { describe, expect, it } from 'vitest'
import {
  clonePixelTiles,
  createPixelTiles,
  fromDense,
  readPixel,
  TILE,
  tileBytes,
  toDense,
  writePixel,
} from './pixel-tiles.ts'

const ONE_TILE_BYTES = TILE * TILE * 4

describe('pixel tiles', () => {
  it('readPixel returns a positive value for high-bit channels', () => {
    const buf = createPixelTiles(1, 1)
    writePixel(buf, 0, 0, 0xff800180)
    expect(readPixel(buf, 0, 0)).toBe(0xff800180)
  })

  it('readPixel of an unpainted tile is transparent', () => {
    expect(readPixel(createPixelTiles(2000, 2000), 1999, 1999)).toBe(0)
  })

  it('writePixel: one pixel on an empty 2000x2000 buffer allocates exactly one tile', () => {
    const buf = createPixelTiles(2000, 2000)
    writePixel(buf, 1500, 700, 0xff0000ff)
    expect(tileBytes(buf)).toBe(ONE_TILE_BYTES)
    expect(buf.tiles.filter((t) => t !== undefined)).toHaveLength(1)
    expect(readPixel(buf, 1500, 700)).toBe(0xff0000ff)
    expect(readPixel(buf, 1501, 700)).toBe(0)
  })

  it('writePixel: transparent on a missing tile allocates nothing', () => {
    const buf = createPixelTiles(200, 200)
    writePixel(buf, 10, 10, 0)
    expect(tileBytes(buf)).toBe(0)
  })

  it('toDense/fromDense round trip every byte across partial edge tiles', () => {
    const bytes = Uint8Array.from({ length: 130 * 70 * 4 }, (_, k) => (k * 13 + 5) % 256)
    expect([...toDense(fromDense(bytes, 130, 70))]).toEqual([...bytes])
  })

  it('fromDense: all-zero tiles are not stored, a tile with alpha-0 color is kept', () => {
    const bytes = new Uint8Array(130 * 70 * 4)
    bytes.set([255, 0, 0, 0], (69 * 130 + 129) * 4)
    const buf = fromDense(bytes, 130, 70)
    expect(tileBytes(buf)).toBe(ONE_TILE_BYTES)
    expect(readPixel(buf, 129, 69)).toBe(0xff000000)
    expect(tileBytes(fromDense(new Uint8Array(130 * 70 * 4), 130, 70))).toBe(0)
  })

  it('clonePixelTiles is independent of the original and keeps unpainted tiles undefined', () => {
    const buf = createPixelTiles(128, 64)
    writePixel(buf, 0, 0, 0xff0000ff)
    const clone = clonePixelTiles(buf)
    writePixel(buf, 0, 0, 0x00ff00ff)
    expect(readPixel(clone, 0, 0)).toBe(0xff0000ff)
    expect(clone.tiles[1]).toBeUndefined()
  })
})
