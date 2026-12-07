import { describe, expect, it } from 'vitest'
import { ApplyOpsArgsSchema, OpSchema, RegionArgsSchema } from './op.schema.ts'

const fill = { op: 'fill', layer: 'a', color: '#ff0000', at: { x: 0, y: 0 } }
const pts = (n: number) => Array.from({ length: n }, () => ({ x: 1, y: 1 }))
const pixels = (n: number) => ({ op: 'pixels', layer: 'a', color: '#ff0000', points: pts(n) })

describe('OpSchema', () => {
  it('accepts a fill', () => {
    expect(OpSchema.safeParse(fill).success).toBe(true)
  })
  it('rejects a bad color', () => {
    const r = OpSchema.safeParse({ ...fill, color: '#ggg000' })
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.path).toEqual(['color'])
  })
  it('rejects rect without filled', () => {
    const rect = {
      op: 'rect',
      layer: 'a',
      color: '#ff0000',
      from: { x: 0, y: 0 },
      to: { x: 1, y: 1 },
    }
    const r = OpSchema.safeParse(rect)
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.path).toEqual(['filled'])
  })
  it('rejects an unknown key', () => {
    const r = OpSchema.safeParse({ ...fill, extra: 1 })
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.path).toEqual([])
  })
})

describe('ApplyOpsArgsSchema', () => {
  it('rejects 1,001 ops', () => {
    const ops = Array.from({ length: 1001 }, () => fill)
    const r = ApplyOpsArgsSchema.safeParse({ ops })
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.path).toEqual(['ops'])
  })
  it('rejects two pixels ops of 40,000 points', () => {
    const r = ApplyOpsArgsSchema.safeParse({ ops: [pixels(40_000), pixels(40_000)] })
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.path).toEqual(['ops'])
  })
  it('accepts one pixels op', () => {
    expect(ApplyOpsArgsSchema.safeParse({ ops: [pixels(40_000)] }).success).toBe(true)
  })
  it('accepts frame 1 to 64 and rejects 0 and 65', () => {
    expect(ApplyOpsArgsSchema.safeParse({ ops: [fill], frame: 1 }).success).toBe(true)
    expect(ApplyOpsArgsSchema.safeParse({ ops: [fill], frame: 64 }).success).toBe(true)
    for (const frame of [0, 65]) {
      const r = ApplyOpsArgsSchema.safeParse({ ops: [fill], frame })
      expect(r.success).toBe(false)
      expect(r.error?.issues[0]?.path).toEqual(['frame'])
    }
  })
})

describe('RegionArgsSchema', () => {
  it('accepts 64 and rejects 65', () => {
    const r = { layer: 'a', x: 0, y: 0, w: 64, h: 64 }
    expect(RegionArgsSchema.safeParse(r).success).toBe(true)
    const bad = RegionArgsSchema.safeParse({ ...r, w: 65 })
    expect(bad.success).toBe(false)
    expect(bad.error?.issues[0]?.path).toEqual(['w'])
  })
  it('takes an optional 1-based frame', () => {
    const r = { layer: 'a', x: 0, y: 0, w: 1, h: 1 }
    expect(RegionArgsSchema.safeParse({ ...r, frame: 3 }).success).toBe(true)
    const bad = RegionArgsSchema.safeParse({ ...r, frame: 0 })
    expect(bad.success).toBe(false)
    expect(bad.error?.issues[0]?.path).toEqual(['frame'])
  })
})

describe('point bounds', () => {
  it('accepts x=1999 and rejects x=2000', () => {
    expect(OpSchema.safeParse({ ...fill, at: { x: 1999, y: 1999 } }).success).toBe(true)
    expect(OpSchema.safeParse({ ...fill, at: { x: 2000, y: 0 } }).success).toBe(false)
  })
  it('bounds region x and y the same way', () => {
    const r = { layer: 'a', x: 1999, y: 1999, w: 1, h: 1 }
    expect(RegionArgsSchema.safeParse(r).success).toBe(true)
    expect(RegionArgsSchema.safeParse({ ...r, y: 2000 }).success).toBe(false)
  })
})
