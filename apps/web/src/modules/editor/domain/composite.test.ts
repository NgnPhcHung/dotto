import { describe, expect, it } from 'vitest'
import { parseHex, unpack } from './color.ts'
import { compositeLayers, compositePixels, type FrameView } from './composite.ts'
import { celOf, createLayer, type EditorDocument, type Layer } from './layer.ts'
import { fromDense, writePixel } from './pixel-tiles.ts'

const layer = (id: string, colors: string[], visible = true, width = 2): Layer => ({
  id,
  name: id,
  visible,
  cels: [
    fromDense(
      new Uint8Array(colors.flatMap((c) => unpack(parseHex(c)))),
      width,
      colors.length / width,
    ),
  ],
})

const doc = (layers: Layer[]): EditorDocument => ({
  width: 2,
  height: 1,
  layers,
  palette: [],
  fps: 8,
  modifiedAt: '',
})

const FRAME_0: FrameView = { frame: 0, onion: false }

describe('compositeLayers', () => {
  it('opaque top pixel covers the one below', () => {
    const out = compositeLayers(
      doc([layer('a', ['#0000ff', '#0000ff']), layer('b', ['#00ff00', '#00000000'])]),
      FRAME_0,
    )
    expect([...out]).toEqual([0, 255, 0, 255, 0, 0, 255, 255])
  })

  it('ignores hidden layers', () => {
    const out = compositeLayers(
      doc([layer('a', ['#0000ff', '#0000ff']), layer('b', ['#00ff00', '#00ff00'], false)]),
      FRAME_0,
    )
    expect([...out]).toEqual([0, 0, 255, 255, 0, 0, 255, 255])
  })

  it('blends straight alpha', () => {
    const out = compositeLayers(
      doc([layer('a', ['#0000ff', '#0000ff']), layer('b', ['#ff000080', '#00000000'])]),
      FRAME_0,
    )
    expect([...out.slice(0, 4)]).toEqual([128, 0, 127, 255])
  })

  it('returns only the requested rect', () => {
    const out = compositeLayers(doc([layer('a', ['#0000ff', '#ff0000'])]), FRAME_0, {
      x: 1,
      y: 0,
      w: 1,
      h: 1,
    })
    expect([...out]).toEqual([255, 0, 0, 255])
  })

  it('gives 0,0,0,0 when alpha is 0', () => {
    const out = compositeLayers(doc([layer('a', ['#ff000000', '#00000000'])]), FRAME_0)
    expect([...out]).toEqual([0, 0, 0, 0, 0, 0, 0, 0])
  })

  const grid = (colors: string[], layers = [layer('a', colors, true, 3)]): EditorDocument => ({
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
    const out = compositeLayers(grid(nine), FRAME_0, { x: 1, y: 1, w: 1, h: 1 })
    expect([...out]).toEqual([5, 0, 0, 255])
  })

  it('returns a multi-row sub-rect in row order', () => {
    const out = compositeLayers(grid(nine), FRAME_0, { x: 1, y: 1, w: 2, h: 2 })
    expect([...out]).toEqual([5, 0, 0, 255, 6, 0, 0, 255, 8, 0, 0, 255, 9, 0, 0, 255])
  })

  it('keeps straight color for semi-transparent over transparent', () => {
    const out = compositeLayers(
      doc([layer('a', ['#00000000', '#00000000']), layer('b', ['#ff000080', '#00000000'])]),
      FRAME_0,
    )
    expect([...out.slice(0, 4)]).toEqual([255, 0, 0, 128])
  })

  it('blends semi-transparent over semi-transparent', () => {
    const out = compositeLayers(
      doc([layer('a', ['#0000ff80', '#00000000']), layer('b', ['#ff000080', '#00000000'])]),
      FRAME_0,
    )
    expect([...out.slice(0, 4)]).toEqual([170, 0, 85, 192])
  })

  it('blends across tile borders and skips tiles no layer painted', () => {
    const bottom = createLayer('a', 'a', 130, 70)
    const top = createLayer('b', 'b', 130, 70)
    writePixel(celOf(bottom, 0).pixels, 63, 0, 0x0000ffff)
    writePixel(celOf(bottom, 0).pixels, 64, 0, 0x0000ffff)
    writePixel(celOf(top, 0).pixels, 64, 0, 0x00ff00ff)
    writePixel(celOf(top, 0).pixels, 129, 69, 0xff0000ff)
    const big = { ...doc([bottom, top]), width: 130, height: 70 }
    const out = compositeLayers(big, FRAME_0, { x: 62, y: 0, w: 4, h: 1 })
    expect([...out]).toEqual([0, 0, 0, 0, 0, 0, 255, 255, 0, 255, 0, 255, 0, 0, 0, 0])
    const full = compositeLayers(big, FRAME_0)
    expect(full.length).toBe(130 * 70 * 4)
    expect([...full.slice(-4)]).toEqual([255, 0, 0, 255])
    expect(full.reduce((n, v) => n + (v === 0 ? 0 : 1), 0)).toBe(2 + 2 + 2)
  })

  // -- Frames and onion skin --

  const NONE = '#00000000'
  const RED = '#ff0000'
  const GREEN = '#00ff00'
  const BLUE = '#0000ff'
  const cel = (colors: string[]) =>
    fromDense(new Uint8Array(colors.flatMap((c) => unpack(parseHex(c)))), 4, 1)
  const animated: EditorDocument = {
    ...doc([
      {
        id: 'a',
        name: 'a',
        visible: true,
        cels: [
          cel([RED, NONE, RED, RED]),
          cel([NONE, NONE, GREEN, NONE]),
          cel([NONE, BLUE, BLUE, BLUE]),
        ],
      },
    ]),
    width: 4,
  }

  it('onion off: composites only the chosen frame', () => {
    const out = compositeLayers(animated, { frame: 1, onion: false })

    expect([...out]).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 255, 0, 255, 0, 0, 0, 0])
  })

  it('onion on: prev and next show faintly behind, an opaque active pixel hides them', () => {
    const out = compositeLayers(animated, { frame: 1, onion: true })

    expect([...out]).toEqual([
      ...[255, 0, 0, 77],
      ...[0, 0, 255, 77],
      ...[0, 255, 0, 255],
      // prev red, then next blue over it, both at 30% alpha
      ...[105, 0, 150, 131],
    ])
  })

  it('onion on: a half-transparent active pixel blends over the previous frame ghost in place', () => {
    const one = (c: string) => fromDense(new Uint8Array(unpack(parseHex(c))), 1, 1)
    const two: EditorDocument = {
      ...doc([{ id: 'a', name: 'a', visible: true, cels: [one(RED), one('#00ff0080')] }]),
      width: 1,
    }

    const out = compositeLayers(two, { frame: 1, onion: true })

    // ghost a=77, active a=128: 77*127/255=38.35, outA=166.35; r=255*38.35/166.35=59, g=255*128/166.35=196
    expect([...out]).toEqual([59, 196, 0, 166])
  })

  it('onion on the first frame: only the next frame shows as a ghost', () => {
    const out = compositeLayers(animated, { frame: 0, onion: true })

    expect([...out]).toEqual([255, 0, 0, 255, 0, 0, 0, 0, 255, 0, 0, 255, 255, 0, 0, 255])
  })

  it('onion on the last frame: only the previous frame shows as a ghost', () => {
    const out = compositeLayers(animated, { frame: 2, onion: true })

    expect([...out]).toEqual([0, 0, 0, 0, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255, 255])
  })

  it('onion on a 1-frame document: same result as onion off', () => {
    const single = doc([layer('a', ['#0000ff80', '#ff0000'])])

    const out = compositeLayers(single, { frame: 0, onion: true })

    expect(out).toEqual(compositeLayers(single, FRAME_0))
  })
})

describe('compositePixels', () => {
  it('gives the same colors as compositeLayers, in the asked order, across tiles', () => {
    const wide = { ...doc([createLayer('a', 'A', 100, 90), createLayer('b', 'B', 100, 90)]) }
    const big: EditorDocument = { ...wide, width: 100, height: 90 }
    const [a, b] = big.layers
    if (!a || !b) throw new Error('no layers')
    writePixel(celOf(a, 0).pixels, 70, 66, 0x112233ff)
    writePixel(celOf(b, 0).pixels, 70, 66, 0xff000080)
    writePixel(celOf(a, 0).pixels, 3, 2, 0x00ff00ff)
    const indices = Uint32Array.of(66 * 100 + 70, 2 * 100 + 3, 0)
    const all = compositeLayers(big, FRAME_0)

    const colors = compositePixels(big, FRAME_0, indices)

    expect([...colors].map(unpack)).toEqual(
      [...indices].map((i) => [...all.subarray(i * 4, i * 4 + 4)]),
    )
    expect(colors[1]).toBe(0x00ff00ff)
  })
})
