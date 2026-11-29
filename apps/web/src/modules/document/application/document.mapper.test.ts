import { describe, expect, it } from 'vitest'
import type { EditorDocument } from '../../editor/editor.public.ts'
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
    pixels: Uint8ClampedArray.from({ length: 1024 }, (_, k) => (k * 7 + i * 31) % 256),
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
  it('rejects text over the limit', async () => {
    const r = await parseDocumentText(' '.repeat(10_000_001))
    expect(!r.ok && r.error).toContain('10 MB')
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
})
