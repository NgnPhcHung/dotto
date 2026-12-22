const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

const crc32 = (bytes: Uint8Array): number => {
  let c = 0xffffffff
  for (const b of bytes) c = (CRC_TABLE[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

const chunk = (type: string, data: Uint8Array): Uint8Array => {
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
  out.set(data, 8)
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)))
  return out
}

const deflate = async (data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> => {
  const stream = new Blob([data]).stream().pipeThrough(new CompressionStream('deflate'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

/** Opaque color; channels are whole numbers 0..255, values outside are clamped. */
export type RgbColor = { r: number; g: number; b: number }

/**
 * Composites RGBA pixels over an opaque color with straight-alpha blending.
 * Returns a new array where every pixel has alpha 255.
 */
export const flattenOnto = (rgba: Uint8ClampedArray, background: RgbColor): Uint8ClampedArray => {
  const out = new Uint8ClampedArray(rgba.length)
  for (let i = 0; i < rgba.length; i += 4) {
    const a = (rgba[i + 3] ?? 0) / 255
    out[i] = Math.round((rgba[i] ?? 0) * a + background.r * (1 - a))
    out[i + 1] = Math.round((rgba[i + 1] ?? 0) * a + background.g * (1 - a))
    out[i + 2] = Math.round((rgba[i + 2] ?? 0) * a + background.b * (1 - a))
    out[i + 3] = 255
  }
  return out
}

export const scalePixels = (
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  scale: number,
): Uint8ClampedArray => {
  if (scale === 1) return rgba // no caller writes to the result, so skip the copy
  const out = new Uint8ClampedArray(width * scale * height * scale * 4)
  const w = width * scale
  const rowLen = w * 4
  for (let sy = 0; sy < height; sy++) {
    const first = sy * scale * rowLen
    for (let sx = 0; sx < width; sx++) {
      const s = (sy * width + sx) * 4
      for (let k = 0; k < scale; k++) {
        const d = first + (sx * scale + k) * 4
        for (let c = 0; c < 4; c++) out[d + c] = rgba[s + c] ?? 0
      }
    }
    for (let k = 1; k < scale; k++) out.copyWithin(first + k * rowLen, first, first + rowLen)
  }
  return out
}

export const encodePng = async (
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): Promise<Uint8Array<ArrayBuffer>> => {
  const ihdr = new Uint8Array(13)
  const view = new DataView(ihdr.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  ihdr[8] = 8
  ihdr[9] = 6
  const stride = width * 4
  const raw = new Uint8Array(height * (stride + 1))
  for (let y = 0; y < height; y++) {
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1)
  }
  const parts = [
    Uint8Array.from(SIGNATURE),
    chunk('IHDR', ihdr),
    chunk('IDAT', await deflate(raw)),
    chunk('IEND', new Uint8Array(0)),
  ]
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let offset = 0
  for (const p of parts) {
    out.set(p, offset)
    offset += p.length
  }
  return out
}
