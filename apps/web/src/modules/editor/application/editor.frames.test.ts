import type { Op } from '@dotto/contract'
import { describe, expect, it, vi } from 'vitest'
import { celOf, frameCount } from '../domain/layer.ts'
import { readPixel } from '../domain/pixel-tiles.ts'
import type { DocumentStore } from './editor.ports.ts'
import {
  createEditorService,
  type EditorDeps,
  type EditorService,
  LOCKED_MESSAGE,
} from './editor.service.ts'

const RED = '#ff0000ff'
const BLUE = '#0000ffff'

const makeDeps = (): EditorDeps & { setTimer: ReturnType<typeof vi.fn> } => {
  let n = 0
  let ms = Date.parse('2026-11-28T10:00:00.000Z')
  const store: DocumentStore = { save: async () => {}, load: async () => ({ status: 'empty' }) }
  return {
    now: () => {
      ms += 1000
      return new Date(ms)
    },
    newId: () => `l${++n}`,
    store,
    setTimer: vi.fn(() => undefined),
    clearTimer: () => undefined,
  }
}

const make = (size = { width: 8, height: 8 }) => {
  const deps = makeDeps()
  return { deps, s: createEditorService(deps, size) }
}

const dot = (x: number, color = RED, layer = 'l1'): Op => ({
  op: 'pixels',
  layer,
  color,
  points: [{ x, y: 0 }],
})

/** Pixel (x, 0) of one layer (the first by default) in one frame. */
const pixelOf = (s: EditorService, frame: number, x: number, layerIndex = 0): number => {
  const layer = s.getSnapshot().document.layers[layerIndex]
  if (!layer) throw new Error('no layer')
  return readPixel(celOf(layer, frame).pixels, x, 0)
}

const celCounts = (s: EditorService): number[] =>
  s.getSnapshot().document.layers.map((l) => l.cels.length)

// Three frames, frame i holds one red dot at x = i.
const threeMarkedFrames = (): ReturnType<typeof make> => {
  const made = make()
  made.s.applyOps([dot(0)], 'user')
  made.s.addFrame()
  made.s.applyOps([dot(1)], 'user')
  made.s.addFrame()
  made.s.applyOps([dot(2)], 'user')
  return made
}

/** Five frames, frame i holds one red dot at x = i. */
const fiveMarkedFrames = (): ReturnType<typeof make> => {
  const made = make()
  made.s.applyOps([dot(0)], 'user')
  for (const x of [1, 2, 3, 4]) {
    made.s.addFrame()
    made.s.applyOps([dot(x)], 'user')
  }
  return made
}

/** The dot x of each frame, so [1, 2, 3, 0, 4] reads "frame 0 moved to 3". */
const frameOrder = (s: EditorService, layerIndex = 0): number[] =>
  [0, 1, 2, 3, 4].map((frame) =>
    [0, 1, 2, 3, 4].findIndex((x) => pixelOf(s, frame, x, layerIndex) !== 0),
  )

