import { describe, expect, it } from 'vitest'
import { type EditorDocument, frameCount } from '../domain/layer.ts'
import { toDense } from '../domain/pixel-tiles.ts'
import { createEditorService, type EditorService, LOCKED_MESSAGE } from './editor.service.ts'

const RED = '#ff0000ff'
const BLUE = '#0000ffff'

const makeService = (size = { width: 8, height: 8 }): EditorService => {
  let n = 0
  return createEditorService(
    {
      now: () => new Date('2026-12-29T10:00:00.000Z'),
      newId: () => `l${++n}`,
      setTimer: () => undefined,
      clearTimer: () => undefined,
    },
    size,
  )
}

const drawingOf = (s: EditorService) => {
  const { document: doc, activeLayerId, activeFrame } = s.getSnapshot()
  return {
    width: doc.width,
    height: doc.height,
    palette: doc.palette,
    fps: doc.fps,
    activeLayerId,
    activeFrame,
    layers: doc.layers.map((l) => ({
      id: l.id,
      name: l.name,
      visible: l.visible,
      cels: l.cels.map((cel) => Array.from(toDense(cel))),
    })),
  }
}

const paint = (s: EditorService, x: number, color = RED): void => {
  const layer = s.getSnapshot().activeLayerId
  s.applyOps([{ op: 'pixels', layer, color, points: [{ x, y: 0 }] }], 'ai')
}

/** Two layers (the top one hidden and renamed), two frames, own palette and fps, layer 1 and frame 2 active. */
const makeRichService = (): EditorService => {
  const s = makeService()
  paint(s, 0)
  s.addLayer('Ink')
  s.addFrame()
  paint(s, 1, BLUE)
  s.setLayerVisible(s.getSnapshot().activeLayerId, false)
  s.setActiveLayer('l1')
  s.addPaletteColor('#123456')
  s.setFps(12)
  return s
}

const openedFile = (): EditorDocument => {
  const source = makeService({ width: 12, height: 5 })
  source.addFrame()
  source.addFrame()
  paint(source, 3, BLUE)
  return source.getSnapshot().document
}

const REPLACES = [
  ['newDocument', (s: EditorService) => void s.newDocument(16, 4, 'ai')],
  ['openDocument', (s: EditorService) => s.openDocument(openedFile(), 'ai')],
] as const

describe.each(REPLACES)('%s by the AI', (_, replace) => {
  it('one undo restores every part of the old drawing, and redo shows the new one again', () => {
    const s = makeRichService()
    const old = drawingOf(s)
    replace(s)
    const next = drawingOf(s)
    expect(next).not.toEqual(old)

    expect(s.undo()).toBe(true)
    expect(drawingOf(s)).toEqual(old)

    expect(s.redo()).toBe(true)
    expect(drawingOf(s)).toEqual(next)
    expect(s.getSnapshot().canRedo).toBe(false)
  })

  it('undoes later steps one by one, then the replace, then the earlier steps', () => {
    const s = makeService()
    paint(s, 0)
    const old = drawingOf(s)
    replace(s)
    const next = drawingOf(s)
    paint(s, 1)
    const afterFirst = drawingOf(s)
    paint(s, 2)

    s.undo()
    expect(drawingOf(s)).toEqual(afterFirst)
    s.undo()
    expect(drawingOf(s)).toEqual(next)
    s.undo()
    expect(drawingOf(s)).toEqual(old)
    s.undo()
    expect(drawingOf(s)).toEqual(drawingOf(makeService()))
    expect(s.getSnapshot().canUndo).toBe(false)
  })

  it('keeps palette, fps and visibility changes of both drawings across undo and redo', () => {
    const s = makeRichService()
    replace(s)
    s.addPaletteColor('#abcdef')
    s.setFps(3)
    s.setLayerVisible(s.getSnapshot().activeLayerId, false)
    const next = drawingOf(s)

    s.undo()
    s.addPaletteColor('#fedcba')
    s.setFps(5)
    s.setLayerVisible('l1', false)
    const old = drawingOf(s)

    s.redo()
    expect(drawingOf(s)).toEqual(next)
    s.undo()
    expect(drawingOf(s)).toEqual(old)
  })

  it('redraws the whole picture on undo and redo, by hand too', () => {
    const s = makeRichService()
    replace(s)

    for (const step of [s.undo, s.redo]) {
      step()
      expect(s.getSnapshot()).toMatchObject({ dirty: 'all', reveal: undefined, playing: false })
    }
    for (const step of [s.undo, s.redo]) {
      const from = s.getSnapshot().revision
      s.animate(step)
      const { document: doc, reveal } = s.getSnapshot()
      expect(reveal?.from).toBe(from)
      expect(reveal?.steps.at(-1)?.indices).toHaveLength(doc.width * doc.height)
    }
  })
})

describe('replacing the drawing', () => {
  it('two AI replacements in a row: two undos restore the first drawing', () => {
    const s = makeRichService()
    const first = drawingOf(s)
    s.newDocument(16, 4, 'ai')
    s.openDocument(openedFile(), 'ai')
    s.newDocument(3, 3, 'ai')

    s.undo()
    s.undo()
    s.undo()

    expect(drawingOf(s)).toEqual(first)
  })

  it('an open stroke stays in the old drawing as its own undo step', () => {
    const s = makeService()
    s.beginStroke({ x: 2, y: 2 })
    const drawn = drawingOf(s)

    s.newDocument(16, 4, 'ai')
    s.strokeTo({ x: 3, y: 3 })
    s.undo()
    expect(drawingOf(s)).toEqual(drawn)

    s.undo()
    expect(drawingOf(s)).toEqual(drawingOf(makeService()))
  })

  it('a bad size or a drawing over the budget changes neither the drawing nor the history', () => {
    const s = makeRichService()
    s.undo()
    const before = s.getSnapshot()
    const file = openedFile()
    const [layer] = file.layers
    if (!layer) throw new Error('no layer')
    const tooMany = Array.from({ length: 9 }, (_, i) => ({ ...layer, id: `x${i}` }))

    for (const [width, height] of [
      [0, 8],
      [8, 0],
      [2001, 8],
      [8, 2001],
    ] as const) {
      expect(s.newDocument(width, height, 'ai').ok).toBe(false)
    }
    expect(() => s.openDocument({ ...file, layers: tooMany }, 'ai')).toThrow('size budget')

    expect(s.getSnapshot()).toBe(before)
    expect(s.redo()).toBe(true)
  })

  it('does nothing during a shared session', () => {
    const s = makeService()
    s.setSessionLock(true)
    const before = s.getSnapshot()

    expect(s.newDocument(16, 4, 'ai')).toEqual({ ok: false, error: LOCKED_MESSAGE })
    s.openDocument(openedFile(), 'ai')

    expect(s.getSnapshot()).toBe(before)
  })

  it('by the user: undo and redo are empty afterwards', () => {
    const s = makeRichService()
    s.newDocument(16, 4)
    expect(s.getSnapshot()).toMatchObject({ canUndo: false, canRedo: false })

    paint(s, 0)
    s.openDocument(openedFile())
    expect(s.getSnapshot()).toMatchObject({ canUndo: false, canRedo: false })
    expect(frameCount(s.getSnapshot().document)).toBe(3)
  })
})
