import { LIMITS } from '@dotto/contract'
import { describe, expect, it, vi } from 'vitest'
import { parseHex } from '../domain/color.ts'
import { celOf } from '../domain/layer.ts'
import { readPixel } from '../domain/pixel-tiles.ts'
import {
  createEditorService,
  type EditorDeps,
  type EditorService,
  type PixelChange,
} from './editor.service.ts'

const RED = '#ff0000ff'
const BLUE = '#0000ffff'
const LOCKED = { ok: false, error: 'Locked during a shared session' }

const makeDeps = (): EditorDeps => {
  let n = 0
  return {
    now: () => new Date(0),
    newId: () => `l${++n}`,
    setTimer: () => undefined,
    clearTimer: () => undefined,
  }
}

const make = (): EditorService => createEditorService(makeDeps(), { width: 8, height: 8 })

const layerId = (s: EditorService): string => s.getSnapshot().activeLayerId

const px = (s: EditorService, x: number, y: number, frame = 0): number => {
  const layer = s.getSnapshot().document.layers.find((l) => l.id === layerId(s))
  if (!layer) throw new Error('no active layer')
  return readPixel(celOf(layer, frame).pixels, x, y)
}

// Plain arrays so a failed assertion prints readable numbers.
const plain = (change: PixelChange) => ({
  layerId: change.layerId,
  frame: change.frame,
  indices: Array.from(change.indices),
  colors: Array.from(change.colors),
})

const listen = (s: EditorService) => {
  const changes: PixelChange[] = []
  const unsubscribe = s.subscribePixels((change) => {
    changes.push(change)
  })
  return { changes, unsubscribe }
}

const paint = (s: EditorService, color: string, x: number, y: number): void => {
  const result = s.applyOps([{ op: 'pixels', layer: layerId(s), color, points: [{ x, y }] }], 'ai')
  if (!result.ok) throw new Error('paint failed')
}

const remote = (s: EditorService, indices: number[], colors: number[], frame = 0): PixelChange => ({
  layerId: layerId(s),
  frame,
  indices: Uint32Array.from(indices),
  colors: Uint32Array.from(colors),
})

describe('subscribePixels', () => {
  it('stroke: fires per segment with the written pixels and the stroke color', () => {
    const s = make()
    s.setActiveColor(RED)
    const { changes } = listen(s)

    s.beginStroke({ x: 1, y: 1 })
    s.strokeTo({ x: 3, y: 1 })

    expect(changes.map(plain)).toEqual([
      { layerId: 'l1', frame: 0, indices: [9], colors: [parseHex(RED)] },
      { layerId: 'l1', frame: 0, indices: [9, 10, 11], colors: Array(3).fill(parseHex(RED)) },
    ])
  })

  it('cancelStroke: fires the reverted colors', () => {
    const s = make()
    paint(s, BLUE, 2, 0)
    s.setActiveColor(RED)
    s.beginStroke({ x: 1, y: 0 })
    s.strokeTo({ x: 2, y: 0 })
    const { changes } = listen(s)

    s.cancelStroke()

    expect(changes.map(plain)).toEqual([
      { layerId: 'l1', frame: 0, indices: [1, 2], colors: [0, parseHex(BLUE)] },
    ])
    expect(px(s, 2, 0)).toBe(parseHex(BLUE))
  })

  it('batch: fires the patch with the painted colors', () => {
    const s = make()
    const { changes } = listen(s)

    s.applyOps(
      [
        {
          op: 'rect',
          layer: 'l1',
          color: RED,
          from: { x: 0, y: 0 },
          to: { x: 1, y: 1 },
          filled: true,
        },
      ],
      'user',
    )

    expect(changes.map(plain)).toEqual([
      { layerId: 'l1', frame: 0, indices: [0, 1, 8, 9], colors: Array(4).fill(parseHex(RED)) },
    ])
  })

  it('undo fires the before colors, redo the after colors', () => {
    const s = make()
    paint(s, RED, 3, 3)
    paint(s, BLUE, 3, 3)
    const { changes } = listen(s)

    s.undo()
    s.redo()

    expect(changes.map(plain)).toEqual([
      { layerId: 'l1', frame: 0, indices: [27], colors: [parseHex(RED)] },
      { layerId: 'l1', frame: 0, indices: [27], colors: [parseHex(BLUE)] },
    ])
  })

  it('the arrays given to a listener do not change after later edits', () => {
    const s = make()
    const { changes } = listen(s)
    s.beginStroke({ x: 0, y: 0 })
    s.strokeTo({ x: 2, y: 0 })
    s.cancelStroke()
    paint(s, RED, 3, 3)
    const kept = changes.slice()
    const copies = kept.map(plain)

    paint(s, BLUE, 1, 0)
    s.undo()
    s.undo()
    s.redo()
    paint(s, BLUE, 3, 3)

    expect(kept.map(plain)).toEqual(copies)
  })

  it('unsubscribe stops it; opening or creating a document never fires it', () => {
    const s = make()
    const { changes, unsubscribe } = listen(s)

    s.openDocument(make().getSnapshot().document)
    s.newDocument(4, 4)
    expect(changes).toEqual([])

    unsubscribe()
    paint(s, RED, 0, 0)
    expect(changes).toEqual([])
  })
})

