import { describe, expect, it } from 'vitest'
import { parseHex, unpack } from './color.ts'
import { compositeLayers } from './composite.ts'
import type { EditorDocument, Layer } from './layer.ts'

const layer = (id: string, colors: string[], visible = true): Layer => ({
  id,
  name: id,
  visible,
  pixels: new Uint8ClampedArray(colors.flatMap((c) => unpack(parseHex(c)))),
})

const doc = (layers: Layer[]): EditorDocument => ({
  width: 2,
  height: 1,
  layers,
  palette: [],
  modifiedAt: '',
})

describe('compositeLayers', () => {
  it('opaque top pixel covers the one below', () => {
    const out = compositeLayers(
      doc([layer('a', ['#0000ff', '#0000ff']), layer('b', ['#00ff00', '#00000000'])]),
    )
    expect([...out]).toEqual([0, 255, 0, 255, 0, 0, 255, 255])
  })

  it('ignores hidden layers', () => {
    const out = compositeLayers(
      doc([layer('a', ['#0000ff', '#0000ff']), layer('b', ['#00ff00', '#00ff00'], false)]),
    )
    expect([...out]).toEqual([0, 0, 255, 255, 0, 0, 255, 255])
  })

  it('blends straight alpha', () => {
    const out = compositeLayers(
      doc([layer('a', ['#0000ff', '#0000ff']), layer('b', ['#ff000080', '#00000000'])]),
    )
    expect([...out.slice(0, 4)]).toEqual([128, 0, 127, 255])
  })

  it('returns only the requested rect', () => {
    const out = compositeLayers(doc([layer('a', ['#0000ff', '#ff0000'])]), {
      x: 1,
      y: 0,
      w: 1,
      h: 1,
    })
    expect([...out]).toEqual([255, 0, 0, 255])
  })

  it('gives 0,0,0,0 when alpha is 0', () => {
    const out = compositeLayers(doc([layer('a', ['#ff000000', '#00000000'])]))
    expect([...out]).toEqual([0, 0, 0, 0, 0, 0, 0, 0])
  })

  const grid = (colors: string[], layers = [layer('a', colors)]): EditorDocument => ({
    ...doc(layers),
    width: 3,
    height: 3,
  })
  const nine = [
    '#010000',
    '#020000',
    '#030000',
    '#040000',
    '#050000',
    '#060000',
    '#070000',
    '#080000',
    '#090000',
  ]

  it('returns the center pixel of a 3x3 doc', () => {
    const out = compositeLayers(grid(nine), { x: 1, y: 1, w: 1, h: 1 })
    expect([...out]).toEqual([5, 0, 0, 255])
  })

  it('returns a multi-row sub-rect in row order', () => {
    const out = compositeLayers(grid(nine), { x: 1, y: 1, w: 2, h: 2 })
    expect([...out]).toEqual([5, 0, 0, 255, 6, 0, 0, 255, 8, 0, 0, 255, 9, 0, 0, 255])
  })

  it('keeps straight color for semi-transparent over transparent', () => {
    const out = compositeLayers(
      doc([layer('a', ['#00000000', '#00000000']), layer('b', ['#ff000080', '#00000000'])]),
    )
    expect([...out.slice(0, 4)]).toEqual([255, 0, 0, 128])
  })

  it('blends semi-transparent over semi-transparent', () => {
    const out = compositeLayers(
      doc([layer('a', ['#0000ff80', '#00000000']), layer('b', ['#ff000080', '#00000000'])]),
    )
    expect([...out.slice(0, 4)]).toEqual([170, 0, 85, 192])
  })
})
