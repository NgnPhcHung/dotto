// @vitest-environment jsdom
import 'vitest-canvas-mock'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseHex } from '../domain/color.ts'
import { celOf, createLayer, type EditorDocument, type Layer } from '../domain/layer.ts'
import { createPixelTiles, writePixel } from '../domain/pixel-tiles.ts'
import {
  createFramePreviews,
  type PreviewBox,
  previewBox,
  previewContent,
  samplePreview,
  staleFrames,
} from './frame-preview.ts'

const RED = parseHex('#ff0000ff')
const BLUE = parseHex('#0000ffff')
const HALF_WHITE = parseHex('#ffffff80')

const makeDoc = (width: number, height: number, layers: Layer[]): EditorDocument => ({
  width,
  height,
  layers,
  palette: [],
  fps: 8,
  modifiedAt: '',
})

const sample = (doc: EditorDocument, box: PreviewBox, frame = 0): Uint8ClampedArray => {
  const out = new Uint8ClampedArray(box.width * box.height * 4)
  samplePreview(doc, frame, box, out)
  return out
}

const pixelAt = (out: Uint8ClampedArray, box: PreviewBox, x: number, y: number): number[] => {
  const o = (y * box.width + x) * 4
  return [...out.subarray(o, o + 4)]
}

describe('previewBox', () => {
  it('keeps the height and follows the aspect ratio', () => {
    expect(previewBox(16, 16)).toEqual({ width: 40, height: 40 })
    expect(previewBox(30, 20)).toEqual({ width: 60, height: 40 })
  })

  it('clamps the width between 24 and 72', () => {
    expect(previewBox(2000, 10)).toEqual({ width: 72, height: 40 })
    expect(previewBox(10, 2000)).toEqual({ width: 24, height: 40 })
  })
})

describe('previewContent', () => {
  it('fills the box when the aspect matches', () => {
    expect(previewContent(16, 16, { width: 40, height: 40 })).toEqual({ x: 0, y: 0, w: 40, h: 40 })
  })

  it('letterboxes a wide document top and bottom, centred', () => {
    expect(previewContent(2000, 500, { width: 72, height: 40 })).toEqual({
      x: 0,
      y: 11,
      w: 72,
      h: 18,
    })
  })

  it('letterboxes a tall document left and right, at least 1 pixel wide', () => {
    expect(previewContent(1, 2000, { width: 24, height: 40 })).toEqual({ x: 11, y: 0, w: 1, h: 40 })
  })
})