describe('applyRemotePixels', () => {
  it('writes the pixels and redraws only their bounds', () => {
    const s = make()
    const revision = s.getSnapshot().revision

    const result = s.applyRemotePixels([remote(s, [9, 18], [parseHex(RED), parseHex(BLUE)])])

    expect(result).toEqual({ ok: true, value: undefined })
    expect([px(s, 1, 1), px(s, 2, 2)]).toEqual([parseHex(RED), parseHex(BLUE)])
    expect(s.getSnapshot()).toMatchObject({
      revision: revision + 1,
      dirty: { x: 1, y: 1, w: 2, h: 2 },
    })
  })

  it('adds no history entry, no recent color and fires no listener', () => {
    const s = make()
    s.setActiveColor(BLUE)
    s.beginStroke({ x: 0, y: 0 })
    s.endStroke()
    const recent = s.getSnapshot().recentColors
    const listener = vi.fn()
    s.subscribePixels(listener)

    s.applyRemotePixels([remote(s, [9], [parseHex(RED)])])
    s.undo()

    expect(px(s, 1, 1)).toBe(parseHex(RED))
    expect(px(s, 0, 0)).toBe(0)
    expect(s.getSnapshot().canUndo).toBe(false)
    expect(s.getSnapshot().recentColors).toBe(recent)
    expect(listener.mock.calls.map(([change]) => plain(change))).toEqual([
      { layerId: 'l1', frame: 0, indices: [0], colors: [0] },
    ])
  })

  it.each([
    ['an unknown layer', { layerId: 'nope' }, 'unknown layer: nope'],
    ['an unknown frame', { frame: 1 }, 'unknown frame: 1'],
    [
      'an index outside the canvas',
      { indices: Uint32Array.from([9, 64]) },
      'a pixel index is outside the canvas',
    ],
    ['unequal lengths', { colors: Uint32Array.from([1]) }, 'indices and colors differ in length'],
  ])('rejects %s and writes nothing', (_, patch, error) => {
    const s = make()
    const revision = s.getSnapshot().revision

    const result = s.applyRemotePixels([
      { ...remote(s, [9, 10], [parseHex(RED), parseHex(RED)]), ...patch },
    ])

    expect(result).toEqual({ ok: false, error: `1 of 1 changes skipped: ${error}` })
    expect([px(s, 1, 1), px(s, 2, 1)]).toEqual([0, 0])
    expect(s.getSnapshot().revision).toBe(revision)
  })

  it('rejects more pixels than the canvas can hold and writes nothing', () => {
    const s = make()
    const revision = s.getSnapshot().revision
    const tooMany = new Uint32Array(LIMITS.maxSide ** 2 + 1)

    const result = s.applyRemotePixels([
      { layerId: layerId(s), frame: 0, indices: tooMany, colors: tooMany },
    ])

    expect(result).toEqual({
      ok: false,
      error: `1 of 1 changes skipped: at most ${LIMITS.maxSide ** 2} pixels per change`,
    })
    expect(s.getSnapshot().revision).toBe(revision)
  })

  it('a batch on frames 0 and 2 while frame 1 is active commits once', () => {
    const s = make()
    s.addFrame()
    s.addFrame()
    s.setActiveFrame(1)
    const revision = s.getSnapshot().revision

    const result = s.applyRemotePixels([
      remote(s, [9], [parseHex(RED)], 0),
      remote(s, [18], [parseHex(BLUE)], 2),
    ])

    expect(result.ok).toBe(true)
    expect(s.getSnapshot()).toMatchObject({
      revision: revision + 1,
      dirtyFrames: [0, 2],
      dirty: { x: 1, y: 1, w: 2, h: 2 },
    })
    expect([px(s, 1, 1, 0), px(s, 2, 2, 2)]).toEqual([parseHex(RED), parseHex(BLUE)])
  })

  it.each([
    ['an unknown layer', { layerId: 'nope' }, 'unknown layer: nope'],
    [
      'an index outside the canvas',
      { indices: Uint32Array.from([64]) },
      'a pixel index is outside the canvas',
    ],
  ])('a batch with %s skips only that change', (_, bad, error) => {
    const s = make()
    const revision = s.getSnapshot().revision

    const result = s.applyRemotePixels([
      { ...remote(s, [10], [parseHex(BLUE)]), ...bad },
      remote(s, [9], [parseHex(RED)]),
    ])

    expect(result).toEqual({ ok: false, error: `1 of 2 changes skipped: ${error}` })
    expect([px(s, 1, 1), px(s, 2, 1)]).toEqual([parseHex(RED), 0])
    expect(s.getSnapshot().revision).toBe(revision + 1)
  })

  it('counts every skipped change and names the first reason', () => {
    const s = make()

    const result = s.applyRemotePixels([
      { ...remote(s, [10], [parseHex(BLUE)]), layerId: 'nope' },
      { ...remote(s, [10], [parseHex(BLUE)]), frame: 5 },
      remote(s, [9], [parseHex(RED)]),
    ])

    expect(result).toEqual({ ok: false, error: '2 of 3 changes skipped: unknown layer: nope' })
    expect(px(s, 1, 1)).toBe(parseHex(RED))
  })

  it('an empty batch does not commit', () => {
    const s = make()
    const revision = s.getSnapshot().revision

    expect(s.applyRemotePixels([]).ok).toBe(true)
    expect(s.getSnapshot().revision).toBe(revision)
  })

  it('a local stroke gives the active frame as dirtyFrames', () => {
    const s = make()
    s.addFrame()
    s.setActiveFrame(1)

    s.beginStroke({ x: 0, y: 0 })
    s.endStroke()

    expect(s.getSnapshot().dirtyFrames).toEqual([1])
  })
})

