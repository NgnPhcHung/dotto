import { DocumentV1Schema, LIMITS } from '@pixel-drawer/contract'
import { describe, expect, it } from 'vitest'
import {
  type EditorDocument,
  fromDense,
  tileBytes,
  toDense,
  writePixel,
} from '../../editor/editor.public.ts'
import { fromDocumentV1, parseDocumentText, toDocumentV1 } from './document.mapper.ts'

const doc = (): EditorDocument => ({
  width: 16,
  height: 16,
  modifiedAt: '2026-11-28T10:00:00.000Z',
  palette: ['#ff0000ff', '#00ff0080'],
  layers: ['a', 'b', 'c'].map((id, i) => ({
    id,
    name: `Layer ${id}`,
    visible: i !== 1,
    pixels: fromDense(
      Uint8Array.from({ length: 1024 }, (_, k) => (k * 7 + i * 31) % 256),
      16,
      16,
    ),
  })),
})

const withData = async (data: string) => {
  const v1 = await toDocumentV1(doc())
  return { ...v1, layers: [{ id: 'a', name: 'Layer a', visible: true, data }] }
}

const deflateB64 = async (bytes: Uint8Array<ArrayBuffer>) => {
  const buf = await new Response(
    new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw')),
  ).arrayBuffer()
  return btoa(String.fromCharCode(...new Uint8Array(buf)))
}

const wrong = 'Layer "Layer a" has wrong pixel data.'

describe('document mapper', () => {
  it('round trips every byte', async () => {
    const r = await fromDocumentV1(await toDocumentV1(doc()))
    expect(r).toEqual({ ok: true, value: doc() })
  })
  it('lowercases and dedupes the palette', async () => {
    const v1 = { ...(await toDocumentV1(doc())), palette: ['#FF0000', '#ff0000', '#00FF00'] }
    const r = await fromDocumentV1(v1)
    expect(r.ok && r.value.palette).toEqual(['#ff0000ff', '#00ff00ff'])
  })
  it('normalises palette colors to #rrggbbaa', async () => {
    const v1 = { ...(await toDocumentV1(doc())), palette: ['#FF0000', '#ff0000ff', '#00ff00'] }
    const r = await fromDocumentV1(v1)
    expect(r.ok && r.value.palette).toEqual(['#ff0000ff', '#00ff00ff'])
  })
  it('rejects a newer version', async () => {
    const r = await fromDocumentV1({ version: 2 })
    expect(r).toEqual({
      ok: false,
      error: 'This file was made by a newer Pixel Drawer. Please update the app.',
    })
  })
  it('rejects broken JSON', async () => {
    expect(await parseDocumentText('{nope')).toEqual({
      ok: false,
      error: 'This file is not valid JSON.',
    })
  })
  it('rejects text over the limit and names the limit from LIMITS', async () => {
    const r = await parseDocumentText(' '.repeat(LIMITS.maxFileBytes + 1))
    expect(r).toEqual({
      ok: false,
      error: `This file is too large (the limit is ${LIMITS.maxFileBytes / 1_000_000} MB).`,
    })
  })
  it('reports the schema path', async () => {
    const r = await fromDocumentV1({ ...(await toDocumentV1(doc())), width: 0 })
    expect(!r.ok && r.error.startsWith('width: ')).toBe(true)
  })
  it('has no leading colon for a root error', async () => {
    const r = await parseDocumentText('null')
    expect(!r.ok && r.error.startsWith(':')).toBe(false)
  })
  it('rejects a string version and names it', async () => {
    const r = await fromDocumentV1({ ...(await toDocumentV1(doc())), version: '2' })
    expect(!r.ok && r.error).toContain('version')
  })
  it('rejects a wrong byte length', async () => {
    const r = await fromDocumentV1(await withData(await deflateB64(new Uint8Array(10))))
    expect(r).toEqual({ ok: false, error: wrong })
  })
  it('rejects bad base64 and garbage deflate without throwing', async () => {
    expect(await fromDocumentV1(await withData('AAAA'))).toEqual({ ok: false, error: wrong })
    expect(await fromDocumentV1(await withData('/////w=='))).toEqual({ ok: false, error: wrong })
  })
  it('rejects a deflate bomb', async () => {
    const data = await deflateB64(new Uint8Array(10_000_000))
    expect(await fromDocumentV1(await withData(data))).toEqual({ ok: false, error: wrong })
  })
  it('loads a V1 file written as one dense deflated buffer with identical pixels', async () => {
    const bytes = Uint8Array.from({ length: 130 * 70 * 4 }, (_, k) => (k % 300 < 150 ? 0 : k % 251))
    const v1 = {
      ...(await toDocumentV1(doc())),
      width: 130,
      height: 70,
      layers: [{ id: 'a', name: 'Layer a', visible: true, data: await deflateB64(bytes) }],
    }
    const r = await fromDocumentV1(v1)
    const layer = r.ok ? r.value.layers[0] : undefined
    if (!layer) throw new Error('not loaded')
    expect([...toDense(layer.pixels)]).toEqual([...bytes])
  })
  it('loads an erased layer with no stored tiles', async () => {
    const erased = doc()
    const pixels = erased.layers[0]?.pixels
    if (!pixels) throw new Error('no layer')
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) writePixel(pixels, x, y, 0)
    expect(tileBytes(pixels)).toBeGreaterThan(0)
    const r = await fromDocumentV1(await toDocumentV1(erased))
    if (!r.ok) throw new Error(r.error)
    expect(r.value.layers.map((l) => tileBytes(l.pixels))).toEqual([0, 16_384, 16_384])
  })
  it('saves the layers as they were when the save started, not edits made during it', async () => {
    const source = doc()
    const twoLayers = { ...source, layers: source.layers.slice(0, 2) }
    const before = twoLayers.layers.map((l) => [...toDense(l.pixels)])
    const saving = toDocumentV1(twoLayers)
    for (const l of twoLayers.layers) writePixel(l.pixels, 0, 0, 0x12345678)
    const r = await fromDocumentV1(await saving)
    if (!r.ok) throw new Error(r.error)
    expect(r.value.layers.map((l) => [...toDense(l.pixels)])).toEqual(before)
  })
  it('saves and reloads one incompressible maxSide x maxSide layer within the limits', async () => {
    const side = LIMITS.maxSide
    const bytes = new Uint8Array(side * side * 4)
    for (let i = 0; i < bytes.length; i += 65_536)
      crypto.getRandomValues(bytes.subarray(i, i + 65_536))
    const noisy: EditorDocument = {
      ...doc(),
      width: side,
      height: side,
      layers: [{ id: 'a', name: 'Layer a', visible: true, pixels: fromDense(bytes, side, side) }],
    }
    const v1 = await toDocumentV1(noisy)
    expect(DocumentV1Schema.safeParse(v1).success).toBe(true)
    const data = v1.layers[0]?.data ?? ''
    expect(LIMITS.maxLayers * data.length + 100_000).toBeLessThanOrEqual(LIMITS.maxFileBytes)
    const r = await fromDocumentV1(v1)
    const layer = r.ok ? r.value.layers[0] : undefined
    if (!layer) throw new Error('not loaded')
    expect(toDense(layer.pixels).every((v, i) => v === bytes[i])).toBe(true)
  }, 60_000)
})
