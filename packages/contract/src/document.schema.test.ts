import { describe, expect, it } from 'vitest'
import { DocumentV1Schema } from './document.schema.ts'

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
