import { describe, expect, it } from 'vitest'
import { parseHex } from '../domain/color.ts'
import { celOf, createLayer, type EditorDocument, type Layer } from '../domain/layer.ts'
import { writePixel } from '../domain/pixel-tiles.ts'
import {
  isInside,
  isLiftedCelReplaced,
  liftSelection,
  moveOps,
  rectFromCorners,
  type Selection,
} from './selection.ts'

const RED = parseHex('#ff0000ff')
const BLUE = parseHex('#0000ffff')

const makeDoc = (layers: Layer[]): EditorDocument => ({
  width: 8,
  height: 8,
  layers,
  palette: [],
  fps: 8,
  modifiedAt: '',
})

const threeLayers = (): EditorDocument => {
  const bottom = createLayer('bottom', 'Bottom', 8, 8, 2)
  const hidden = { ...createLayer('hidden', 'Hidden', 8, 8, 2), visible: false }
  const top = createLayer('top', 'Top', 8, 8, 2)
  writePixel(celOf(bottom, 0).pixels, 1, 1, RED)
  writePixel(celOf(hidden, 0).pixels, 2, 1, BLUE)
  writePixel(celOf(top, 1).pixels, 1, 1, BLUE)
  return makeDoc([bottom, hidden, top])
}

const floatingAt = (by: { x: number; y: number }): Selection => ({
  ...liftSelection({ x: 1, y: 1, w: 3, h: 2 }, threeLayers(), 0),
  by,
})

describe('rectFromCorners', () => {
  it('is inclusive and order free', () => {
    expect(rectFromCorners({ x: 3, y: 1 }, { x: 1, y: 2 })).toEqual({ x: 1, y: 1, w: 3, h: 2 })
  })

  it('gives a 1 x 1 square for one pixel', () => {
    expect(rectFromCorners({ x: 4, y: 4 }, { x: 4, y: 4 })).toEqual({ x: 4, y: 4, w: 1, h: 1 })
  })
})

describe('isInside', () => {
  it('is false with no selection', () => {
    expect(isInside({ kind: 'none' }, { x: 0, y: 0 })).toBe(false)
  })

  it('covers the selected square, edges inclusive', () => {
    const selected: Selection = { kind: 'selected', rect: { x: 1, y: 1, w: 3, h: 2 } }

    expect(isInside(selected, { x: 1, y: 1 })).toBe(true)
    expect(isInside(selected, { x: 3, y: 2 })).toBe(true)
    expect(isInside(selected, { x: 4, y: 2 })).toBe(false)
    expect(isInside(selected, { x: 1, y: 3 })).toBe(false)
  })

  it('follows the offset of a floating part', () => {
    const floating = floatingAt({ x: 2, y: 1 })

    expect(isInside(floating, { x: 1, y: 1 })).toBe(false)
    expect(isInside(floating, { x: 3, y: 2 })).toBe(true)
    expect(isInside(floating, { x: 5, y: 3 })).toBe(true)
  })
})

describe('liftSelection', () => {
  it('keeps only visible layers, bottom to top, with a zero offset on the given frame', () => {
    const lifted = liftSelection({ x: 1, y: 1, w: 3, h: 2 }, threeLayers(), 1)

    expect(lifted).toMatchObject({
      kind: 'floating',
      rect: { x: 1, y: 1, w: 3, h: 2 },
      by: { x: 0, y: 0 },
      frame: 1,
      layerIds: ['bottom', 'top'],
    })
  })

  it('takes the part from the visible pixels of the frame only, with no onion ghosts', () => {
    const lifted = liftSelection({ x: 1, y: 1, w: 3, h: 2 }, threeLayers(), 0)

    expect(lifted.part).toHaveLength(3 * 2 * 4)
    expect([...lifted.part.subarray(0, 4)]).toEqual([255, 0, 0, 255])
    // (2, 1) is painted only on the hidden layer.
    expect([...lifted.part.subarray(4, 8)]).toEqual([0, 0, 0, 0])
  })

  it('gives each lift a new part array', () => {
    const doc = threeLayers()
    const rect = { x: 1, y: 1, w: 3, h: 2 }

    expect(liftSelection(rect, doc, 0).part).not.toBe(liftSelection(rect, doc, 0).part)
  })
})

describe('moveOps', () => {
  it('gives one move op per lifted layer with inclusive corners and the offset', () => {
    expect(moveOps(floatingAt({ x: 2, y: -1 }), threeLayers())).toEqual([
      {
        op: 'move',
        layer: 'bottom',
        from: { x: 1, y: 1 },
        to: { x: 3, y: 2 },
        by: { x: 2, y: -1 },
      },
      { op: 'move', layer: 'top', from: { x: 1, y: 1 }, to: { x: 3, y: 2 }, by: { x: 2, y: -1 } },
    ])
  })

  it('is empty when the offset is zero', () => {
    expect(moveOps(floatingAt({ x: 0, y: 0 }), threeLayers())).toEqual([])
  })

  it('is empty when nothing floats', () => {
    const doc = threeLayers()

    expect(moveOps({ kind: 'none' }, doc)).toEqual([])
    expect(moveOps({ kind: 'selected', rect: { x: 1, y: 1, w: 3, h: 2 } }, doc)).toEqual([])
  })

  it('drops a layer deleted after the lift', () => {
    const doc = threeLayers()
    const withoutTop = { ...doc, layers: doc.layers.filter((layer) => layer.id !== 'top') }

    expect(moveOps(floatingAt({ x: 1, y: 0 }), withoutTop).map((op) => op.layer)).toEqual([
      'bottom',
    ])
  })
})

describe('isLiftedCelReplaced', () => {
  const rect = { x: 1, y: 1, w: 3, h: 2 }

  it('is false after painting, which changes the cel in place', () => {
    const doc = threeLayers()
    const lifted = liftSelection(rect, doc, 0)
    const bottom = doc.layers[0]
    if (!bottom) throw new Error('no bottom layer')
    writePixel(celOf(bottom, 0).pixels, 5, 5, BLUE)

    expect(isLiftedCelReplaced(lifted, doc, { ...doc })).toBe(false)
  })

  it('is true when the lift frame now holds another cel, as after a frame delete', () => {
    const doc = threeLayers()
    const lifted = liftSelection(rect, doc, 0)
    const afterDelete = {
      ...doc,
      layers: doc.layers.map((layer) => ({ ...layer, cels: layer.cels.toSpliced(0, 1) })),
    }

    expect(isLiftedCelReplaced(lifted, doc, afterDelete)).toBe(true)
  })

  it('ignores a lifted layer that was deleted', () => {
    const doc = threeLayers()
    const lifted = liftSelection(rect, doc, 0)
    const withoutTop = { ...doc, layers: doc.layers.filter((layer) => layer.id !== 'top') }

    expect(isLiftedCelReplaced(lifted, doc, withoutTop)).toBe(false)
  })
})
