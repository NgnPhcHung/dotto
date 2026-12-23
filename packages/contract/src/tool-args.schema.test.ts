import { describe, expect, it } from 'vitest'
import { LIMITS } from './limits.ts'
import {
  AddLayerArgsSchema,
  ColorArgsSchema,
  EmptyArgsSchema,
  ExportPngArgsSchema,
  JoinSessionArgsSchema,
  LayerArgsSchema,
  MoveFrameArgsSchema,
  MoveFrameToArgsSchema,
  MoveLayerArgsSchema,
  NewDocumentArgsSchema,
  OpenDocumentArgsSchema,
  PanViewArgsSchema,
  RenameLayerArgsSchema,
  SetActiveFrameArgsSchema,
  SetBrushSizeArgsSchema,
  SetFpsArgsSchema,
  SetLayerVisibleArgsSchema,
  SetOnionSkinArgsSchema,
  SetPlayingArgsSchema,
  SetToolArgsSchema,
  SetZoomArgsSchema,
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

describe('layer args', () => {
  it('LayerArgsSchema: accepts a layer id and rejects a bad one', () => {
    expect(LayerArgsSchema.safeParse({ layer: 'l1' }).success).toBe(true)
    expect(LayerArgsSchema.safeParse({ layer: 'Layer 1' }).success).toBe(false)
    expect(LayerArgsSchema.safeParse({}).success).toBe(false)
  })
  it('AddLayerArgsSchema: the name is optional, 1 to 32 chars', () => {
    expect(AddLayerArgsSchema.safeParse({}).success).toBe(true)
    expect(AddLayerArgsSchema.safeParse({ name: 'Shadows' }).success).toBe(true)
    expect(AddLayerArgsSchema.safeParse({ name: '' }).success).toBe(false)
  })
  it.each(['', 'x'.repeat(33)])('RenameLayerArgsSchema: rejects the name "%s"', (name) => {
    const r = RenameLayerArgsSchema.safeParse({ layer: 'l1', name })
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.path).toEqual(['name'])
  })
  it('RenameLayerArgsSchema: accepts a 32-char name', () => {
    expect(RenameLayerArgsSchema.safeParse({ layer: 'l1', name: 'x'.repeat(32) }).success).toBe(
      true,
    )
  })
  it('MoveLayerArgsSchema: accepts up and down only', () => {
    expect(MoveLayerArgsSchema.safeParse({ layer: 'l1', direction: 'up' }).success).toBe(true)
    expect(MoveLayerArgsSchema.safeParse({ layer: 'l1', direction: 'down' }).success).toBe(true)
    expect(MoveLayerArgsSchema.safeParse({ layer: 'l1', direction: 'left' }).success).toBe(false)
  })
  it('SetLayerVisibleArgsSchema: needs a boolean', () => {
    expect(SetLayerVisibleArgsSchema.safeParse({ layer: 'l1', visible: false }).success).toBe(true)
    expect(SetLayerVisibleArgsSchema.safeParse({ layer: 'l1', visible: 'no' }).success).toBe(false)
  })
})

describe('ColorArgsSchema', () => {
  it.each(['#ff0000', '#FF0000aa'])('accepts %s', (color) => {
    expect(ColorArgsSchema.safeParse({ color }).success).toBe(true)
  })
  it.each(['red', '#fff', '#ff000'])('rejects %s', (color) => {
    expect(ColorArgsSchema.safeParse({ color }).success).toBe(false)
  })
})

describe('SetToolArgsSchema', () => {
  it.each(['pencil', 'eraser', 'line', 'rect', 'fill', 'picker', 'select'])(
    'accepts %s',
    (tool) => {
      expect(SetToolArgsSchema.safeParse({ tool }).success).toBe(true)
    },
  )
  it('rejects an unknown tool', () => {
    expect(SetToolArgsSchema.safeParse({ tool: 'brush' }).success).toBe(false)
  })
})

