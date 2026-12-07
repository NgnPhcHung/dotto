import type { Op } from '@pixel-drawer/contract'
import { describe, expect, it } from 'vitest'
import { celOf } from '../domain/layer.ts'
import { readPixel, toDense } from '../domain/pixel-tiles.ts'
import { createEditorService, type EditorDeps } from './editor.service.ts'

const makeDeps = (): EditorDeps => {
  let n = 0
  return {
    now: () => new Date(0),
    newId: () => `l${++n}`,
    setTimer: () => undefined,
    clearTimer: () => undefined,
  }
}

const make = () => createEditorService(makeDeps(), { width: 8, height: 8 })
const bytes = (s: ReturnType<typeof make>) => {
  const layer = s.getSnapshot().document.layers[0]
  return layer ? Array.from(toDense(celOf(layer, 0).pixels)) : []
}
const px = (s: ReturnType<typeof make>, x: number, y: number) => {
  const layer = s.getSnapshot().document.layers[0]
  if (!layer) throw new Error('no layer')
  return readPixel(celOf(layer, 0).pixels, x, y)
}

describe('strokes', () => {
  it('3 points are one undo step; undo restores', () => {
    const s = make()
    const before = bytes(s)
    s.beginStroke({ x: 0, y: 0 })
    s.strokeTo({ x: 3, y: 0 })
    s.strokeTo({ x: 3, y: 3 })
    s.endStroke()
    expect(px(s, 2, 0)).not.toBe(0)
    expect(s.undo()).toBe(true)
    expect(bytes(s)).toEqual(before)
    expect(s.undo()).toBe(false)
  })

  it('clips outside points, does not throw, one undo step', () => {
    const s = make()
    const before = bytes(s)
    s.beginStroke({ x: -3, y: 2 })
    s.strokeTo({ x: 4, y: 2 })
    s.strokeTo({ x: 20, y: 20 })
    s.endStroke()
    expect(px(s, 0, 2)).not.toBe(0)
    s.undo()
    expect(bytes(s)).toEqual(before)
    expect(s.undo()).toBe(false)
  })

  it('does nothing without beginStroke or for other tools', () => {
    const s = make()
    s.strokeTo({ x: 1, y: 1 })
    s.endStroke()
    s.setActiveTool('line')
    s.beginStroke({ x: 1, y: 1 })
    s.strokeTo({ x: 2, y: 2 })
    s.endStroke()
    expect(s.getSnapshot().canUndo).toBe(false)
  })

  it('shows pixels at once with dirty per segment', () => {
    const s = make()
    s.beginStroke({ x: 1, y: 1 })
    const r = s.getSnapshot().revision
    s.strokeTo({ x: 3, y: 1 })
    expect(s.getSnapshot().revision).toBe(r + 1)
    expect(s.getSnapshot().dirty).toEqual({ x: 1, y: 1, w: 3, h: 1 })
  })

  it('an AI batch in the middle of a stroke: two entries, exact undo on shared pixels', () => {
    const s = make()
    const layer = s.getSnapshot().activeLayerId
    const before = bytes(s)
    s.beginStroke({ x: 0, y: 0 })
    s.strokeTo({ x: 3, y: 0 })
    const ops: Op[] = [{ op: 'pixels', layer, color: '#00ff00ff', points: [{ x: 1, y: 0 }] }]
    s.applyOps(ops, 'ai')
    s.strokeTo({ x: 5, y: 0 })
    s.endStroke()
    expect(s.undo()).toBe(true)
    expect(px(s, 4, 0)).toBe(0)
    expect(px(s, 1, 0)).toBe(0x00ff00ff)
    expect(s.undo()).toBe(true)
    expect(px(s, 1, 0)).toBe(0x000000ff)
    expect(s.undo()).toBe(true)
    expect(bytes(s)).toEqual(before)
    expect(s.undo()).toBe(false)
  })

  it('an AI batch mid-drag does not cut the drag: the rest of the drag is its own entry', () => {
    const s = make()
    const layer = s.getSnapshot().activeLayerId
    const before = bytes(s)
    s.beginStroke({ x: 0, y: 0 })
    s.strokeTo({ x: 1, y: 0 })
    s.applyOps([{ op: 'pixels', layer, color: '#00ff00ff', points: [{ x: 7, y: 7 }] }], 'ai')
    s.strokeTo({ x: 5, y: 0 })
    s.endStroke()
    expect(px(s, 4, 0)).toBe(0x000000ff)

    expect(s.undo()).toBe(true)
    expect([px(s, 4, 0), px(s, 1, 0), px(s, 7, 7)]).toEqual([0, 0x000000ff, 0x00ff00ff])
    expect(s.undo()).toBe(true)
    expect([px(s, 7, 7), px(s, 0, 0)]).toEqual([0, 0x000000ff])
    expect(s.undo()).toBe(true)
    expect(bytes(s)).toEqual(before)
    expect(s.undo()).toBe(false)
  })

  it('a rejected AI batch mid-drag does not cut the drag either', () => {
    const s = make()
    s.beginStroke({ x: 0, y: 0 })
    const result = s.applyOps(
      [{ op: 'fill', layer: 'nope', color: '#00ff00ff', at: { x: 0, y: 0 } }],
      'ai',
    )
    s.strokeTo({ x: 3, y: 0 })
    s.endStroke()

    expect(result.ok).toBe(false)
    expect(px(s, 3, 0)).toBe(0x000000ff)
    expect(s.undo()).toBe(true)
    expect([px(s, 3, 0), px(s, 0, 0)]).toEqual([0, 0x000000ff])
  })

  it('undo mid-stroke ends the stroke first, then a second undo restores the original bytes', () => {
    const s = make()
    const layer = s.getSnapshot().activeLayerId
    const original = bytes(s)
    s.applyOps([{ op: 'pixels', layer, color: '#00ff00ff', points: [{ x: 1, y: 0 }] }], 'user')
    const green = bytes(s)
    s.beginStroke({ x: 0, y: 0 })
    s.strokeTo({ x: 2, y: 0 })

    expect(s.undo()).toBe(true)
    s.endStroke()
    expect(bytes(s)).toEqual(green)
    expect(s.getSnapshot().canRedo).toBe(true)
    expect(s.undo()).toBe(true)
    expect(bytes(s)).toEqual(original)
  })

  it('deleting the stroke layer mid-stroke: undo twice brings the layer back without the stroke', () => {
    const s = make()
    const added = s.addLayer()
    if (!added.ok) throw new Error(added.error)
    const id = added.value
    s.beginStroke({ x: 0, y: 0 })
    s.deleteLayer(id)
    s.strokeTo({ x: 3, y: 0 })
    s.endStroke()

    expect(s.undo()).toBe(true)
    expect(s.undo()).toBe(true)
    const layer = s.getSnapshot().document.layers.find((l) => l.id === id)
    if (!layer) throw new Error('layer not restored')
    expect([
      readPixel(celOf(layer, 0).pixels, 0, 0),
      readPixel(celOf(layer, 0).pixels, 2, 0),
    ]).toEqual([0, 0])
  })

  it('newDocument mid-stroke: the stroke leaves no undo entry', () => {
    const s = make()
    s.beginStroke({ x: 0, y: 0 })
    s.newDocument(16, 16)
    s.strokeTo({ x: 15, y: 15 })
    s.endStroke()

    expect(s.getSnapshot().canUndo).toBe(false)
  })

  it('floors fractional points and ignores non-finite ones without throwing', () => {
    const s = make()
    s.beginStroke({ x: Number.NaN, y: 0 })
    s.strokeTo({ x: 2, y: 2 })
    s.endStroke()
    expect(s.getSnapshot().canUndo).toBe(false)

    s.beginStroke({ x: 1.5, y: 2 })
    const revision = s.getSnapshot().revision
    s.strokeTo({ x: Number.POSITIVE_INFINITY, y: 2 })
    expect(s.getSnapshot().revision).toBe(revision)
    s.strokeTo({ x: 3.9, y: 2 })
    s.endStroke()

    expect([px(s, 1, 2), px(s, 2, 2), px(s, 3, 2), px(s, 4, 2)]).toEqual([
      0x000000ff, 0x000000ff, 0x000000ff, 0,
    ])
    expect(s.undo()).toBe(true)
    expect(s.undo()).toBe(false)
  })

  it('ignores a point far outside the canvas without throwing', () => {
    const s = make()
    s.beginStroke({ x: 0, y: 0 })
    const revision = s.getSnapshot().revision

    s.strokeTo({ x: 100_000, y: 0 })
    expect(s.getSnapshot().revision).toBe(revision)
    s.strokeTo({ x: 1e9, y: 0 })
    s.strokeTo({ x: 0, y: -1e9 })

    expect(s.getSnapshot().revision).toBe(revision)
    expect(px(s, 1, 0)).toBe(0)
  })

  it('eraser clears; pickColor reads the pixel', () => {
    const s = make()
    s.beginStroke({ x: 2, y: 2 })
    s.endStroke()
    s.setActiveTool('eraser')
    s.beginStroke({ x: 2, y: 2 })
    s.endStroke()
    expect(px(s, 2, 2)).toBe(0)
    s.setActiveColor('#ABCDEF')
    s.setActiveTool('pencil')
    s.beginStroke({ x: 4, y: 4 })
    s.endStroke()
    s.setActiveColor('#000000ff')
    s.pickColor({ x: 4, y: 4 })
    expect(s.getSnapshot().activeColor).toBe('#abcdefff')
    s.pickColor({ x: 99, y: 0 })
    expect(s.getSnapshot().activeColor).toBe('#abcdefff')
  })

  it('cancelStroke restores pixels, adds no undo step and no recent color', () => {
    const s = make()
    s.beginStroke({ x: 1, y: 1 }) // a finished stroke first, so a painted pixel is under the new one
    s.endStroke()
    const before = bytes(s)
    const recentBefore = s.getSnapshot().recentColors
    s.setActiveColor('#00ff00ff')
    s.beginStroke({ x: 0, y: 1 })
    s.strokeTo({ x: 3, y: 1 })
    s.strokeTo({ x: 3, y: 2 })
    s.cancelStroke()
    expect(bytes(s)).toEqual(before)
    expect(s.getSnapshot().dirty).toEqual({ x: 0, y: 1, w: 4, h: 2 })
    expect(s.getSnapshot().recentColors).toEqual(recentBefore)
    expect(s.undo()).toBe(true) // only the first stroke
    expect(s.undo()).toBe(false)
  })

  it('cancelStroke without an open stroke does nothing', () => {
    const s = make()
    const { revision } = s.getSnapshot()
    s.cancelStroke()
    expect(s.getSnapshot().revision).toBe(revision)
  })
})
