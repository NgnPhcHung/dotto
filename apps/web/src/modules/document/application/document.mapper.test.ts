import { DocumentV2Schema, LIMITS } from '@pixel-drawer/contract'
import { describe, expect, it } from 'vitest'
import {
  createEditorService,
  createPixelTiles,
  type EditorDocument,
  fromDense,
  tileBytes,
  toDense,
  writePixel,
} from '../../editor/editor.public.ts'
import { fromDocumentJson, parseDocumentText, toDocumentV2 } from './document.mapper.ts'

const dense = (seed: number) =>
  fromDense(
    Uint8Array.from({ length: 1024 }, (_, k) => (k * 7 + seed * 31) % 256),
    16,
    16,
  )

const doc = (): EditorDocument => ({
  width: 16,
  height: 16,
  modifiedAt: '2026-11-28T10:00:00.000Z',
  palette: ['#ff0000ff', '#00ff0080'],
  fps: 8,
  layers: ['a', 'b', 'c'].map((id, i) => ({
    id,
    name: `Layer ${id}`,
    visible: i !== 1,
    cels: [dense(i)],
  })),
})

const animated = (): EditorDocument => ({
  ...doc(),
  fps: 12,
  layers: ['a', 'b'].map((id, i) => ({
    id,
    name: `Layer ${id}`,
    visible: true,
    cels: [0, 1, 2].map((f) => dense(i * 3 + f)),
  })),
})

const deflateB64 = async (bytes: Uint8Array<ArrayBuffer>) => {
  const buf = await new Response(
    new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw')),
  ).arrayBuffer()
  return btoa(String.fromCharCode(...new Uint8Array(buf)))
}

// What Story 1 builds wrote: one `data` string per layer, no fps.
const v1File = async (source: EditorDocument) => {
  const v2 = await toDocumentV2(source)
  const { fps: _fps, ...rest } = v2
  return {
    ...rest,
    version: 1,
    layers: v2.layers.map(({ cels, ...l }) => ({ ...l, data: cels[0] ?? '' })),
  }
}

const withCel = async (data: string) => {
  const v2 = await toDocumentV2(doc())
  return { ...v2, layers: [{ id: 'a', name: 'Layer a', visible: true, cels: [data] }] }
}

const makeService = () =>
  createEditorService(
    {
      now: () => new Date('2026-11-28T10:00:00.000Z'),
      newId: () => 'l1',
      setTimer: () => undefined,
      clearTimer: () => undefined,
    },
    { width: 8, height: 8 },
  )

const wrong = 'Layer "Layer a" has wrong pixel data.'

