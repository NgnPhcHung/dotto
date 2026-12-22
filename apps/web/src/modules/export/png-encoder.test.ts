import { crc32, inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { encodePng, flattenOnto, scalePixels } from './png-encoder.ts'

// 2x2: red, green / blue, transparent
const GOLDEN = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 0, 0, 0, 0])

const parse = (png: Uint8Array): Array<{ type: string; data: Uint8Array; crcOk: boolean }> => {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  const chunks: Array<{ type: string; data: Uint8Array; crcOk: boolean }> = []
  let o = 8
  while (o < png.length) {
    const len = view.getUint32(o)
    const type = String.fromCharCode(...png.subarray(o + 4, o + 8))
    const data = png.subarray(o + 8, o + 8 + len)
    const crcOk = view.getUint32(o + 8 + len) === crc32(png.subarray(o + 4, o + 8 + len))
    chunks.push({ type, data, crcOk })
    o += 12 + len
  }
  return chunks
}

describe('encodePng', () => {
  for (const scale of [1, 3]) {
    it(`encodes the 2x2 golden image at scale ${scale}`, async () => {
      const size = 2 * scale
      const png = await encodePng(scalePixels(GOLDEN, 2, 2, scale), size, size)
      expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
      const chunks = parse(png)
      expect(chunks.map((c) => c.type)).toEqual(['IHDR', 'IDAT', 'IEND'])
      expect(chunks.every((c) => c.crcOk)).toBe(true)
      const [ihdr, idat] = chunks
      const v = new DataView(ihdr?.data.buffer ?? new ArrayBuffer(13), ihdr?.data.byteOffset)
      expect([v.getUint32(0), v.getUint32(4)]).toEqual([size, size])
      expect([...(ihdr?.data.subarray(8) ?? [])]).toEqual([8, 6, 0, 0, 0])
      const expected: number[] = []
      for (let y = 0; y < size; y++) {
        expected.push(0)
        for (let x = 0; x < size; x++) {
          const s = (Math.floor(y / scale) * 2 + Math.floor(x / scale)) * 4
          expected.push(...GOLDEN.subarray(s, s + 4))
        }
      }
      expect([...inflateSync(idat?.data ?? new Uint8Array())]).toEqual(expected)
    })
  }
})

describe('encodePng non-square', () => {
  it('encodes the golden bytes as 4x1', async () => {
    const [ihdr, idat] = parse(await encodePng(GOLDEN, 4, 1))
    const v = new DataView(ihdr?.data.buffer ?? new ArrayBuffer(13), ihdr?.data.byteOffset)
    expect([v.getUint32(0), v.getUint32(4)]).toEqual([4, 1])
    expect([...inflateSync(idat?.data ?? new Uint8Array())]).toEqual([0, ...GOLDEN])
  })
})

describe('flattenOnto', () => {
  const white = { r: 255, g: 255, b: 255 }

  it('gives the background where alpha is 0', () => {
    const out = flattenOnto(new Uint8ClampedArray([9, 8, 7, 0]), { r: 10, g: 20, b: 30 })
    expect([...out]).toEqual([10, 20, 30, 255])
  })

  it('keeps the source where alpha is 255', () => {
    const out = flattenOnto(new Uint8ClampedArray([200, 100, 50, 255]), { r: 10, g: 20, b: 30 })
    expect([...out]).toEqual([200, 100, 50, 255])
  })

  it('blends black at alpha 128 over white', () => {
    const out = flattenOnto(new Uint8ClampedArray([0, 0, 0, 128]), white)
    expect([...out]).toEqual([127, 127, 127, 255])
  })

  it('blends a colored source at alpha 128 over a non-white background', () => {
    const bg = { r: 10, g: 20, b: 200 }
    const a = 128 / 255
    const out = flattenOnto(new Uint8ClampedArray([200, 100, 50, 128]), bg)
    expect([...out]).toEqual([
      Math.round(200 * a + bg.r * (1 - a)),
      Math.round(100 * a + bg.g * (1 - a)),
      Math.round(50 * a + bg.b * (1 - a)),
      255,
    ])
    expect([...out]).toEqual([105, 60, 125, 255])
  })

  it('does not change the input array', () => {
    const input = new Uint8ClampedArray([200, 100, 50, 128])
    const out = flattenOnto(input, white)
    expect(out).not.toBe(input)
    expect([...input]).toEqual([200, 100, 50, 128])
  })
})

describe('scalePixels', () => {
  it('repeats each pixel scale x scale times', () => {
    const out = scalePixels(new Uint8ClampedArray([1, 2, 3, 4, 5, 6, 7, 8]), 2, 1, 2)
    const row = [1, 2, 3, 4, 1, 2, 3, 4, 5, 6, 7, 8, 5, 6, 7, 8]
    expect([...out]).toEqual([...row, ...row])
  })
})
