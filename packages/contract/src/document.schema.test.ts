import { describe, expect, it } from 'vitest'
import { DocumentV1Schema, DocumentV2Schema } from './document.schema.ts'
import { LIMITS } from './limits.ts'

const layer = (id: string) => ({ id, name: 'Layer', visible: true, data: 'AAAA' })
const doc = () => ({
  format: 'pixel-drawer',
  version: 1,
  modifiedAt: '2026-11-28T10:00:00.000Z',
  width: 32,
  height: 32,
  palette: ['#000000', '#ff000080'],
  layers: [layer('a')],
})

describe('DocumentV1Schema', () => {
  it('accepts the design example', () => {
    expect(DocumentV1Schema.safeParse(doc()).success).toBe(true)
  })
  it('rejects an unknown key', () => {
    const r = DocumentV1Schema.safeParse({ ...doc(), extra: 1 })
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.path).toEqual([])
  })
  it('rejects __proto__ as a key', () => {
    const raw = JSON.parse(`{"__proto__": 1, "format": "pixel-drawer"}`)
    const r = DocumentV1Schema.safeParse({ ...doc(), ...raw })
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.path).toEqual([])
    const own = JSON.parse(JSON.stringify({ ...doc(), x: 1 }).replace('"x":1', '"__proto__":1'))
    const r2 = DocumentV1Schema.safeParse(own)
    expect(r2.success).toBe(false)
    expect(r2.error?.issues[0]?.path).toEqual([])
  })
  it('rejects 9 layers', () => {
    const layers = Array.from({ length: 9 }, (_, i) => layer(`l${i}`))
    const r = DocumentV1Schema.safeParse({ ...doc(), layers })
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.path).toEqual(['layers'])
  })
  it('rejects width 2001', () => {
    const r = DocumentV1Schema.safeParse({ ...doc(), width: 2001 })
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.path).toEqual(['width'])
  })
  it('rejects duplicate layer ids', () => {
    const layers = [layer('a'), layer('a')]
    const r = DocumentV1Schema.safeParse({ ...doc(), layers })
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.path).toEqual(['layers'])
  })
  it('rejects a bad palette color', () => {
    const r = DocumentV1Schema.safeParse({ ...doc(), palette: ['#ggg000'] })
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.path).toEqual(['palette', 0])
  })
  it('accepts an uppercase hex color', () => {
    expect(DocumentV1Schema.safeParse({ ...doc(), palette: ['#FEABC5'] }).success).toBe(true)
  })
  it('rejects non-base64 layer data', () => {
    const layers = [{ ...layer('a'), data: '!!!<script>' }]
    const r = DocumentV1Schema.safeParse({ ...doc(), layers })
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.path).toEqual(['layers', 0, 'data'])
  })
  it('rejects layer data over 21,400,000 chars', () => {
    const layers = [{ ...layer('a'), data: 'A'.repeat(21_400_004) }]
    const r = DocumentV1Schema.safeParse({ ...doc(), layers })
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.path).toEqual(['layers', 0, 'data'])
  })
})

const layerV2 = (id: string, frames = 1) => ({
  id,
  name: 'Layer',
  visible: true,
  cels: Array.from({ length: frames }, () => 'AAAA'),
})
const docV2 = () => ({
  format: 'pixel-drawer',
  version: 2,
  modifiedAt: '2026-11-28T10:00:00.000Z',
  width: 32,
  height: 32,
  palette: ['#000000', '#ff000080'],
  fps: 12,
  layers: [layerV2('a', 3), layerV2('b', 3)],
})

describe('DocumentV2Schema', () => {
  it('accepts a sheet of 2 layers x 3 frames', () => {
    expect(DocumentV2Schema.safeParse(docV2()).success).toBe(true)
  })
  it.each([0, 9])('rejects %i layers', (n) => {
    const layers = Array.from({ length: n }, (_, i) => layerV2(`l${i}`))
    const r = DocumentV2Schema.safeParse({ ...docV2(), layers })
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.path).toEqual(['layers'])
  })
  it('rejects a bad cel', () => {
    const layers = [{ ...layerV2('a'), cels: ['!!!<script>'] }]
    const r = DocumentV2Schema.safeParse({ ...docV2(), layers })
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.path).toEqual(['layers', 0, 'cels', 0])
  })
  it('rejects layers with mixed cel counts', () => {
    const r = DocumentV2Schema.safeParse({ ...docV2(), layers: [layerV2('a', 3), layerV2('b', 2)] })
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.message).toBe('every layer must have the same number of cels')
  })
  it('rejects a layer with 0 cels', () => {
    const r = DocumentV2Schema.safeParse({ ...docV2(), layers: [layerV2('a', 0)] })
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.path).toEqual(['layers', 0, 'cels'])
  })
  it.each([0, 31, 1.5])('rejects fps %s', (fps) => {
    const r = DocumentV2Schema.safeParse({ ...docV2(), fps })
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.path).toEqual(['fps'])
  })
  it('rejects 3 layers x 3 frames at 2000 x 2000 (over maxDocPixels)', () => {
    const layers = ['a', 'b', 'c'].map((id) => layerV2(id, 3))
    const r = DocumentV2Schema.safeParse({ ...docV2(), width: 2000, height: 2000, layers })
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.message).toContain('layers x frames x width x height')
  })
  it('rejects 65 cels', () => {
    const r = DocumentV2Schema.safeParse({ ...docV2(), layers: [layerV2('a', 65)] })
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.path).toEqual(['layers', 0, 'cels'])
  })
  it('rejects frames x width x height over maxFramePixels', () => {
    const r = DocumentV2Schema.safeParse({
      ...docV2(),
      width: 2000,
      height: 2000,
      layers: [layerV2('a', 5)],
    })
    expect(5 * 2000 * 2000).toBeGreaterThan(LIMITS.maxFramePixels)
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.message).toContain('frames x width x height')
  })
  it('accepts the largest frame count that fits maxFramePixels', () => {
    const r = DocumentV2Schema.safeParse({
      ...docV2(),
      width: 2000,
      height: 2000,
      layers: [layerV2('a', 4)],
    })
    expect(r.success).toBe(true)
  })
  it('rejects duplicate layer ids', () => {
    const r = DocumentV2Schema.safeParse({ ...docV2(), layers: [layerV2('a'), layerV2('a')] })
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.message).toBe('layer ids must be unique')
  })
  it('rejects an unknown key', () => {
    const r = DocumentV2Schema.safeParse({ ...docV2(), extra: 1 })
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.path).toEqual([])
  })
  it('rejects version 1', () => {
    const r = DocumentV2Schema.safeParse({ ...docV2(), version: 1 })
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.path).toEqual(['version'])
  })
})
