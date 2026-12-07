import { describe, expect, it } from 'vitest'
import {
  EmptyArgsSchema,
  MoveFrameArgsSchema,
  NewDocumentArgsSchema,
  SetActiveFrameArgsSchema,
  SetFpsArgsSchema,
  SetOnionSkinArgsSchema,
  SetPlayingArgsSchema,
} from './tool-args.schema.ts'

describe('NewDocumentArgsSchema', () => {
  it.each([
    [1, 1],
    [2000, 2000],
    [64, 32],
  ])('accepts %i x %i', (width, height) => {
    expect(NewDocumentArgsSchema.safeParse({ width, height }).success).toBe(true)
  })
  it.each([0, 2001, 1.5])('rejects width %s', (width) => {
    const r = NewDocumentArgsSchema.safeParse({ width, height: 32 })
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.path).toEqual(['width'])
  })
  it('rejects a missing height and an unknown key', () => {
    expect(NewDocumentArgsSchema.safeParse({ width: 32 }).success).toBe(false)
    const r = NewDocumentArgsSchema.safeParse({ width: 32, height: 32, layers: 2 })
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.path).toEqual([])
  })
})

describe('SetActiveFrameArgsSchema', () => {
  it.each([1, 64])('accepts frame %i', (frame) => {
    expect(SetActiveFrameArgsSchema.safeParse({ frame }).success).toBe(true)
  })
  it.each([0, 65, 2.5])('rejects frame %s', (frame) => {
    const r = SetActiveFrameArgsSchema.safeParse({ frame })
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.path).toEqual(['frame'])
  })
})

describe('MoveFrameArgsSchema', () => {
  it.each(['left', 'right'])('accepts %s', (direction) => {
    expect(MoveFrameArgsSchema.safeParse({ direction }).success).toBe(true)
  })
  it.each(['up', -1, 1])('rejects %s', (direction) => {
    expect(MoveFrameArgsSchema.safeParse({ direction }).success).toBe(false)
  })
})

describe('SetFpsArgsSchema', () => {
  it.each([1, 30])('accepts fps %i', (fps) => {
    expect(SetFpsArgsSchema.safeParse({ fps }).success).toBe(true)
  })
  it.each([0, 31, 12.5])('rejects fps %s', (fps) => {
    expect(SetFpsArgsSchema.safeParse({ fps }).success).toBe(false)
  })
})

describe('on/off args', () => {
  it.each([SetOnionSkinArgsSchema, SetPlayingArgsSchema])('accepts a boolean only', (schema) => {
    expect(schema.safeParse({ on: true }).success).toBe(true)
    expect(schema.safeParse({ on: false }).success).toBe(true)
    expect(schema.safeParse({ on: 'true' }).success).toBe(false)
    expect(schema.safeParse({}).success).toBe(false)
  })
})

describe('EmptyArgsSchema', () => {
  it('accepts {} and rejects any key', () => {
    expect(EmptyArgsSchema.safeParse({}).success).toBe(true)
    expect(EmptyArgsSchema.safeParse({ frame: 2 }).success).toBe(false)
  })
})
