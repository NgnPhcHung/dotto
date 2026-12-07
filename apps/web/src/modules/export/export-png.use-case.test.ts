import { describe, expect, it, vi } from 'vitest'
import { createLayer, type EditorDocument, writePixel } from '../editor/editor.public.ts'
import { exportPngBytes, exportSpriteSheetBytes } from './export-png.use-case.ts'
import * as encoder from './png-encoder.ts'

vi.mock('./png-encoder.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('./png-encoder.ts')>()
  return { ...real, encodePng: vi.fn(real.encodePng) }
})

const makeDoc = (width: number, height: number, frames = 1): EditorDocument => ({
  width,
  height,
  layers: [createLayer('a', 'Layer 1', width, height, frames)],
  palette: [],
  fps: 8,
  modifiedAt: '2026-01-01T00:00:00.000Z',
})

const widthOf = (bytes: Uint8Array<ArrayBuffer>): number => new DataView(bytes.buffer).getUint32(16)
const heightOf = (bytes: Uint8Array<ArrayBuffer>): number =>
  new DataView(bytes.buffer).getUint32(20)

describe('exportPngBytes', () => {
  it.each([0, 1.5, 17, Number.NaN])('rejects scale %s', async (scale) => {
    expect((await exportPngBytes(makeDoc(2, 2), scale, 0)).ok).toBe(false)
  })

  it('encodes at a valid scale', async () => {
    const r = await exportPngBytes(makeDoc(2, 2), 3, 0)
    expect(r.ok && widthOf(r.value)).toBe(6)
  })

  it('exports only the requested frame', async () => {
    const doc = makeDoc(2, 2, 2)
    const cel = doc.layers[0]?.cels[1]
    if (!cel) throw new Error('no cel')
    writePixel(cel, 1, 0, 0xff0000ff)
    const encode = vi.mocked(encoder.encodePng)
    encode.mockClear()
    await exportPngBytes(doc, 1, 1)
    await exportPngBytes(doc, 1, 0)
    expect(encode.mock.calls[0]?.[0][3]).toBe(0)
    expect(encode.mock.calls[0]?.[0][7]).toBe(255)
    expect(encode.mock.calls[1]?.[0][7]).toBe(0)
  })
})

describe('size limit', () => {
  it('allows 256 x 16 (4096) and rejects anything past it', async () => {
    expect((await exportPngBytes(makeDoc(256, 1), 16, 0)).ok).toBe(true)
    expect((await exportPngBytes(makeDoc(257, 1), 16, 0)).ok).toBe(false)
  })
})

describe('exportSpriteSheetBytes', () => {
  it('sizes 5 frames of 32x32 at scale 2 as 192x128', async () => {
    const r = await exportSpriteSheetBytes(makeDoc(32, 32, 5), 2)
    expect(r.ok && [widthOf(r.value), heightOf(r.value)]).toEqual([192, 128])
  })

  it('puts a pixel of frame 3 at column 0, row 1 and leaves empty cells transparent', async () => {
    const doc = makeDoc(2, 2, 5)
    const cel = doc.layers[0]?.cels[3]
    if (!cel) throw new Error('no cel')
    writePixel(cel, 1, 0, 0xff0000ff)
    const encode = vi.mocked(encoder.encodePng)
    encode.mockClear()
    await exportSpriteSheetBytes(doc, 1)
    const [pixels, w] = encode.mock.calls[0] ?? []
    expect(w).toBe(6)
    const alphaAt = (x: number, y: number): number | undefined => pixels?.[(y * 6 + x) * 4 + 3]
    expect(alphaAt(1, 2)).toBe(255)
    expect(alphaAt(0, 2)).toBe(0)
    expect(alphaAt(5, 3)).toBe(0)
    expect(alphaAt(5, 0)).toBe(0)
    expect(alphaAt(3, 2)).toBe(0)
  })

  it('returns the size error and encodes nothing when the sheet is too big', async () => {
    const encode = vi.mocked(encoder.encodePng)
    encode.mockClear()
    const r = await exportSpriteSheetBytes(makeDoc(1000, 10, 5), 2)
    expect(!r.ok && r.error).toContain('6000x40')
    expect(!r.ok && r.error).toContain('4096')
    expect(!r.ok && r.error).toContain('Use a smaller scale or fewer frames.')
    expect(encode).not.toHaveBeenCalled()
  })
})