describe('SetBrushSizeArgsSchema', () => {
  it.each([1, 32])('accepts size %i', (size) => {
    expect(SetBrushSizeArgsSchema.safeParse({ size }).success).toBe(true)
  })
  it.each([0, 33, 2.5])('rejects size %s', (size) => {
    expect(SetBrushSizeArgsSchema.safeParse({ size }).success).toBe(false)
  })
})

describe('MoveFrameToArgsSchema', () => {
  it('accepts 1-based frame numbers', () => {
    expect(MoveFrameToArgsSchema.safeParse({ from: 2, to: 1 }).success).toBe(true)
  })
  it.each([
    [{ from: 0, to: 1 }, 'from'],
    [{ from: 1, to: 65 }, 'to'],
  ])('rejects %j at %s', (args, path) => {
    const r = MoveFrameToArgsSchema.safeParse(args)
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.path).toEqual([path])
  })
})

describe('SetZoomArgsSchema', () => {
  it.each([0.0625, 2.5, 64])('accepts %s', (zoom) => {
    expect(SetZoomArgsSchema.safeParse({ zoom }).success).toBe(true)
  })
  it.each([0.01, 65])('rejects %s', (zoom) => {
    expect(SetZoomArgsSchema.safeParse({ zoom }).success).toBe(false)
  })
})

describe('PanViewArgsSchema', () => {
  it('accepts whole screen pixels both ways', () => {
    expect(PanViewArgsSchema.safeParse({ dx: -10_000, dy: 10_000 }).success).toBe(true)
  })
  it.each([
    [{ dx: 1.5, dy: 0 }, 'dx'],
    [{ dx: 0, dy: 10_001 }, 'dy'],
  ])('rejects %j at %s', (args, path) => {
    const r = PanViewArgsSchema.safeParse(args)
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.path).toEqual([path])
  })
})

describe('ExportPngArgsSchema', () => {
  it('accepts no args and every option', () => {
    expect(ExportPngArgsSchema.safeParse({}).success).toBe(true)
    expect(
      ExportPngArgsSchema.safeParse({
        kind: 'sheet',
        scale: 16,
        background: '#1A2b3c',
        download: true,
      }).success,
    ).toBe(true)
    expect(ExportPngArgsSchema.safeParse({ frame: 2, background: 'transparent' }).success).toBe(
      true,
    )
  })
  it.each([
    [{ scale: 17 }, 'scale'],
    [{ scale: 0 }, 'scale'],
    [{ background: '#11223344' }, 'background'],
    [{ kind: 'gif' }, 'kind'],
    [{ frame: 0 }, 'frame'],
  ])('rejects %j at %s', (args, path) => {
    const r = ExportPngArgsSchema.safeParse(args)
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.path).toEqual([path])
  })
})

describe('OpenDocumentArgsSchema', () => {
  it('accepts file text up to the open_document limit', () => {
    expect(OpenDocumentArgsSchema.safeParse({ document: '{}' }).success).toBe(true)
    expect(
      OpenDocumentArgsSchema.safeParse({ document: 'x'.repeat(LIMITS.maxOpenDocumentChars) })
        .success,
    ).toBe(true)
  })
  it.each([
    [{ document: 'x'.repeat(LIMITS.maxOpenDocumentChars + 1) }, ['document']],
    [{ document: {} }, ['document']],
    [{ document: '{}', extra: 1 }, []],
  ])('rejects bad args at %#', (args, path) => {
    const r = OpenDocumentArgsSchema.safeParse(args)
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.path).toEqual(path)
  })
})

describe('JoinSessionArgsSchema', () => {
  it('accepts a code of 1 to 32 characters', () => {
    expect(JoinSessionArgsSchema.safeParse({ code: 'K7Q-4PX' }).success).toBe(true)
    expect(JoinSessionArgsSchema.safeParse({ code: 'x'.repeat(32) }).success).toBe(true)
  })
  it.each([[''], ['x'.repeat(33)]])('rejects the code %j', (code) => {
    const r = JoinSessionArgsSchema.safeParse({ code })
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.path).toEqual(['code'])
  })
})