describe('setSessionLock', () => {
  it('is off by default; turning it on ends the stroke and clears undo and redo', () => {
    const s = make()
    expect(s.getSnapshot().sessionLocked).toBe(false)
    paint(s, RED, 0, 0)
    paint(s, BLUE, 1, 0)
    s.undo()
    s.beginStroke({ x: 5, y: 5 })

    s.setSessionLock(true)
    s.strokeTo({ x: 7, y: 5 })

    expect(s.getSnapshot()).toMatchObject({ sessionLocked: true, canUndo: false, canRedo: false })
    expect([px(s, 5, 5), px(s, 6, 5)]).toEqual([parseHex('#000000ff'), 0])
  })

  it('refuses structure, fps, palette and document changes', () => {
    const s = make()
    s.setSessionLock(true)
    const before = s.getSnapshot()
    const doc = make().getSnapshot().document

    expect([
      s.addLayer('Sky'),
      s.deleteLayer('l1'),
      s.renameLayer('l1', 'Sky'),
      s.moveLayer('l1', 0),
      s.setLayerVisible('l1', false),
      s.addFrame(),
      s.duplicateFrame(),
      s.deleteFrame(),
      s.moveFrame(1),
      s.setFps(12),
      s.addPaletteColor('#123456ff'),
      s.newDocument(4, 4),
    ]).toEqual(Array(12).fill(LOCKED))
    s.removePaletteColor(before.document.palette[0] ?? RED)
    s.clearPalette()
    s.openDocument(doc)

    expect(s.getSnapshot()).toBe(before)
  })

  it('still allows drawing, undo/redo, active layer and frame, onion skin, play and remote pixels', () => {
    const s = make()
    s.addLayer('Sky')
    s.addFrame()
    s.setSessionLock(true)

    paint(s, RED, 0, 0)
    s.beginStroke({ x: 1, y: 0 })
    s.endStroke()
    expect(s.undo()).toBe(true)
    expect(s.redo()).toBe(true)
    expect(s.setActiveLayer('l1')).toEqual({ ok: true, value: undefined })
    s.setActiveFrame(0)
    s.setOnionSkin(true)
    expect(s.setPlaying(true)).toEqual({ ok: true, value: undefined })
    expect(s.applyRemotePixels([remote(s, [2], [parseHex(BLUE)])]).ok).toBe(true)

    expect(s.getSnapshot()).toMatchObject({
      activeLayerId: 'l1',
      activeFrame: 0,
      onionSkin: true,
      playing: true,
    })
    expect(px(s, 2, 0)).toBe(parseHex(BLUE))
  })

  it('turning it off allows the locked methods again', () => {
    const s = make()
    s.setSessionLock(true)

    s.setSessionLock(false)

    expect(s.getSnapshot().sessionLocked).toBe(false)
    expect(s.addFrame()).toEqual({ ok: true, value: undefined })
  })
})

describe('undo and redo dirtyFrames', () => {
  it('name the frame the step drew on, not the active one', () => {
    const s = make()
    s.addFrame()
    s.addFrame()
    s.setActiveFrame(0)
    s.beginStroke({ x: 0, y: 0 })
    s.endStroke()
    s.setActiveFrame(2)

    s.undo()
    expect(s.getSnapshot()).toMatchObject({ activeFrame: 0, dirtyFrames: [0] })

    s.setActiveFrame(2)
    s.redo()
    expect(s.getSnapshot()).toMatchObject({ activeFrame: 0, dirtyFrames: [0] })
  })
})
