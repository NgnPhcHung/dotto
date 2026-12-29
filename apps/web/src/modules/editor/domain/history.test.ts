import { describe, expect, it } from 'vitest'
import { createHistory, type HistoryEntry } from './history.ts'
import { celOf, createLayer, type Layer } from './layer.ts'
import { tileBytes, writePixel } from './pixel-tiles.ts'

const paintedLayer = (id: string): Layer => {
  const layer = createLayer(id, id, 4, 4)
  writePixel(celOf(layer, 0).pixels, 1, 1, 0xff0000ff)
  return layer
}

const px = (label: string): HistoryEntry => ({
  kind: 'pixels',
  label,
  patches: [
    {
      layerId: 'a',
      frame: 0,
      indices: Uint32Array.of(1, 2),
      before: Uint32Array.of(0, 0),
      after: Uint32Array.of(1, 1),
    },
  ],
})

describe('history', () => {
  it('undoes and redoes in order', () => {
    const h = createHistory()
    h.push(px('1'))
    h.push(px('2'))
    expect(h.undo()?.label).toBe('2')
    expect(h.undo()?.label).toBe('1')
    expect(h.undo()).toBeUndefined()
    expect(h.redo()?.label).toBe('1')
    expect(h.redo()?.label).toBe('2')
    expect(h.redo()).toBeUndefined()
  })

  it('push after undo clears redo', () => {
    const h = createHistory()
    h.push(px('1'))
    h.undo()
    expect(h.canRedo()).toBe(true)
    h.push(px('2'))
    expect(h.canRedo()).toBe(false)
  })

  it('drops the oldest entry over the cap', () => {
    const h = createHistory(48)
    h.push(px('1'))
    h.push(px('2'))
    h.push(px('3'))
    expect(h.undo()?.label).toBe('3')
    expect(h.undo()?.label).toBe('2')
    expect(h.undo()).toBeUndefined()
  })

  it('counts pixel bytes of deleted layers', () => {
    const layer = paintedLayer('b')
    const keep = paintedLayer('c')
    const before = { layers: [layer, keep], activeLayerId: 'b', activeFrame: 0 }
    const after = { layers: [keep], activeLayerId: 'c', activeFrame: 0 }
    const h = createHistory(tileBytes(celOf(layer, 0).pixels))
    h.push({ kind: 'layers', label: 'del', before, after })
    expect(h.canUndo()).toBe(true)
    h.push({ kind: 'layers', label: 'del2', before, after })
    h.undo()
    expect(h.canUndo()).toBe(false)
  })

  it('releases redo bytes on push', () => {
    const h = createHistory(48)
    h.push(px('1'))
    h.undo()
    h.push(px('2'))
    h.push(px('3'))
    expect(h.undo()?.label).toBe('3')
    expect(h.undo()?.label).toBe('2')
  })

  it('keeps pushes made after clear', () => {
    const h = createHistory(48)
    h.push(px('1'))
    h.push(px('2'))
    h.clear()
    h.push(px('3'))
    h.push(px('4'))
    expect(h.undo()?.label).toBe('4')
    expect(h.undo()?.label).toBe('3')
  })

  it('sizes layers by the deleted layer only', () => {
    const gone = paintedLayer('b')
    const keep = paintedLayer('c')
    const entry: HistoryEntry = {
      kind: 'layers',
      label: 'del',
      before: { layers: [gone, keep], activeLayerId: 'b', activeFrame: 0 },
      after: { layers: [keep], activeLayerId: 'c', activeFrame: 0 },
    }
    const fits = createHistory(2 * tileBytes(celOf(gone, 0).pixels))
    fits.push(entry)
    fits.push(entry)
    fits.undo()
    expect(fits.canUndo()).toBe(true)
    const over = createHistory(2 * tileBytes(celOf(gone, 0).pixels) - 1)
    over.push(entry)
    over.push(entry)
    over.undo()
    expect(over.canUndo()).toBe(false)
  })

  it('counts an added layer as 0 bytes', () => {
    const a = createLayer('a', 'A', 4, 4)
    const b = createLayer('b', 'B', 4, 4)
    const h = createHistory(0)
    h.push({
      kind: 'layers',
      label: 'add',
      before: { layers: [a], activeLayerId: 'a', activeFrame: 0 },
      after: { layers: [a, b], activeLayerId: 'b', activeFrame: 0 },
    })
    expect(h.canUndo()).toBe(true)
  })

  it('sizeOf: given a deleted frame, counts only the bytes of its cels', () => {
    const a = createLayer('a', 'A', 4, 4, 2)
    const b = createLayer('b', 'B', 4, 4, 2)
    for (const layer of [a, b]) {
      for (const cel of layer.cels) writePixel(cel, 0, 0, 0xff0000ff)
    }
    const oneCel = tileBytes(celOf(a, 1).pixels)
    const entry: HistoryEntry = {
      kind: 'layers',
      label: 'Delete frame',
      before: { layers: [a, b], activeLayerId: 'a', activeFrame: 1 },
      after: {
        layers: [a, b].map((l) => ({ ...l, cels: l.cels.toSpliced(1, 1) })),
        activeLayerId: 'a',
        activeFrame: 0,
      },
    }

    const fits = createHistory(2 * 2 * oneCel)
    fits.push(entry)
    fits.push(entry)
    fits.undo()
    const over = createHistory(2 * 2 * oneCel - 1)
    over.push(entry)
    over.push(entry)
    over.undo()

    expect(fits.canUndo()).toBe(true)
    expect(over.canUndo()).toBe(false)
  })

  it('reports canUndo/canRedo and clears', () => {
    const h = createHistory()
    expect(h.canUndo()).toBe(false)
    expect(h.canRedo()).toBe(false)
    h.push(px('1'))
    h.push(px('2'))
    h.undo()
    expect(h.canUndo()).toBe(true)
    expect(h.canRedo()).toBe(true)
    h.clear()
    expect(h.canUndo()).toBe(false)
    expect(h.canRedo()).toBe(false)
  })

  it('keeps the newest entry even when it alone is over the cap', () => {
    const h = createHistory(1)
    h.push(px('1'))
    h.push(px('2'))
    expect(h.undo()?.label).toBe('2')
    expect(h.undo()).toBeUndefined()
  })

  it('sizes a document entry by all its cels, and keeps the newest one over the cap', () => {
    const layers = [paintedLayer('a'), paintedLayer('b')]
    const entry: HistoryEntry = {
      kind: 'document',
      label: 'replace',
      other: {
        document: { width: 4, height: 4, layers, palette: [], fps: 8, modifiedAt: '' },
        activeLayerId: 'a',
        activeFrame: 0,
      },
    }
    const bytes = layers.reduce((sum, layer) => sum + tileBytes(celOf(layer, 0).pixels), 0)
    const fits = createHistory(2 * bytes)
    fits.push(entry)
    fits.push(entry)
    fits.undo()
    expect(fits.canUndo()).toBe(true)

    const over = createHistory(bytes - 1)
    over.push(px('1'))
    over.push(entry)
    expect(over.undo()?.label).toBe('replace')
    expect(over.canUndo()).toBe(false)
  })
})
