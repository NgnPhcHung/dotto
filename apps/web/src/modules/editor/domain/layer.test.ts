import { describe, expect, it } from 'vitest'
import { celOf, createLayer, type EditorDocument, frameCount } from './layer.ts'
import { tileBytes } from './pixel-tiles.ts'

describe('layer', () => {
  it('createLayer: a new 2000x2000 layer holds 0 tile bytes', () => {
    const layer = createLayer('a', 'A', 2000, 2000)
    expect(layer.cels).toHaveLength(1)
    expect(tileBytes(celOf(layer, 0).pixels)).toBe(0)
  })

  it('createLayer: given 3 frames, holds 3 distinct empty cels', () => {
    const layer = createLayer('a', 'A', 16, 16, 3)
    expect(layer.cels).toHaveLength(3)
    expect(new Set(layer.cels).size).toBe(3)
  })

  it('celOf: returns the cel of one frame, throws on a missing frame', () => {
    const layer = createLayer('a', 'A', 4, 4, 2)
    expect(celOf(layer, 1)).toEqual({ layerId: 'a', frame: 1, pixels: layer.cels[1] })
    expect(() => celOf(layer, 2)).toThrow()
  })

  it('frameCount: counts the cels of the first layer', () => {
    const doc: EditorDocument = {
      width: 4,
      height: 4,
      layers: [createLayer('a', 'A', 4, 4, 5), createLayer('b', 'B', 4, 4, 5)],
      palette: [],
      fps: 8,
      modifiedAt: '',
    }
    expect(frameCount(doc)).toBe(5)
  })
})
