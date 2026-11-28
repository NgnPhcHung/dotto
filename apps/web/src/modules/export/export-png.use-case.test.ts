import { describe, expect, it } from 'vitest'
import { createLayer, type EditorDocument } from '../editor/editor.public.ts'
import { exportPngBytes } from './export-png.use-case.ts'

const makeDoc = (width: number, height: number): EditorDocument => ({
  width,
  height,
  layers: [createLayer('a', 'Layer 1', width, height)],
  palette: [],
  modifiedAt: '2026-01-01T00:00:00.000Z',
})

describe('exportPngBytes', () => {
  it.each([0, 1.5, 17, Number.NaN])('rejects scale %s', async (scale) => {
    expect((await exportPngBytes(makeDoc(2, 2), scale)).ok).toBe(false)
  })

  it('encodes at a valid scale', async () => {
    const r = await exportPngBytes(makeDoc(2, 2), 3)
    expect(r.ok && new DataView(r.value.buffer).getUint32(16)).toBe(6)
  })
})

describe('size limit', () => {
  it('allows 256 x 16 (4096) and rejects anything past it', async () => {
    expect((await exportPngBytes(makeDoc(256, 1), 16)).ok).toBe(true)
    expect((await exportPngBytes(makeDoc(257, 1), 16)).ok).toBe(false)
  })
})