describe('samplePreview', () => {
  it('puts each source pixel in its scaled spot', () => {
    const layer = createLayer('a', 'A', 2, 2)
    const pixels = celOf(layer, 0).pixels
    writePixel(pixels, 0, 0, RED)
    writePixel(pixels, 1, 1, BLUE)
    const box = { width: 4, height: 4 }
    const out = sample(makeDoc(2, 2, [layer]), box)
    expect(pixelAt(out, box, 0, 0)).toEqual([255, 0, 0, 255])
    expect(pixelAt(out, box, 1, 1)).toEqual([255, 0, 0, 255])
    expect(pixelAt(out, box, 2, 0)).toEqual([0, 0, 0, 0])
    expect(pixelAt(out, box, 3, 3)).toEqual([0, 0, 255, 255])
    expect(pixelAt(out, box, 2, 2)).toEqual([0, 0, 255, 255])
  })

  it('samples the right frame', () => {
    const layer = createLayer('a', 'A', 1, 1, 2)
    writePixel(celOf(layer, 1).pixels, 0, 0, BLUE)
    const box = { width: 1, height: 1 }
    const doc = makeDoc(1, 1, [layer])
    expect([...sample(doc, box, 0)]).toEqual([0, 0, 0, 0])
    expect([...sample(doc, box, 1)]).toEqual([0, 0, 255, 255])
  })

  it('skips hidden layers', () => {
    const bottom = createLayer('a', 'A', 1, 1)
    const top = { ...createLayer('b', 'B', 1, 1), visible: false }
    writePixel(celOf(bottom, 0).pixels, 0, 0, RED)
    writePixel(celOf(top, 0).pixels, 0, 0, BLUE)
    expect([...sample(makeDoc(1, 1, [bottom, top]), { width: 1, height: 1 })]).toEqual([
      255, 0, 0, 255,
    ])
  })

  it('stacks layers bottom to top: opaque covers, see-through blends', () => {
    const bottom = createLayer('a', 'A', 2, 1)
    const top = createLayer('b', 'B', 2, 1)
    writePixel(celOf(bottom, 0).pixels, 0, 0, RED)
    writePixel(celOf(bottom, 0).pixels, 1, 0, RED)
    writePixel(celOf(top, 0).pixels, 0, 0, BLUE)
    writePixel(celOf(top, 0).pixels, 1, 0, HALF_WHITE)
    const box = { width: 2, height: 1 }
    const out = sample(makeDoc(2, 1, [bottom, top]), box)
    expect(pixelAt(out, box, 0, 0)).toEqual([0, 0, 255, 255])
    expect(pixelAt(out, box, 1, 0)).toEqual([255, 128, 128, 255])
  })

  it('leaves the letterbox clear and clears old content', () => {
    const layer = createLayer('a', 'A', 4, 1)
    for (let x = 0; x < 4; x++) writePixel(celOf(layer, 0).pixels, x, 0, RED)
    const box = { width: 4, height: 3 }
    const out = new Uint8ClampedArray(box.width * box.height * 4).fill(9)
    samplePreview(makeDoc(4, 1, [layer]), 0, box, out)
    for (let x = 0; x < 4; x++) {
      expect(pixelAt(out, box, x, 0)).toEqual([0, 0, 0, 0])
      expect(pixelAt(out, box, x, 1)).toEqual([255, 0, 0, 255])
      expect(pixelAt(out, box, x, 2)).toEqual([0, 0, 0, 0])
    }
  })

  it('reads only the preview pixels of a big document', () => {
    const layers = Array.from({ length: 8 }, (_, i) => createLayer(`l${i}`, `L${i}`, 2000, 2000))
    writePixel(celOf(layers[7] as Layer, 0).pixels, 1975, 1975, BLUE)
    const doc = makeDoc(2000, 2000, layers)
    const box = previewBox(doc.width, doc.height)
    const out = sample(doc, box)
    expect(pixelAt(out, box, 39, 39)).toEqual([0, 0, 255, 255])
    expect(pixelAt(out, box, 0, 0)).toEqual([0, 0, 0, 0])
  })
})