describe('frames', () => {
  it('a new service: 1 frame, frame 0 active, onion off, fps 8', () => {
    const { s } = make()

    const state = s.getSnapshot()

    expect(frameCount(state.document)).toBe(1)
    expect(state).toMatchObject({ activeFrame: 0, onionSkin: false, document: { fps: 8 } })
  })

  it('newDocument and openDocument: reset to frame 0', () => {
    const { s } = threeMarkedFrames()
    const file = s.getSnapshot().document

    s.openDocument(file)
    const opened = s.getSnapshot()
    s.newDocument(16, 16)
    const fresh = s.getSnapshot()

    expect(opened.activeFrame).toBe(0)
    expect(fresh.activeFrame).toBe(0)
    expect(frameCount(fresh.document)).toBe(1)
    expect(fresh.document.fps).toBe(8)
  })

  // -- F2 add --

  it('addFrame: inserts a blank frame after the active one, makes it active, one undo step', () => {
    const { s } = make()
    s.applyOps([dot(0)], 'user')

    expect(s.addFrame()).toEqual({ ok: true, value: undefined })

    const state = s.getSnapshot()
    expect(frameCount(state.document)).toBe(2)
    expect(state.activeFrame).toBe(1)
    expect([pixelOf(s, 0, 0), pixelOf(s, 1, 0)]).toEqual([0xff0000ff, 0])
    expect(s.undo()).toBe(true)
    expect(frameCount(s.getSnapshot().document)).toBe(1)
    expect(s.getSnapshot().activeFrame).toBe(0)
    expect(pixelOf(s, 0, 0)).toBe(0xff0000ff)
  })

  it('addFrame: on a middle frame, the new frame lands right after it', () => {
    const { s } = threeMarkedFrames()
    s.setActiveFrame(0)

    s.addFrame()

    expect(s.getSnapshot().activeFrame).toBe(1)
    expect([pixelOf(s, 0, 0), pixelOf(s, 2, 1), pixelOf(s, 3, 2)]).toEqual([
      0xff0000ff, 0xff0000ff, 0xff0000ff,
    ])
    expect([pixelOf(s, 1, 0), pixelOf(s, 1, 1), pixelOf(s, 1, 2)]).toEqual([0, 0, 0])
  })

  // -- F3 duplicate --

  it('duplicateFrame: copies the active frame after it; drawing on the copy never changes the source', () => {
    const { s } = make()
    s.addFrame()
    s.applyOps([dot(3)], 'user')

    expect(s.duplicateFrame().ok).toBe(true)
    expect(s.getSnapshot().activeFrame).toBe(2)
    expect(pixelOf(s, 2, 3)).toBe(0xff0000ff)

    s.applyOps([dot(3, BLUE), dot(4, BLUE)], 'user')

    expect([pixelOf(s, 1, 3), pixelOf(s, 1, 4)]).toEqual([0xff0000ff, 0])
    expect([pixelOf(s, 2, 3), pixelOf(s, 2, 4)]).toEqual([0x0000ffff, 0x0000ffff])
  })

  it('duplicateFrame: the copy shares no tile array with the source', () => {
    const { s } = make({ width: 130, height: 70 })
    s.applyOps([dot(0), dot(100)], 'user')

    s.duplicateFrame()

    const layer = s.getSnapshot().document.layers[0]
    if (!layer) throw new Error('no layer')
    const source = celOf(layer, 0).pixels.tiles.filter((t) => t !== undefined)
    const copy = celOf(layer, 1).pixels.tiles.filter((t) => t !== undefined)
    expect(copy).toHaveLength(2)
    expect(copy.some((tile) => source.includes(tile))).toBe(false)
  })

  // -- F4 delete --

  it('deleteFrame: removes the active frame, the next one takes its place; undo brings it back active', () => {
    const { s } = threeMarkedFrames()
    s.setActiveFrame(1)

    expect(s.deleteFrame().ok).toBe(true)

    expect(frameCount(s.getSnapshot().document)).toBe(2)
    expect(s.getSnapshot().activeFrame).toBe(1)
    expect([pixelOf(s, 0, 0), pixelOf(s, 1, 2)]).toEqual([0xff0000ff, 0xff0000ff])
    expect(s.undo()).toBe(true)
    expect(frameCount(s.getSnapshot().document)).toBe(3)
    expect(s.getSnapshot().activeFrame).toBe(1)
    expect(pixelOf(s, 1, 1)).toBe(0xff0000ff)
  })

  it('deleteFrame: on the last frame, the new last frame becomes active', () => {
    const { s } = threeMarkedFrames()

    s.deleteFrame()

    expect(s.getSnapshot().activeFrame).toBe(1)
    expect(pixelOf(s, 1, 1)).toBe(0xff0000ff)
  })

  it('deleteFrame: the only frame is refused and nothing changes', () => {
    const { s } = make()
    const before = s.getSnapshot()

    expect(s.deleteFrame()).toEqual({ ok: false, error: 'cannot delete the only frame' })
    expect(s.getSnapshot()).toBe(before)
  })

  // -- Move --

  it('moveFrame: swaps with the neighbour, the active frame follows, undo restores the order', () => {
    const { s } = threeMarkedFrames()
    s.setActiveFrame(0)

    expect(s.moveFrame(1).ok).toBe(true)

    expect(s.getSnapshot().activeFrame).toBe(1)
    expect([pixelOf(s, 0, 1), pixelOf(s, 1, 0)]).toEqual([0xff0000ff, 0xff0000ff])
    expect(s.undo()).toBe(true)
    expect(s.getSnapshot().activeFrame).toBe(0)
    expect([pixelOf(s, 0, 0), pixelOf(s, 1, 1)]).toEqual([0xff0000ff, 0xff0000ff])
  })

  it('moveFrame: at either edge returns an error and changes nothing', () => {
    const { s } = threeMarkedFrames()
    const atLast = s.getSnapshot()

    expect(s.moveFrame(1).ok).toBe(false)
    expect(s.getSnapshot()).toBe(atLast)
    s.setActiveFrame(0)
    expect(s.moveFrame(-1).ok).toBe(false)
  })

  it('moveFrameTo: moves frame 0 to 3 with splice order, the moved frame becomes active', () => {
    const { s } = fiveMarkedFrames()

    expect(s.moveFrameTo(0, 3).ok).toBe(true)

    expect(frameOrder(s)).toEqual([1, 2, 3, 0, 4])
    expect(s.getSnapshot().activeFrame).toBe(3)
  })

  it('moveFrameTo: moves backward', () => {
    const { s } = fiveMarkedFrames()

    s.moveFrameTo(4, 1)

    expect(frameOrder(s)).toEqual([0, 4, 1, 2, 3])
    expect(s.getSnapshot().activeFrame).toBe(1)
  })

  it('moveFrameTo: moves every layer', () => {
    const { s } = fiveMarkedFrames()
    const added = s.addLayer()
    if (!added.ok) throw new Error(added.error)
    for (const x of [0, 1, 2, 3, 4]) {
      s.setActiveFrame(x)
      s.applyOps([dot(x, BLUE, added.value)], 'user')
    }

    s.moveFrameTo(0, 3)

    expect(celCounts(s)).toEqual([5, 5])
    expect(frameOrder(s, 0)).toEqual([1, 2, 3, 0, 4])
    expect(frameOrder(s, 1)).toEqual([1, 2, 3, 0, 4])
  })

  it('moveFrameTo: one undo step restores order and active frame; redo moves again', () => {
    const { s } = fiveMarkedFrames()
    s.setActiveFrame(2)
    s.moveFrameTo(0, 3)

    expect(s.undo()).toBe(true)
    expect(frameOrder(s)).toEqual([0, 1, 2, 3, 4])
    expect(s.getSnapshot().activeFrame).toBe(2)
    expect(s.redo()).toBe(true)
    expect(frameOrder(s)).toEqual([1, 2, 3, 0, 4])
    expect(s.getSnapshot().activeFrame).toBe(3)
  })

  it('moveFrameTo: same index is ok and adds no undo step', () => {
    const { s } = fiveMarkedFrames()
    const before = s.getSnapshot()

    expect(s.moveFrameTo(2, 2).ok).toBe(true)
    expect(s.getSnapshot()).toBe(before)
    s.undo()
    expect(pixelOf(s, 4, 4)).toBe(0)
    expect(frameOrder(s).slice(0, 4)).toEqual([0, 1, 2, 3])
  })

  it('moveFrameTo: out of range or non-integer returns an error and changes nothing', () => {
    const { s } = fiveMarkedFrames()
    const before = s.getSnapshot()

    for (const [from, to] of [
      [-1, 0],
      [0, 5],
      [0.5, 1],
      [0, -1],
      [0, 1.5],
      [5, 0],
      [Number.NaN, 0],
      [0, Number.NaN],
      [Number.POSITIVE_INFINITY, 0],
      [0, Number.POSITIVE_INFINITY],
    ] as const) {
      expect(s.moveFrameTo(from, to)).toEqual({ ok: false, error: 'frame index must be 0 to 4' })
    }
    expect(s.getSnapshot()).toBe(before)
  })

  it('moveFrameTo: locked returns the lock message', () => {
    const { s } = fiveMarkedFrames()
    s.setSessionLock(true)

    expect(s.moveFrameTo(0, 3)).toEqual({ ok: false, error: LOCKED_MESSAGE })
  })

  // -- Invariant: every layer has frameCount cels --

  it('every layer holds frameCount cels after each frame op, undo and redo', () => {
    const { s } = make()
    s.addLayer()
    const counts: number[][] = []
    const record = (): void => {
      counts.push(celCounts(s))
      expect(s.getSnapshot().activeFrame).toBeLessThan(frameCount(s.getSnapshot().document))
    }

    s.addFrame()
    record()
    s.duplicateFrame()
    record()
    s.addLayer()
    record()
    s.moveFrame(-1)
    record()
    s.deleteFrame()
    record()
    while (s.undo()) record()
    while (s.redo()) record()

    const isUniform = counts.every((row) => row.every((n) => n === row[0]))
    expect(isUniform).toBe(true)
    expect(celCounts(s)).toEqual([2, 2, 2])
  })

  // -- F5 undo across frames --

  it('undo of a stroke on frame 0 while frame 2 is active removes it and shows frame 0', () => {
    const { s } = make()
    s.addFrame()
    s.addFrame()
    s.setActiveFrame(0)
    s.beginStroke({ x: 5, y: 0 })
    s.endStroke()
    s.setActiveFrame(2)

    expect(s.undo()).toBe(true)

    expect(pixelOf(s, 0, 5)).toBe(0)
    expect(s.getSnapshot()).toMatchObject({ activeFrame: 0, dirty: 'all' })
  })

  it('redo of a stroke moves the view back to the frame it drew on', () => {
    const { s } = make()
    s.addFrame()
    s.applyOps([dot(2)], 'user')
    s.undo()
    s.setActiveFrame(0)

    s.redo()

    expect(s.getSnapshot().activeFrame).toBe(1)
    expect(pixelOf(s, 1, 2)).toBe(0xff0000ff)
    expect(pixelOf(s, 0, 2)).toBe(0)
  })

  // -- F6 caps --

  it('addFrame and duplicateFrame: a 2000x2000 document with 4 frames refuses a 5th, naming the limit', () => {
    const { s } = make({ width: 2000, height: 2000 })
    for (let i = 0; i < 3; i++) s.addFrame()
    const before = s.getSnapshot()

    const added = s.addFrame()
    const duplicated = s.duplicateFrame()

    const error = { ok: false, error: 'a 2000x2000 document has at most 4 frames' }
    expect(added).toEqual(error)
    expect(duplicated).toEqual(error)
    expect(s.getSnapshot()).toBe(before)
    expect(frameCount(before.document)).toBe(4)
  })

  it('addFrame: a small document stops at maxFrames (64)', () => {
    const { s } = make()
    for (let i = 1; i < 64; i++) s.addFrame()

    expect(frameCount(s.getSnapshot().document)).toBe(64)
    expect(s.addFrame()).toEqual({ ok: false, error: 'a 8x8 document has at most 64 frames' })
  })

  it('addFrame: 2000x2000 with 3 layers refuses a 3rd frame (max 2)', () => {
    const { s } = make({ width: 2000, height: 2000 })
    s.addLayer()
    s.addLayer()
    s.addFrame()

    expect(s.addFrame()).toEqual({
      ok: false,
      error: 'a 2000x2000 document with 3 layers has at most 2 frames',
    })
  })

  it('addLayer: 2000x2000 with 4 frames allows one more layer, then refuses naming the cap', () => {
    const { s } = make({ width: 2000, height: 2000 })
    for (let i = 0; i < 3; i++) s.addFrame()

    expect(s.addLayer().ok).toBe(true)
    expect(s.addLayer()).toEqual({
      ok: false,
      error: 'a 2000x2000 document with 4 frames has at most 2 layers',
    })
  })

  it('addFrame: 2000x2000 with 2 layers and 4 frames names only the frame cap', () => {
    const { s } = make({ width: 2000, height: 2000 })
    s.addLayer()
    for (let i = 0; i < 3; i++) s.addFrame()

    expect(s.addFrame()).toEqual({
      ok: false,
      error: 'a 2000x2000 document has at most 4 frames',
    })
  })

  it('addFrame: 2000x2000 with 8 layers refuses a 2nd frame with a singular message', () => {
    const { s } = make({ width: 2000, height: 2000 })
    for (let i = 0; i < 7; i++) s.addLayer()

    expect(s.addFrame()).toEqual({
      ok: false,
      error: 'a 2000x2000 document with 8 layers has at most 1 frame',
    })
  })

  it('addLayer: 512x512 with 64 frames refuses a 2nd layer with a singular message', () => {
    const { s } = make({ width: 512, height: 512 })
    for (let i = 0; i < 63; i++) s.addFrame()

    expect(s.addLayer()).toEqual({
      ok: false,
      error: 'a 512x512 document with 64 frames has at most 1 layer',
    })
  })

  it('addFrame: 256x256 with 8 layers stops at 61 frames', () => {
    const { s } = make({ width: 256, height: 256 })
    for (let i = 1; i < 8; i++) s.addLayer()
    for (let i = 1; i < 61; i++) s.addFrame()

    expect(frameCount(s.getSnapshot().document)).toBe(61)
    expect(s.addFrame().ok).toBe(false)
  })

  it('undo on the active frame: dirty is the patch bounds, not all', () => {
    const { s } = make()
    s.applyOps([dot(2)], 'user')

    s.undo()

    expect(s.getSnapshot().dirty).toEqual({ x: 2, y: 0, w: 1, h: 1 })
  })

  it('undo and redo across moveFrame: each draw goes back to the cel it was drawn on', () => {
    const { s } = make()
    s.addFrame()
    s.applyOps([dot(1)], 'user')
    s.moveFrame(-1)
    s.applyOps([dot(5)], 'user')

    for (let i = 0; i < 3; i++) s.undo()
    expect([pixelOf(s, 0, 1), pixelOf(s, 0, 5), pixelOf(s, 1, 1), pixelOf(s, 1, 5)]).toEqual([
      0, 0, 0, 0,
    ])
    for (let i = 0; i < 3; i++) s.redo()

    expect([pixelOf(s, 0, 1), pixelOf(s, 0, 5)]).toEqual([0xff0000ff, 0xff0000ff])
    expect([pixelOf(s, 1, 1), pixelOf(s, 1, 5)]).toEqual([0, 0])
  })

  it('undo and redo across deleteFrame: each pixel returns to its own cel', () => {
    const { s } = make()
    s.applyOps([dot(1)], 'user')
    s.addFrame()
    s.applyOps([dot(5)], 'user')
    s.setActiveFrame(0)
    s.deleteFrame()

    s.undo()
    expect([pixelOf(s, 0, 1), pixelOf(s, 1, 5)]).toEqual([0xff0000ff, 0xff0000ff])
    expect([pixelOf(s, 0, 5), pixelOf(s, 1, 1)]).toEqual([0, 0])
    s.redo()
    expect(frameCount(s.getSnapshot().document)).toBe(1)
    expect(pixelOf(s, 0, 5)).toBe(0xff0000ff)
    s.undo()
    s.undo()
    s.undo()
    s.redo()
    s.redo()
    s.redo()
    s.redo()
    expect(pixelOf(s, 0, 5)).toBe(0xff0000ff)
    expect(pixelOf(s, 0, 1)).toBe(0)
  })

  it('openDocument: throws on a cel count mismatch, no frames or a bad fps', () => {
    const { s } = make()
    s.addFrame()
    s.addLayer()
    const doc = s.getSnapshot().document
    const [first, second] = doc.layers
    if (!first || !second) throw new Error('no layers')
    const open =
      (layers: typeof doc.layers, fps = doc.fps) =>
      () =>
        s.openDocument({ ...doc, layers, fps })

    expect(open([first, { ...second, cels: second.cels.slice(1) }])).toThrow()
    expect(open([{ ...first, cels: [] }])).toThrow()
    expect(open(doc.layers, 0)).toThrow()
    expect(open(doc.layers, 1.5)).toThrow()
  })

  it('openDocument: throws on an over-budget document and leaves the editor untouched', () => {
    const { s } = make({ width: 2000, height: 2000 })
    s.addFrame()
    const base = s.getSnapshot().document
    const [first] = base.layers
    if (!first) throw new Error('no layers')
    const cel = first.cels[0]
    if (!cel) throw new Error('no cel')
    const layers = (n: number, frames: number) =>
      Array.from({ length: n }, (_, i) => ({
        ...first,
        id: `l${i}`,
        cels: Array.from({ length: frames }, () => cel),
      }))
    const before = s.getSnapshot()

    expect(() => s.openDocument({ ...base, layers: layers(3, 3) })).toThrow()
    expect(() => s.openDocument({ ...base, layers: layers(9, 1) })).toThrow()
    expect(s.getSnapshot()).toBe(before)
    s.setOnionSkin(true)
    expect(s.getSnapshot()).toMatchObject({
      onionSkin: true,
      activeFrame: 1,
      activeLayerId: 'l1',
      canUndo: true,
    })
    expect(() => s.openDocument({ ...base, layers: layers(8, 1) })).not.toThrow()
  })

  it('openDocument: throws on 9 layers when only maxLayers binds', () => {
    const { s } = make()
    const base = s.getSnapshot().document
    const [first] = base.layers
    if (!first) throw new Error('no layers')
    const layers = Array.from({ length: 9 }, (_, i) => ({ ...first, id: `x${i}` }))

    expect(() => s.openDocument({ ...base, layers })).toThrow('over the size budget')
  })

  // -- View-only changes --

  it('setActiveFrame and setOnionSkin: redraw all, keep modifiedAt and schedule no save', () => {
    const { s, deps } = make()
    s.addFrame()
    deps.setTimer.mockClear()
    const before = s.getSnapshot()

    s.setActiveFrame(0)
    const framed = s.getSnapshot()
    s.setOnionSkin(true)
    const onion = s.getSnapshot()

    expect(framed).toMatchObject({ activeFrame: 0, revision: before.revision + 1, dirty: 'all' })
    expect(onion).toMatchObject({ onionSkin: true, revision: before.revision + 2, dirty: 'all' })
    expect(onion.reveal).toBeUndefined()
    expect(onion.document.modifiedAt).toBe(before.document.modifiedAt)
    expect(deps.setTimer).not.toHaveBeenCalled()
  })

  it('setActiveFrame: ignores out-of-range and non-integer indexes', () => {
    const { s } = make()
    s.addFrame()
    const before = s.getSnapshot()

    for (const index of [-1, 2, 0.5, Number.NaN]) s.setActiveFrame(index)

    expect(s.getSnapshot()).toBe(before)
  })

  it('setActiveFrame: ends an open stroke first, as its own undo step', () => {
    const { s } = make()
    s.addFrame()
    s.beginStroke({ x: 1, y: 0 })

    s.setActiveFrame(0)
    s.strokeTo({ x: 3, y: 0 })

    expect(pixelOf(s, 1, 1)).toBe(0x000000ff)
    expect(pixelOf(s, 0, 3)).toBe(0)
    expect(s.undo()).toBe(true)
    expect(pixelOf(s, 1, 1)).toBe(0)
  })

  // -- FPS --

  it('setFps: changes fps and schedules a save, with no undo entry', () => {
    const { s, deps } = make()

    expect(s.setFps(12)).toEqual({ ok: true, value: undefined })

    expect(s.getSnapshot().document.fps).toBe(12)
    expect(deps.setTimer).toHaveBeenCalled()
    expect(s.getSnapshot().canUndo).toBe(false)
  })

  it('setFps: refuses 0, 31 and 1.5', () => {
    const { s } = make()

    for (const fps of [0, 31, 1.5]) {
      expect(s.setFps(fps)).toEqual({ ok: false, error: 'fps must be an integer from 1 to 30' })
    }
    expect(s.getSnapshot().document.fps).toBe(8)
  })

  // -- F10 active frame for AI and reads --

  it('applyOps from the AI lands on the active frame only, as one undo step', () => {
    const { s } = make()
    s.addFrame()
    s.addFrame()
    s.setActiveFrame(1)

    s.applyOps([dot(1), dot(2), { op: 'fill', layer: 'l1', color: BLUE, at: { x: 5, y: 5 } }], 'ai')

    expect([pixelOf(s, 0, 1), pixelOf(s, 1, 1), pixelOf(s, 2, 1)]).toEqual([0, 0xff0000ff, 0])
    expect(pixelOf(s, 1, 7)).toBe(0x0000ffff)
    expect(pixelOf(s, 0, 7)).toBe(0)
    s.undo()
    expect(pixelOf(s, 1, 1)).toBe(0)
    expect(s.getSnapshot().activeFrame).toBe(1)
  })

  it('getRegion and pickColor read the active frame', () => {
    const { s } = make()
    s.applyOps([dot(0, BLUE)], 'user')
    s.addFrame()
    s.applyOps([dot(0)], 'user')

    const onFrame1 = s.getRegion({ layer: 'l1', x: 0, y: 0, w: 1, h: 1 })
    s.setActiveFrame(0)
    const onFrame0 = s.getRegion({ layer: 'l1', x: 0, y: 0, w: 1, h: 1 })
    s.pickColor({ x: 0, y: 0 })

    expect(onFrame1).toEqual({ ok: true, value: [['#ff0000ff']] })
    expect(onFrame0).toEqual({ ok: true, value: [['#0000ffff']] })
    expect(s.getSnapshot().activeColor).toBe('#0000ffff')
  })

  it('addLayer: the new layer has one cel per frame', () => {
    const { s } = make()
    s.addFrame()
    s.addFrame()

    s.addLayer()

    expect(celCounts(s)).toEqual([3, 3])
  })

  it('setPlaying: errors with 1 frame, plays with 2', () => {
    const { s } = make()

    const single = s.setPlaying(true)
    s.addFrame()
    const double = s.setPlaying(true)

    expect(single.ok).toBe(false)
    expect(double.ok).toBe(true)
    expect(s.getSnapshot().playing).toBe(true)
    expect(s.getDocumentInfo()).toMatchObject({ frames: 2, activeFrame: 2, playing: true })
  })

  it('deleting or undoing down to 1 frame stops playback', () => {
    const { s } = make()
    s.addFrame()
    s.setPlaying(true)
    s.deleteFrame()
    const deleted = s.getSnapshot().playing
    s.addFrame()
    s.setPlaying(true)
    s.undo()

    expect(deleted).toBe(false)
    expect(s.getSnapshot().playing).toBe(false)
  })

  it('newDocument and openDocument stop playback', () => {
    const { s } = threeMarkedFrames()
    const file = s.getSnapshot().document

    s.setPlaying(true)
    s.openDocument(file)
    const opened = s.getSnapshot().playing
    s.setPlaying(true)
    s.newDocument(16, 16)

    expect(opened).toBe(false)
    expect(s.getSnapshot().playing).toBe(false)
  })
})