describe('document mapper', () => {
  it('round trips every byte', async () => {
    const r = await fromDocumentJson(await toDocumentV2(doc()))
    expect(r).toEqual({ ok: true, value: doc() })
  })
  it('F1: opens a V1 file as 1 frame at 8 FPS with the same pixels', async () => {
    const r = await fromDocumentJson(await v1File(doc()))
    expect(r).toEqual({ ok: true, value: { ...doc(), fps: 8 } })
    expect(r.ok && r.value.layers.every((l) => l.cels.length === 1)).toBe(true)
  })
  it('F11: round trips 3 frames at 12 FPS through JSON text', async () => {
    const text = JSON.stringify(await toDocumentV2(animated()))
    expect(await parseDocumentText(text)).toEqual({ ok: true, value: animated() })
  })
  it('F11: rejects a V2 file whose layers have mixed cel counts, without throwing', async () => {
    const v2 = await toDocumentV2(animated())
    const [first, second] = v2.layers
    if (!first || !second) throw new Error('no layers')
    const mixed = { ...v2, layers: [first, { ...second, cels: second.cels.slice(0, 2) }] }
    const r = await parseDocumentText(JSON.stringify(mixed))
    expect(r).toEqual({ ok: false, error: 'layers: every layer must have the same number of cels' })
  })
  it('rejects an over-budget V2 file', async () => {
    const v2 = await toDocumentV2(doc())
    const cels = Array.from({ length: 3 }, () => 'AAAA')
    const layers = ['a', 'b', 'c'].map((id) => ({ id, name: id, visible: true, cels }))
    const r = await fromDocumentJson({ ...v2, width: 2000, height: 2000, layers })
    expect(!r.ok && r.error).toContain('layers x frames x width x height')
  })
  it.each([
    ['2000x2000 1 layer 4 frames', 2000, 2000, 1, 4, true, 8],
    ['2000x2000 8 layers 1 frame', 2000, 2000, 8, 1, true, 8],
    ['250x250 8 layers 64 frames', 250, 250, 8, 64, true, 8],
    ['512x512 1 layer 64 frames', 512, 512, 1, 64, true, 8],
    ['251x250 8 layers 64 frames (maxDocPixels)', 251, 250, 8, 64, false, 8],
    ['513x512 1 layer 64 frames (maxFramePixels)', 513, 512, 1, 64, false, 8],
    ['fps 30 (max)', 8, 8, 1, 1, true, 30],
    ['fps 31 (over max)', 8, 8, 1, 1, false, 31],
    ['65 frames (maxFrames)', 8, 8, 1, 65, false, 8],
    ['2000x2000 1 layer 5 frames (maxFramePixels)', 2000, 2000, 1, 5, false, 8],
    ['2000x2000 3 layers 4 frames (maxDocPixels)', 2000, 2000, 3, 4, false, 8],
    ['9 layers (maxLayers)', 8, 8, 9, 1, false, 8],
  ])('schema and openDocument agree: %s', (_name, width, height, layers, frames, ok, fps) => {
    const ids = Array.from({ length: layers }, (_, i) => `l${i}`)
    const json = {
      format: 'pixel-drawer',
      version: 2,
      modifiedAt: '2026-11-28T10:00:00.000Z',
      width,
      height,
      palette: [],
      fps,
      layers: ids.map((id) => ({
        id,
        name: id,
        visible: true,
        cels: Array.from({ length: frames }, () => 'AAAA'),
      })),
    }
    const editorDoc: EditorDocument = {
      width,
      height,
      modifiedAt: json.modifiedAt,
      palette: [],
      fps,
      layers: ids.map((id) => ({
        id,
        name: id,
        visible: true,
        cels: Array.from({ length: frames }, () => createPixelTiles(width, height)),
      })),
    }
    const opens = (() => {
      try {
        makeService().openDocument(editorDoc)
        return true
      } catch {
        return false
      }
    })()
    expect(DocumentV2Schema.safeParse(json).success).toBe(opens)
    expect(opens).toBe(ok)
  })
  it('a returned document opens in a real editor service', async () => {
    const r = await fromDocumentJson(await toDocumentV2(animated()))
    if (!r.ok) throw new Error(r.error)
    expect(() => makeService().openDocument(r.value)).not.toThrow()
  })
  it('a document from a V1 file opens in a real editor service', async () => {
    const r = await fromDocumentJson(await v1File(doc()))
    if (!r.ok) throw new Error(r.error)
    expect(() => makeService().openDocument(r.value)).not.toThrow()
  })
  it('the largest V1 file fits the V2 frame budget', () => {
    expect(LIMITS.maxLayers * LIMITS.maxSide * LIMITS.maxSide).toBeLessThanOrEqual(
      LIMITS.maxDocPixels,
    )
    expect(LIMITS.maxSide * LIMITS.maxSide).toBeLessThanOrEqual(LIMITS.maxFramePixels)
  })
  it('lowercases and dedupes the palette', async () => {
    const v2 = { ...(await toDocumentV2(doc())), palette: ['#FF0000', '#ff0000', '#00FF00'] }
    const r = await fromDocumentJson(v2)
    expect(r.ok && r.value.palette).toEqual(['#ff0000ff', '#00ff00ff'])
  })
  it('normalises palette colors to #rrggbbaa', async () => {
    const v2 = { ...(await toDocumentV2(doc())), palette: ['#FF0000', '#ff0000ff', '#00ff00'] }
    const r = await fromDocumentJson(v2)
    expect(r.ok && r.value.palette).toEqual(['#ff0000ff', '#00ff00ff'])
  })
  it('rejects a newer version', async () => {
    const r = await fromDocumentJson({ ...(await toDocumentV2(doc())), version: 3 })
    expect(r).toEqual({
      ok: false,
      error: 'This file was made by a newer Pixel Drawer. Please update the app.',
    })
  })
  it.each([0, 1.5, null])('rejects the unknown version %s and names it', async (version) => {
    const r = await fromDocumentJson({ ...(await toDocumentV2(doc())), version })
    expect(!r.ok && r.error).toContain('version')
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
    const r = await fromDocumentJson({ ...(await toDocumentV2(doc())), width: 0 })
    expect(!r.ok && r.error.startsWith('width: ')).toBe(true)
  })
  it('reports the schema path of a V1 file', async () => {
    const r = await fromDocumentJson({ ...(await v1File(doc())), width: 0 })
    expect(!r.ok && r.error.startsWith('width: ')).toBe(true)
  })
  it('has no leading colon for a root error', async () => {
    const r = await parseDocumentText('null')
    expect(!r.ok && r.error.startsWith(':')).toBe(false)
  })
  it('rejects a string version and names it', async () => {
    const r = await fromDocumentJson({ ...(await toDocumentV2(doc())), version: '2' })
    expect(!r.ok && r.error).toContain('version')
  })
  it('rejects a wrong byte length', async () => {
    const r = await fromDocumentJson(await withCel(await deflateB64(new Uint8Array(10))))
    expect(r).toEqual({ ok: false, error: wrong })
  })
  it('rejects bad base64 and garbage deflate without throwing', async () => {
    expect(await fromDocumentJson(await withCel('AAAA'))).toEqual({ ok: false, error: wrong })
    expect(await fromDocumentJson(await withCel('/////w=='))).toEqual({ ok: false, error: wrong })
  })
  it('rejects a deflate bomb', async () => {
    const data = await deflateB64(new Uint8Array(10_000_000))
    expect(await fromDocumentJson(await withCel(data))).toEqual({ ok: false, error: wrong })
  })
  it('loads a V1 file written as one dense deflated buffer with identical pixels', async () => {
    const bytes = Uint8Array.from({ length: 130 * 70 * 4 }, (_, k) => (k % 300 < 150 ? 0 : k % 251))
    const v1 = {
      ...(await v1File(doc())),
      width: 130,
      height: 70,
      layers: [{ id: 'a', name: 'Layer a', visible: true, data: await deflateB64(bytes) }],
    }
    const r = await fromDocumentJson(v1)
    const cel = r.ok ? r.value.layers[0]?.cels[0] : undefined
    if (!cel) throw new Error('not loaded')
    expect([...toDense(cel)]).toEqual([...bytes])
  })
  it('loads an erased cel with no stored tiles', async () => {
    const erased = doc()
    const pixels = erased.layers[0]?.cels[0]
    if (!pixels) throw new Error('no layer')
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) writePixel(pixels, x, y, 0)
    expect(tileBytes(pixels)).toBeGreaterThan(0)
    const r = await fromDocumentJson(await toDocumentV2(erased))
    if (!r.ok) throw new Error(r.error)
    expect(r.value.layers.map((l) => l.cels.map(tileBytes))).toEqual([[0], [16_384], [16_384]])
  })
  it('saves the cels as they were when the save started, not edits made during it', async () => {
    const source = animated()
    const before = source.layers.map((l) => l.cels.map((c) => [...toDense(c)]))
    const saving = toDocumentV2(source)
    for (const l of source.layers) for (const c of l.cels) writePixel(c, 0, 0, 0x12345678)
    const r = await fromDocumentJson(await saving)
    if (!r.ok) throw new Error(r.error)
    expect(r.value.layers.map((l) => l.cels.map((c) => [...toDense(c)]))).toEqual(before)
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
      layers: [{ id: 'a', name: 'Layer a', visible: true, cels: [fromDense(bytes, side, side)] }],
    }
    const v2 = await toDocumentV2(noisy)
    expect(DocumentV2Schema.safeParse(v2).success).toBe(true)
    const data = v2.layers[0]?.cels[0] ?? ''
    expect(LIMITS.maxLayers * data.length + 100_000).toBeLessThanOrEqual(LIMITS.maxFileBytes)
    const r = await fromDocumentJson(v2)
    const cel = r.ok ? r.value.layers[0]?.cels[0] : undefined
    if (!cel) throw new Error('not loaded')
    expect(toDense(cel).every((v, i) => v === bytes[i])).toBe(true)
  }, 60_000)
})