describe('staleFrames', () => {
  const layer = createLayer('a', 'A', 4, 4, 3)
  const doc = makeDoc(4, 4, [layer])
  const state = (document: EditorDocument, dirty: 'all' | { x: number; y: number } = 'all') => ({
    document,
    activeFrame: 1,
    dirtyFrames: [1],
    dirty: dirty === 'all' ? dirty : { ...dirty, w: 1, h: 1 },
  })

  it('redraws all on the first update and on a size change', () => {
    expect(staleFrames(undefined, state(doc))).toBe('all')
    expect(staleFrames(state(doc), state(makeDoc(5, 4, [layer])))).toBe('all')
  })

  it('redraws nothing on a view change (frame switch, onion skin, playback)', () => {
    expect(staleFrames(state(doc), { ...state(doc), activeFrame: 2 })).toEqual([])
  })

  it('redraws only the active frame after a pixel edit', () => {
    expect(staleFrames(state(doc), state({ ...doc }, { x: 1, y: 1 }))).toEqual([1])
  })

  it('redraws only the active frame when the same layers change with dirty all', () => {
    expect(staleFrames(state(doc), state({ ...doc, fps: 4 }))).toEqual([1])
    expect(staleFrames(state(doc), state({ ...doc, palette: ['#ff0000ff'] }))).toEqual([1])
  })

  it('redraws the dirty frames, which a remote write can put off the active frame', () => {
    expect(staleFrames(state(doc), { ...state({ ...doc }), dirtyFrames: [0, 2] })).toEqual([0, 2])
  })

  it('redraws the frame an undo moved to', () => {
    expect(
      staleFrames(state(doc), { ...state({ ...doc }), activeFrame: 2, dirtyFrames: [2] }),
    ).toEqual([2])
  })

  it('redraws the frames whose visible cels changed', () => {
    const added = { ...layer, cels: layer.cels.toSpliced(2, 0, createPixelTiles(4, 4)) }
    expect(staleFrames(state(doc), state(makeDoc(4, 4, [added])))).toEqual([2, 3])
    const renamed = { ...layer, name: 'B' }
    expect(staleFrames(state(doc), state(makeDoc(4, 4, [renamed])))).toEqual([])
    const hidden = { ...layer, visible: false }
    expect(staleFrames(state(doc), state(makeDoc(4, 4, [hidden])))).toEqual([0, 1, 2])
  })

  it('after a frame move marks only the frames whose content changed', () => {
    const four = createLayer('a', 'A', 4, 4, 4)
    for (let frame = 0; frame < 4; frame++) writePixel(celOf(four, frame).pixels, frame, 0, RED)
    const [first, ...rest] = four.cels
    const moved = first ? rest.toSpliced(2, 0, first) : rest
    const before = makeDoc(4, 4, [four])
    const after = makeDoc(4, 4, [{ ...four, cels: moved }])
    expect(staleFrames(state(before), { ...state(after), activeFrame: 2 })).toEqual([0, 1, 2])
  })
})

describe('createFramePreviews', () => {
  const FRAMES = 3
  const state = {
    document: makeDoc(4, 4, [createLayer('a', 'A', 4, 4, FRAMES)]),
    activeFrame: 0,
    dirtyFrames: [0],
    dirty: 'all' as const,
  }

  const setup = () => {
    vi.spyOn(performance, 'now').mockReturnValue(0)
    const callbacks: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => callbacks.push(cb))
    const cancel = vi.fn()
    vi.stubGlobal('cancelAnimationFrame', cancel)
    const previews = createFramePreviews()
    const canvases = Array.from({ length: FRAMES }, (_, i) => {
      const canvas = document.createElement('canvas')
      previews.ref(i)(canvas)
      return canvas
    })
    const drawn = (): number[] =>
      canvases.flatMap((canvas, i) => {
        const ctx = canvas.getContext('2d') as CanvasRenderingContext2D
        return vi.mocked(ctx.putImageData).mock.calls.length > 0 ? [i] : []
      })
    const flush = (): void => callbacks.shift()?.(0)
    return { previews, callbacks, cancel, drawn, flush }
  }

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('splits the work over two flushes when the budget runs out', () => {
    const { previews, callbacks, drawn, flush } = setup()
    let now = 0
    vi.mocked(performance.now).mockImplementation(() => (now += 10))
    previews.update(state)
    expect(callbacks).toHaveLength(1)

    flush()
    expect(drawn()).toEqual([0])
    expect(callbacks).toHaveLength(1)

    vi.mocked(performance.now).mockReturnValue(100)
    flush()
    expect(drawn()).toEqual([0, 1, 2])
    expect(callbacks).toHaveLength(0)
  })

  it('cancels the pending frame on reset and draws nothing afterwards', () => {
    const { previews, callbacks, cancel, drawn } = setup()
    previews.update(state)
    expect(callbacks).toHaveLength(1)

    previews.reset()
    expect(cancel).toHaveBeenCalledTimes(1)
    callbacks.shift()?.(0)
    expect(drawn()).toEqual([])
    expect(callbacks).toHaveLength(0)
  })
})
