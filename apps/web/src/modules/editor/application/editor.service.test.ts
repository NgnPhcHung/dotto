import type { Op } from '@dotto/contract'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { DEFAULT_PALETTE } from '../domain/default-palette.ts'
import type { HandStep } from '../domain/hand.ts'
import { celOf } from '../domain/layer.ts'
import { readPixel, TILE, tileBytes, toDense } from '../domain/pixel-tiles.ts'
import { createEditorService, type EditorDeps } from './editor.service.ts'

const RED = '#ff0000ff'

const makeDeps = (): EditorDeps => {
  let n = 0
  let ms = Date.parse('2026-11-28T10:00:00.000Z')
  return {
    now: () => {
      ms += 1000
      return new Date(ms)
    },
    newId: () => {
      n += 1
      return `l${n}`
    },
    setTimer: () => undefined,
    clearTimer: () => undefined,
  }
}

const makeService = () => createEditorService(makeDeps(), { width: 8, height: 8 })

const isInstant = (step: HandStep | undefined) => step?.delays.subarray(1).every((ms) => ms === 0)

const firstLayer = (service: ReturnType<typeof makeService>) => {
  const layer = service.getSnapshot().document.layers[0]
  if (!layer) throw new Error('no layer')
  return layer
}

const pixelAt = (service: ReturnType<typeof makeService>, x: number, y: number): number =>
  readPixel(celOf(firstLayer(service), 0).pixels, x, y)

describe('createEditorService', () => {
  it('defaults: 32x32, one "Layer 1", black, pencil, clean history', () => {
    const state = createEditorService(makeDeps()).getSnapshot()

    expect(state.document).toMatchObject({ width: 32, height: 32, palette: DEFAULT_PALETTE })
    expect(state.document.layers.map((l) => l.name)).toEqual(['Layer 1'])
    expect(state).toMatchObject({
      activeLayerId: 'l1',
      activeColor: '#000000ff',
      activeTool: 'pencil',
      canUndo: false,
      canRedo: false,
      revision: 0,
      dirty: 'all',
      saveError: false,
    })
  })

  it('getSnapshot: same object between changes, a new one after a change', () => {
    const service = makeService()
    const first = service.getSnapshot()

    expect(service.getSnapshot()).toBe(first)
    service.setActiveTool('fill')
    expect(service.getSnapshot()).not.toBe(first)
    expect(service.getSnapshot()).toBe(service.getSnapshot())
  })

  it('subscribe: listener is called once per change and not after unsubscribe', () => {
    const service = makeService()
    const listener = vi.fn()
    const unsubscribe = service.subscribe(listener)

    service.applyOps([{ op: 'pixels', layer: 'l1', color: RED, points: [{ x: 1, y: 1 }] }], 'user')
    service.addLayer()
    service.undo()
    unsubscribe()
    service.redo()

    expect(listener).toHaveBeenCalledTimes(3)
  })

  // -- Review Focus 2 --

  it('deleteLayer: refuses to delete the only layer and leaves state unchanged', () => {
    const service = makeService()
    const before = service.getSnapshot()

    const result = service.deleteLayer('l1')

    expect(result.ok).toBe(false)
    expect(service.getSnapshot()).toBe(before)
  })

  it('addLayer: refuses a 9th layer and leaves state unchanged', () => {
    const service = makeService()
    for (let i = 0; i < 7; i++) service.addLayer()
    const before = service.getSnapshot()

    const result = service.addLayer()

    expect(before.document.layers).toHaveLength(8)
    expect(result.ok).toBe(false)
    expect(service.getSnapshot()).toBe(before)
  })

  // -- Review Focus 4 --

  it('applyOps: an unknown layer id rejects the whole AI batch with ops[i] paths', () => {
    const service = makeService()
    const before = service.getSnapshot()
    const pixelsBefore = toDense(celOf(firstLayer(service), 0).pixels)

    const result = service.applyOps(
      [
        { op: 'pixels', layer: 'l1', color: RED, points: [{ x: 0, y: 0 }] },
        { op: 'fill', layer: 'ghost', color: RED, at: { x: 0, y: 0 } },
      ],
      'ai',
    )

    expect(result).toEqual({
      ok: false,
      errors: [{ path: 'ops[1].layer', message: expect.any(String) }],
    })
    expect(toDense(celOf(firstLayer(service), 0).pixels)).toEqual(pixelsBefore)
    expect(service.getSnapshot()).toBe(before)
  })

  it('applyOps: an out-of-bounds point rejects the whole AI batch with ops[i] paths', () => {
    const service = makeService()
    const pixelsBefore = toDense(celOf(firstLayer(service), 0).pixels)

    const result = service.applyOps(
      [
        {
          op: 'rect',
          layer: 'l1',
          color: RED,
          from: { x: 0, y: 0 },
          to: { x: 3, y: 3 },
          filled: true,
        },
        {
          op: 'pixels',
          layer: 'l1',
          color: RED,
          points: [
            { x: 2, y: 2 },
            { x: 8, y: 0 },
          ],
        },
        { op: 'line', layer: 'l1', color: RED, from: { x: 0, y: 0 }, to: { x: 0, y: 9 } },
      ],
      'ai',
    )

    expect(result).toEqual({
      ok: false,
      errors: [
        { path: 'ops[1].points[1]', message: expect.any(String) },
        { path: 'ops[2].to', message: expect.any(String) },
      ],
    })
    expect(toDense(celOf(firstLayer(service), 0).pixels)).toEqual(pixelsBefore)
    expect(service.getSnapshot().canUndo).toBe(false)
  })

  it('applyOps: a bad color in op 1 rejects the whole batch with the ops[1].color path', () => {
    const service = makeService()
    const pixelsBefore = toDense(celOf(firstLayer(service), 0).pixels)

    const result = service.applyOps(
      [
        { op: 'pixels', layer: 'l1', color: RED, points: [{ x: 0, y: 0 }] },
        { op: 'pixels', layer: 'l1', color: 'red', points: [{ x: 1, y: 0 }] },
      ],
      'ai',
    )

    expect(result).toEqual({
      ok: false,
      errors: [{ path: 'ops[1].color', message: expect.any(String) }],
    })
    expect(toDense(celOf(firstLayer(service), 0).pixels)).toEqual(pixelsBefore)
    expect(service.getSnapshot().canUndo).toBe(false)
  })

  it('applyOps: a valid batch that changes nothing adds no undo step and keeps the revision', () => {
    const service = makeService()
    const before = service.getSnapshot()

    const result = service.applyOps(
      [{ op: 'pixels', layer: 'l1', color: '#00000000', points: [{ x: 3, y: 3 }] }],
      'user',
    )

    expect(result).toEqual({ ok: true, applied: 1 })
    expect(service.getSnapshot()).toMatchObject({ canUndo: false, revision: before.revision })
  })

  it('applyOps: undo of a batch with two ops on the same pixel restores the original color', () => {
    const service = makeService()
    service.applyOps(
      [{ op: 'pixels', layer: 'l1', color: '#0000ff', points: [{ x: 2, y: 2 }] }],
      'user',
    )

    service.applyOps(
      [
        { op: 'pixels', layer: 'l1', color: RED, points: [{ x: 2, y: 2 }] },
        { op: 'fill', layer: 'l1', color: '#00ff00', at: { x: 2, y: 2 } },
      ],
      'ai',
    )
    expect(pixelAt(service, 2, 2)).toBe(0x00ff00ff)
    expect(service.undo()).toBe(true)

    expect(pixelAt(service, 2, 2)).toBe(0x0000ffff)
    expect(pixelAt(service, 0, 0)).toBe(0)
  })

  it('applyOps: rejects a batch over the points cap', () => {
    const service = makeService()
    const points = Array.from({ length: 65_537 }, () => ({ x: 0, y: 0 }))

    const result = service.applyOps([{ op: 'pixels', layer: 'l1', color: RED, points }], 'ai')

    expect(result).toEqual({ ok: false, errors: [{ path: 'ops', message: expect.any(String) }] })
  })

  it('applyOps: an AI batch of 3 ops is one undo step labelled by op count', () => {
    const service = makeService()
    const ops: Op[] = [
      { op: 'pixels', layer: 'l1', color: RED, points: [{ x: 0, y: 0 }] },
      { op: 'line', layer: 'l1', color: '#00ff00', from: { x: 1, y: 1 }, to: { x: 3, y: 1 } },
      { op: 'fill', layer: 'l1', color: '#0000ff', at: { x: 7, y: 7 } },
    ]

    const result = service.applyOps(ops, 'ai')

    expect(result).toEqual({ ok: true, applied: 3 })
    expect(pixelAt(service, 0, 0)).toBe(0xff0000ff)
    expect(pixelAt(service, 2, 1)).toBe(0x00ff00ff)
    expect(pixelAt(service, 7, 7)).toBe(0x0000ffff)
    expect(service.getSnapshot().dirty).toEqual({ x: 0, y: 0, w: 8, h: 8 })

    expect(service.undo()).toBe(true)
    expect(toDense(celOf(firstLayer(service), 0).pixels).every((b) => b === 0)).toBe(true)
    expect(service.getSnapshot().canUndo).toBe(false)
  })

  // -- animate --

  const px = (x: number, y: number, color = RED, layer = 'l1'): Op => ({
    op: 'pixels',
    layer,
    color,
    points: [{ x, y }],
  })
  const BLUE = '#0000ff'

  it('applyOps outside animate leaves reveal undefined, also right after an animated batch', () => {
    const service = makeService()
    service.animate(() => service.applyOps([px(0, 0)], 'ai'))
    expect(service.getSnapshot().reveal?.from).toBe(0)

    service.applyOps([px(1, 0)], 'ai')

    expect(service.getSnapshot().reveal).toBeUndefined()
  })

  it('animate: each op is one step with the colors shown right after it', () => {
    const service = makeService()

    service.animate(() => service.applyOps([px(1, 0), px(1, 0, BLUE)], 'ai'))

    const steps = service.getSnapshot().reveal?.steps ?? []
    expect(steps.map((s) => [[...s.indices], [...s.colors]])).toEqual([
      [[1], [0xff0000ff]],
      [[1], [0x0000ffff]],
    ])
    expect(steps.map((s) => [s.pauseMs, s.delays[0]])).toEqual([
      [2000, 0],
      [undefined, 220],
    ])
  })

  it('animate: every newStage starts a stage, and the call stays one undo step', () => {
    const service = makeService()
    const corner = { x: 0, y: 0 }

    service.animate(() =>
      service.applyOps(
        [
          px(0, 0),
          px(1, 0),
          { ...px(0, 0), newStage: true },
          px(2, 0),
          { op: 'move', layer: 'l1', from: corner, to: corner, by: { x: 0, y: 1 }, newStage: true },
          { ...px(3, 0), newStage: false },
        ],
        'ai',
      ),
    )

    const steps = service.getSnapshot().reveal?.steps ?? []
    expect(steps.map((s) => s.pauseMs)).toEqual([2000, undefined, 2000, 2000, undefined])
    expect(steps.map((s) => s.delays[0])).toEqual([0, 220, 0, 0, 220])
    expect(service.undo()).toBe(true)
    expect(service.getSnapshot().canUndo).toBe(false)
  })

  it('animate: a layer above hides the color of a step', () => {
    const service = makeService()
    const added = service.addLayer('Ink')
    if (!added.ok) throw new Error(added.error)
    service.applyOps([px(1, 0, BLUE, added.value)], 'user')

    service.animate(() => service.applyOps([px(1, 0)], 'ai'))

    expect([...(service.getSnapshot().reveal?.steps[0]?.colors ?? [])]).toEqual([0x0000ffff])
  })

  it('animate: a move and a deleted layer are one instant step each', () => {
    const service = makeService()
    const added = service.addLayer('Ink')
    if (!added.ok) throw new Error(added.error)
    service.applyOps([px(1, 0, BLUE, added.value)], 'user')
    const corner = { x: 1, y: 0 }

    service.animate(() =>
      service.applyOps(
        [{ op: 'move', layer: added.value, from: corner, to: corner, by: { x: 1, y: 0 } }],
        'ai',
      ),
    )
    const moved = service.getSnapshot().reveal?.steps ?? []
    service.animate(() => service.deleteLayer(added.value))
    const deleted = service.getSnapshot().reveal?.steps ?? []

    expect(moved.map((s) => [[...s.indices], [...s.colors]])).toEqual([
      [
        [1, 2],
        [0, 0x0000ffff],
      ],
    ])
    expect(isInstant(moved[0])).toBe(true)
    expect(deleted).toHaveLength(1)
    expect(isInstant(deleted[0])).toBe(true)
    expect(deleted[0]?.colors.every((c) => c === 0)).toBe(true)
  })

  it('animate: a frame switch and a batch in one call keep both steps and the first revision', () => {
    const service = makeService()
    service.addFrame()
    const { revision } = service.getSnapshot()

    service.animate(() => {
      service.setActiveFrame(0)
      service.applyOps([px(0, 0)], 'ai')
    })

    const { reveal } = service.getSnapshot()
    expect(reveal?.from).toBe(revision)
    expect(reveal?.steps.map((s) => s.indices.length)).toEqual([64, 1])
    expect(isInstant(reveal?.steps[0])).toBe(true)
  })

  it('animate: a batch over 1,000,000 pixels is one instant step', () => {
    const service = createEditorService(makeDeps(), { width: 1001, height: 1000 })

    service.animate(() =>
      service.applyOps(
        [px(0, 0, BLUE), { op: 'fill', layer: 'l1', color: RED, at: { x: 5, y: 5 } }],
        'ai',
      ),
    )

    const steps = service.getSnapshot().reveal?.steps ?? []
    expect(steps.map((s) => s.indices.length)).toEqual([1_001_000])
    expect(isInstant(steps[0])).toBe(true)
  })

  it('animate: a batch that changes nothing or fails makes no commit', () => {
    const service = makeService()
    service.applyOps([px(0, 0)], 'user')
    const before = service.getSnapshot().revision

    const same = service.animate(() => service.applyOps([px(0, 0)], 'ai'))
    const bad = service.animate(() => service.applyOps([px(0, 0, RED, 'nope')], 'ai'))

    expect([same.ok, bad.ok]).toEqual([true, false])
    expect(service.getSnapshot().revision).toBe(before)
    expect(service.getSnapshot().reveal).toBeUndefined()
  })

  it('animate: a throw inside stops the recording', () => {
    const service = makeService()
    expect(() =>
      service.animate(() => {
        throw new Error('boom')
      }),
    ).toThrow('boom')

    service.applyOps([px(0, 0)], 'ai')

    expect(service.getSnapshot().reveal).toBeUndefined()
  })

  it("a person's undo and redo end the playback, and the next change does not", () => {
    const service = makeService()
    const ends = () => service.getSnapshot().endsPlayback
    service.applyOps([px(2, 3)], 'user')
    expect(ends()).toBe(false)

    service.undo()
    expect(ends()).toBe(true)
    service.redo()
    expect(ends()).toBe(true)
    service.applyOps([px(0, 0)], 'user')
    expect(ends()).toBe(false)
  })

  it('an AI undo and redo do not end the playback', () => {
    const service = makeService()
    service.applyOps([px(2, 3)], 'user')

    service.animate(() => service.undo())
    expect(service.getSnapshot().endsPlayback).toBe(false)
    service.animate(() => service.redo())
    expect(service.getSnapshot().endsPlayback).toBe(false)
  })

  it('redraw: asks for a full redraw and keeps the drawing and its date', () => {
    const service = makeService()
    service.animate(() => service.applyOps([px(0, 0)], 'ai'))
    const before = service.getSnapshot()

    service.redraw()

    const after = service.getSnapshot()
    expect([after.revision, after.dirty, after.reveal]).toEqual([
      before.revision + 1,
      'all',
      undefined,
    ])
    expect(after.document).toBe(before.document)
  })

  it('applyOps: bumps revision and sets dirty to the patch bounds and modifiedAt to now', () => {
    const service = makeService()
    const before = service.getSnapshot()

    service.applyOps(
      [
        {
          op: 'pixels',
          layer: 'l1',
          color: RED,
          points: [
            { x: 1, y: 2 },
            { x: 3, y: 5 },
          ],
        },
      ],
      'user',
    )

    const after = service.getSnapshot()
    expect(after.revision).toBe(before.revision + 1)
    expect(after.dirty).toEqual({ x: 1, y: 2, w: 3, h: 4 })
    expect(after.document.modifiedAt).not.toBe(before.document.modifiedAt)
    expect(after.document.modifiedAt).toMatch(/^2026-11-28T10:00:\d\d\.000Z$/)
  })

  // -- Layers --

  it('undo of deleteLayer restores the layer, its pixels and the active layer', () => {
    const service = makeService()
    const added = service.addLayer('Ink')
    if (!added.ok) throw new Error(added.error)
    service.applyOps(
      [{ op: 'pixels', layer: added.value, color: RED, points: [{ x: 4, y: 4 }] }],
      'user',
    )

    expect(service.deleteLayer(added.value).ok).toBe(true)
    expect(service.getSnapshot().document.layers.map((l) => l.id)).toEqual(['l1'])
    expect(service.undo()).toBe(true)

    const state = service.getSnapshot()
    const restored = state.document.layers.find((l) => l.id === added.value)
    expect(state.activeLayerId).toBe(added.value)
    expect(state.dirty).toBe('all')
    expect(restored && readPixel(celOf(restored, 0).pixels, 4, 4)).toBe(0xff0000ff)
  })

  it('addLayer: puts the new layer above the active one and makes it active', () => {
    const service = makeService()
    service.addLayer('Top')
    service.setActiveLayer('l1')

    const result = service.addLayer('Middle')

    expect(result).toEqual({ ok: true, value: 'l3' })
    expect(service.getSnapshot().document.layers.map((l) => l.name)).toEqual([
      'Layer 1',
      'Middle',
      'Top',
    ])
    expect(service.getSnapshot().activeLayerId).toBe('l3')
  })

  it('renameLayer and moveLayer: validate input and are undoable', () => {
    const service = makeService()
    service.addLayer('Sky')

    expect(service.renameLayer('l2', '').ok).toBe(false)
    expect(service.renameLayer('l2', 'x'.repeat(33)).ok).toBe(false)
    expect(service.renameLayer('constructor', 'Sea').ok).toBe(false)
    expect(service.moveLayer('l2', 2).ok).toBe(false)

    expect(service.renameLayer('l2', 'Sea').ok).toBe(true)
    expect(service.moveLayer('l2', 0).ok).toBe(true)
    expect(service.getSnapshot().document.layers.map((l) => l.name)).toEqual(['Sea', 'Layer 1'])

    service.undo()
    service.undo()
    expect(service.getSnapshot().document.layers.map((l) => l.name)).toEqual(['Layer 1', 'Sky'])
  })

  it('setLayerVisible: changes the document with dirty "all" and no history', () => {
    const service = makeService()
    const before = service.getSnapshot()

    expect(service.setLayerVisible('l1', false).ok).toBe(true)

    const after = service.getSnapshot()
    expect(after.document.layers[0]?.visible).toBe(false)
    expect(after).toMatchObject({ dirty: 'all', revision: before.revision + 1, canUndo: false })
    expect(service.setLayerVisible('ghost', false).ok).toBe(false)
  })

  it('undo and redo of a layers entry keep the current visibility of the layers', () => {
    const service = makeService()
    service.addLayer('B')
    service.renameLayer('l1', 'Ground')
    service.setLayerVisible('l2', false)

    expect(service.undo()).toBe(true)
    expect(service.getSnapshot().document.layers.map((l) => [l.name, l.visible])).toEqual([
      ['Layer 1', true],
      ['B', false],
    ])
    expect(service.redo()).toBe(true)
    expect(service.getSnapshot().document.layers.map((l) => [l.name, l.visible])).toEqual([
      ['Ground', true],
      ['B', false],
    ])
  })

  it('undo of deleteLayer keeps the current visibility of the other layers', () => {
    const service = makeService()
    service.addLayer('B')
    service.deleteLayer('l2')
    service.setLayerVisible('l1', false)

    expect(service.undo()).toBe(true)

    expect(service.getSnapshot().document.layers.map((l) => [l.id, l.visible])).toEqual([
      ['l1', false],
      ['l2', true],
    ])
  })

  // -- Color and palette --

  it('setActiveColor: stores lowercase #rrggbbaa and rejects a bad hex', () => {
    const service = makeService()

    expect(service.setActiveColor('#FEABC5').ok).toBe(true)
    expect(service.getSnapshot().activeColor).toBe('#feabc5ff')

    const before = service.getSnapshot()
    expect(service.setActiveColor('#ggg000').ok).toBe(false)
    expect(service.getSnapshot()).toBe(before)
  })

  it('palette: no duplicates, removes colors, rejects a bad hex', () => {
    const service = makeService()
    service.clearPalette()

    expect(service.addPaletteColor('#FF0000').ok).toBe(true)
    expect(service.addPaletteColor('#ff0000ff').ok).toBe(false)
    expect(service.addPaletteColor('red').ok).toBe(false)
    expect(service.addPaletteColor('#00ff00').ok).toBe(true)
    service.removePaletteColor('#FF0000')

    expect(service.getSnapshot().document.palette).toEqual(['#00ff00ff'])
  })

  it('clearPalette: empties the palette and is silent when already empty', () => {
    const service = makeService()
    const listener = vi.fn()
    service.subscribe(listener)

    service.clearPalette()
    expect(service.getSnapshot().document.palette).toEqual([])
    expect(listener).toHaveBeenCalledTimes(1)

    service.clearPalette()
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it.each([
    [
      'addPaletteColor',
      (service: ReturnType<typeof makeService>) => service.addPaletteColor('#123456'),
    ],
    [
      'removePaletteColor',
      (service: ReturnType<typeof makeService>) => service.removePaletteColor('#000000ff'),
    ],
    ['clearPalette', (service: ReturnType<typeof makeService>) => service.clearPalette()],
    ['setFps', (service: ReturnType<typeof makeService>) => service.setFps(12)],
  ])('%s: bumps the revision but reports no dirty pixels and no dirty frames', (_, commit) => {
    const service = makeService()
    const before = service.getSnapshot().revision

    commit(service)

    expect(service.getSnapshot()).toMatchObject({
      revision: before + 1,
      dirty: { x: 0, y: 0, w: 0, h: 0 },
      dirtyFrames: [],
    })
  })

  it('a pixel commit after a palette commit still reports its own rect and frame', () => {
    const service = makeService()
    service.addPaletteColor('#123456')

    service.applyOps([{ op: 'pixels', layer: 'l1', color: RED, points: [{ x: 3, y: 5 }] }], 'user')

    expect(service.getSnapshot()).toMatchObject({
      dirty: { x: 3, y: 5, w: 1, h: 1 },
      dirtyFrames: [0],
    })
  })

  // -- Autosave flush --

  it('flushSave: after a stroke and before the 1 s debounce, saves once; a second flush with nothing pending does not save', async () => {
    vi.useFakeTimers()
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const save = vi.fn(async () => {})
    let timer: ReturnType<typeof setTimeout> | undefined
    const service = createEditorService(
      {
        ...makeDeps(),
        store: { save, load: async () => ({ status: 'empty' }) },
        setTimer: (fn, ms) => {
          timer = setTimeout(fn, ms)
          return timer
        },
        clearTimer: () => clearTimeout(timer),
      },
      { width: 8, height: 8 },
    )
    service.beginStroke({ x: 1, y: 1 })
    service.strokeTo({ x: 4, y: 1 })
    service.endStroke()
    await vi.advanceTimersByTimeAsync(500)

    service.flushSave()
    service.flushSave()

    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledWith(service.getSnapshot().document)
    await vi.advanceTimersByTimeAsync(1000)
    expect(save).toHaveBeenCalledTimes(1)
  })

  // -- Documents --

  it('newDocument: validates the size and resets the history', () => {
    const service = makeService()
    service.applyOps([{ op: 'pixels', layer: 'l1', color: RED, points: [{ x: 0, y: 0 }] }], 'user')

    expect(service.newDocument(2001, 10).ok).toBe(false)
    expect(service.newDocument(0, 10).ok).toBe(false)
    expect(service.newDocument(16, 24).ok).toBe(true)

    const state = service.getSnapshot()
    expect(state.document).toMatchObject({ width: 16, height: 24 })
    expect(state.document.layers.map((l) => l.name)).toEqual(['Layer 1'])
    expect(state).toMatchObject({ canUndo: false, canRedo: false, dirty: 'all' })
    expect(service.undo()).toBe(false)
  })

  it('new drawing and newDocument start with the default palette', () => {
    const service = makeService()
    expect(service.getSnapshot().document.palette).toEqual(DEFAULT_PALETTE)

    service.clearPalette()
    service.newDocument(16, 16)

    expect(service.getSnapshot().document.palette).toEqual(DEFAULT_PALETTE)
  })

  it('openDocument: keeps an empty palette of the opened document', () => {
    const service = makeService()
    const other = createEditorService(makeDeps(), { width: 4, height: 2 })
    other.clearPalette()

    service.openDocument(other.getSnapshot().document)

    expect(service.getSnapshot().document.palette).toEqual([])
  })

  it('openDocument: replaces the document, activates the top layer and resets the history', () => {
    const service = makeService()
    service.addLayer()
    const other = createEditorService(makeDeps(), { width: 4, height: 2 })
    other.addLayer('Top')

    service.openDocument(other.getSnapshot().document)

    const state = service.getSnapshot()
    expect(state.document.width).toBe(4)
    expect(state.activeLayerId).toBe('l2')
    expect(state).toMatchObject({ canUndo: false, dirty: 'all' })
  })

  it('newDocument: stamps modifiedAt with now and bumps the revision', () => {
    const service = makeService()
    const before = service.getSnapshot()

    service.newDocument(16, 16)

    const after = service.getSnapshot()
    expect(after.document.modifiedAt).not.toBe(before.document.modifiedAt)
    expect(after.document.modifiedAt).toMatch(/^2026-11-28T10:00:\d\d\.000Z$/)
    expect(after).toMatchObject({ revision: before.revision + 1, dirty: 'all' })
  })

  it('openDocument: keeps the modifiedAt of the file and bumps the revision', () => {
    const service = makeService()
    const before = service.getSnapshot()
    const file = { ...before.document, modifiedAt: '2026-01-15T08:30:00.000Z' }

    service.openDocument(file)

    const after = service.getSnapshot()
    expect(after.document.modifiedAt).toBe('2026-01-15T08:30:00.000Z')
    expect(after).toMatchObject({ revision: before.revision + 1, dirty: 'all' })
  })

  // -- Queries --

  it('getDocumentInfo: returns size, time, palette and layer summaries', () => {
    const service = makeService()
    service.clearPalette()
    service.addPaletteColor('#123456')

    expect(service.getDocumentInfo()).toEqual({
      width: 8,
      height: 8,
      modifiedAt: service.getSnapshot().document.modifiedAt,
      palette: ['#123456ff'],
      layers: [{ id: 'l1', name: 'Layer 1', visible: true }],
      frames: 1,
      activeFrame: 1,
      fps: 8,
      onionSkin: false,
      playing: false,
      activeLayerId: 'l1',
      activeColor: '#000000ff',
      activeTool: 'pencil',
      brushSize: 1,
      canUndo: false,
      canRedo: false,
      recentColors: [],
      sessionLocked: false,
    })
  })

  it('getDocumentInfo: reports the tool, brush, history and lock state the UI shows', () => {
    const service = makeService()
    service.addLayer()
    service.setBrushSize(4)
    service.setActiveColor('#00ff00')
    service.beginStroke({ x: 1, y: 1 })
    service.endStroke()
    service.undo()
    service.setActiveTool('fill')

    expect(service.getDocumentInfo()).toMatchObject({
      activeLayerId: service.getSnapshot().activeLayerId,
      activeColor: '#00ff00ff',
      activeTool: 'fill',
      brushSize: 4,
      canUndo: true,
      canRedo: true,
      sessionLocked: false,
    })
    expect(service.getDocumentInfo().activeLayerId).toBe('l2')
  })

  it('getDocumentInfo: reports recent colors and the session lock', () => {
    const service = makeService()
    service.setActiveColor('#ff0000')
    service.beginStroke({ x: 1, y: 1 })
    service.endStroke()
    service.setSessionLock(true)

    expect(service.getDocumentInfo()).toMatchObject({
      recentColors: [RED],
      canUndo: false,
      sessionLocked: true,
    })
  })

  it('getRegion: returns rows of lowercase #rrggbbaa', () => {
    const service = makeService()
    service.applyOps(
      [{ op: 'pixels', layer: 'l1', color: '#FEABC5', points: [{ x: 2, y: 3 }] }],
      'ai',
    )

    const result = service.getRegion({ layer: 'l1', x: 1, y: 3, w: 2, h: 1 })

    expect(result).toEqual({ ok: true, value: [['#00000000', '#feabc5ff']] })
  })

  it('getRegion: out of bounds or unknown layer is an error', () => {
    const service = makeService()

    expect(service.getRegion({ layer: 'l1', x: 7, y: 0, w: 2, h: 1 }).ok).toBe(false)
    expect(service.getRegion({ layer: 'l1', x: 0, y: 6, w: 1, h: 3 }).ok).toBe(false)
    expect(service.getRegion({ layer: 'constructor', x: 0, y: 0, w: 1, h: 1 }).ok).toBe(false)
  })

  // -- Large canvas --

  it('newDocument: a 2000x2000 document with 8 layers holds 0 tile bytes', () => {
    const service = makeService()
    expect(service.newDocument(2000, 2000).ok).toBe(true)
    for (let i = 1; i < 8; i++) service.addLayer()

    const { layers } = service.getSnapshot().document
    expect(layers).toHaveLength(8)
    expect(layers.reduce((sum, l) => sum + tileBytes(celOf(l, 0).pixels), 0)).toBe(0)
  })

  it('beginStroke: one pixel on an empty 2000x2000 layer allocates exactly one 64x64 tile', () => {
    const service = createEditorService(makeDeps(), { width: 2000, height: 2000 })
    service.beginStroke({ x: 1234, y: 1876 })
    service.endStroke()

    expect(tileBytes(celOf(firstLayer(service), 0).pixels)).toBe(TILE * TILE * 4)
    expect(pixelAt(service, 1234, 1876)).toBe(0x000000ff)
  })

  /**
   * Fills 4M pixels and densifies them for the check. Takes about 1.2s alone,
   * but CPU contention in a parallel run can push it past the 5s default.
   */
  it('applyOps: fill on an empty 2000x2000 layer fills it and one undo restores it', () => {
    const service = createEditorService(makeDeps(), { width: 2000, height: 2000 })

    service.applyOps([{ op: 'fill', layer: 'l1', color: RED, at: { x: 1000, y: 1000 } }], 'user')

    expect([pixelAt(service, 0, 0), pixelAt(service, 1999, 1999)]).toEqual([0xff0000ff, 0xff0000ff])
    expect(service.getSnapshot().dirty).toEqual({ x: 0, y: 0, w: 2000, h: 2000 })
    expect(service.undo()).toBe(true)
    expect(toDense(celOf(firstLayer(service), 0).pixels).every((b) => b === 0)).toBe(true)
    expect(service.getSnapshot().canUndo).toBe(false)
  }, 20_000)

  it('applyOps: on a 2000-wide doc an AI pixel at x=1999 applies, x=2000 rejects the whole batch', () => {
    const service = createEditorService(makeDeps(), { width: 2000, height: 10 })
    const edge: Op = { op: 'pixels', layer: 'l1', color: RED, points: [{ x: 1999, y: 0 }] }

    expect(service.applyOps([edge], 'ai')).toEqual({ ok: true, applied: 1 })
    expect(pixelAt(service, 1999, 0)).toBe(0xff0000ff)

    const pixelsBefore = toDense(celOf(firstLayer(service), 0).pixels)
    const result = service.applyOps(
      [
        { op: 'pixels', layer: 'l1', color: RED, points: [{ x: 5, y: 5 }] },
        { op: 'pixels', layer: 'l1', color: RED, points: [{ x: 2000, y: 0 }] },
      ],
      'ai',
    )

    expect(result).toEqual({
      ok: false,
      errors: [{ path: 'ops[1].points[0]', message: expect.any(String) }],
    })
    expect(toDense(celOf(firstLayer(service), 0).pixels)).toEqual(pixelsBefore)
    expect(service.undo()).toBe(true)
    expect(service.getSnapshot().canUndo).toBe(false)
  })

  // -- Move op --

  it('applyOps: move ops on 2 layers in one batch are one undo step, undo restores both', () => {
    const service = makeService()
    const added = service.addLayer()
    if (!added.ok) throw new Error(added.error)
    const ids = ['l1', added.value]
    service.applyOps(
      ids.map((layer) => ({ op: 'pixels', layer, color: RED, points: [{ x: 0, y: 0 }] })),
      'user',
    )
    const layerPixels = (x: number): number[] =>
      service.getSnapshot().document.layers.map((l) => readPixel(celOf(l, 0).pixels, x, 0))

    service.applyOps(
      ids.map((layer) => ({
        op: 'move',
        layer,
        from: { x: 0, y: 0 },
        to: { x: 1, y: 0 },
        by: { x: 2, y: 0 },
      })),
      'user',
    )

    expect([layerPixels(0), layerPixels(2)]).toEqual([
      [0, 0],
      [0xff0000ff, 0xff0000ff],
    ])
    expect(service.undo()).toBe(true)
    expect([layerPixels(0), layerPixels(2)]).toEqual([
      [0xff0000ff, 0xff0000ff],
      [0, 0],
    ])
  })

  it('applyOps: a move op gives no color error and adds no recent color', () => {
    const service = makeService()
    service.applyOps([{ op: 'pixels', layer: 'l1', color: RED, points: [{ x: 1, y: 1 }] }], 'user')
    const before = service.getSnapshot().recentColors
    const move: Op = {
      op: 'move',
      layer: 'l1',
      from: { x: 1, y: 1 },
      to: { x: 1, y: 1 },
      by: { x: 0, y: 1 },
    }

    expect(service.applyOps([move], 'user')).toEqual({ ok: true, applied: 1 })
    expect(service.getSnapshot().recentColors).toEqual(before)
    expect(pixelAt(service, 1, 2)).toBe(0xff0000ff)
  })

  it('applyOps: a move op with a corner outside the canvas fails for the user and the AI', () => {
    const service = makeService()
    const move = { op: 'move', layer: 'l1', by: { x: 1, y: 0 } } as const
    const fromOutside: Op = { ...move, from: { x: 8, y: 0 }, to: { x: 0, y: 0 } }
    const toOutside: Op = { ...move, from: { x: 0, y: 0 }, to: { x: 0, y: 8 } }

    for (const source of ['user', 'ai'] as const) {
      expect(service.applyOps([fromOutside, toOutside], source)).toEqual({
        ok: false,
        errors: [
          { path: 'ops[0].from', message: 'point (8, 0) is outside the 8x8 canvas' },
          { path: 'ops[1].to', message: 'point (0, 8) is outside the 8x8 canvas' },
        ],
      })
    }
  })

  it('undo with a move interrupt: calls it once, returns false and keeps the history', () => {
    const service = makeService()
    service.applyOps([{ op: 'pixels', layer: 'l1', color: RED, points: [{ x: 1, y: 1 }] }], 'user')
    const cancel = vi.fn()
    service.setMoveInterrupt(cancel)

    expect(service.undo()).toBe(false)
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(service.getSnapshot().canUndo).toBe(true)
    expect(pixelAt(service, 1, 1)).toBe(0xff0000ff)
    expect(service.undo()).toBe(true)
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it('redo with a move interrupt: calls it once, returns false and keeps the history', () => {
    const service = makeService()
    service.applyOps([{ op: 'pixels', layer: 'l1', color: RED, points: [{ x: 1, y: 1 }] }], 'user')
    service.undo()
    const cancel = vi.fn()
    service.setMoveInterrupt(cancel)

    expect(service.redo()).toBe(false)
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(service.getSnapshot().canRedo).toBe(true)
    expect(pixelAt(service, 1, 1)).toBe(0)
    expect(service.redo()).toBe(true)
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it('undo after the move interrupt is set back to null: undoes as normal', () => {
    const service = makeService()
    service.applyOps([{ op: 'pixels', layer: 'l1', color: RED, points: [{ x: 1, y: 1 }] }], 'user')
    const cancel = vi.fn()
    service.setMoveInterrupt(cancel)
    service.setMoveInterrupt(null)

    expect(service.undo()).toBe(true)
    expect(cancel).not.toHaveBeenCalled()
    expect(pixelAt(service, 1, 1)).toBe(0)
  })

  it('newDocument with a move interrupt: calls it once and still replaces the document', () => {
    const service = makeService()
    const cancel = vi.fn()
    service.setMoveInterrupt(cancel)

    expect(service.newDocument(4, 3).ok).toBe(true)
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(service.getSnapshot().document).toMatchObject({ width: 4, height: 3 })
    service.newDocument(5, 5)
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it('openDocument with a move interrupt: calls it once and still replaces the document', () => {
    const service = makeService()
    const next = createEditorService(makeDeps(), { width: 3, height: 2 }).getSnapshot().document
    const cancel = vi.fn()
    service.setMoveInterrupt(cancel)

    service.openDocument(next)

    expect(cancel).toHaveBeenCalledTimes(1)
    expect(service.getSnapshot().document).toBe(next)
  })
})
