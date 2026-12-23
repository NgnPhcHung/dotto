// @vitest-environment jsdom
import 'vitest-canvas-mock'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { HandStep } from '../domain/hand.ts'
import { celOf, createLayer, type EditorDocument } from '../domain/layer.ts'
import { writePixel } from '../domain/pixel-tiles.ts'
import { type CanvasRenderer, chunkRect, createCanvasRenderer } from './canvas-renderer.adapter.ts'

const V0 = { frame: 0, onion: false }

const doc = {
  width: 16,
  height: 16,
  layers: [createLayer('a', 'A', 16, 16)],
  palette: [],
  fps: 12,
  modifiedAt: '2026-01-01T00:00:00.000Z',
}

const setup = () => {
  const canvas = document.createElement('canvas')
  const renderer = createCanvasRenderer(canvas)
  renderer.resize(200, 200, 1)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('no ctx')
  return { renderer, ctx }
}

describe('canvas renderer', () => {
  it('puts the dirty rect size and disables smoothing', () => {
    const spy = vi.spyOn(CanvasRenderingContext2D.prototype, 'putImageData')
    const { renderer, ctx } = setup()
    renderer.render(doc, 'all', V0)
    renderer.render(doc, { x: 2, y: 3, w: 4, h: 5 }, V0)
    const img = spy.mock.calls.at(-1)?.[0]
    expect([img?.width, img?.height]).toEqual([4, 5])
    expect(ctx.imageSmoothingEnabled).toBe(false)
    spy.mockRestore()
  })

  it('fills the checkerboard with a pattern, few fillRect calls', () => {
    const big = { ...doc, width: 256, height: 256, layers: [createLayer('a', 'A', 256, 256)] }
    const { renderer, ctx } = setup()
    renderer.render(big, 'all', V0)
    const fill = vi.spyOn(ctx, 'fillRect')
    renderer.setCamera({ zoom: 64, panX: 0, panY: 0 })
    expect(fill.mock.calls.length).toBeLessThan(5)
  })

  it('keeps the transform after setCamera calls', () => {
    const { renderer, ctx } = setup()
    const { a, b, c, d, e, f } = ctx.getTransform()
    renderer.render(doc, 'all', V0)
    renderer.setCamera({ zoom: 4, panX: 10, panY: 20 })
    renderer.setCamera({ zoom: 8, panX: 5, panY: 7 })
    expect(ctx.getTransform()).toMatchObject({ a, b, c, d, e, f })
  })

  it('fills the checkerboard with a CanvasPattern', () => {
    const { renderer, ctx } = setup()
    const styles: unknown[] = []
    vi.spyOn(ctx, 'fillRect').mockImplementation(() => {
      styles.push(ctx.fillStyle)
    })
    renderer.render(doc, 'all', V0)
    expect(styles.length).toBeGreaterThan(0)
    expect(styles.every((s) => s instanceof CanvasPattern)).toBe(true)
  })

  it('repaints fully when the doc size changes', () => {
    const spy = vi.spyOn(CanvasRenderingContext2D.prototype, 'putImageData')
    const { renderer } = setup()
    renderer.render(doc, 'all', V0)
    const big = { ...doc, width: 32, height: 32, layers: [createLayer('a', 'A', 32, 32)] }
    renderer.render(big, { x: 2, y: 3, w: 4, h: 5 }, V0)
    const img = spy.mock.calls.at(-1)?.[0]
    expect([img?.width, img?.height]).toEqual([32, 32])
    spy.mockRestore()
  })

  it('draws grid only at zoom >= 8', () => {
    const { renderer, ctx } = setup()
    renderer.render(doc, 'all', V0)
    const stroke = vi.spyOn(ctx, 'stroke')
    renderer.setCamera({ zoom: 4, panX: 0, panY: 0 })
    expect(stroke).not.toHaveBeenCalled()
    renderer.setCamera({ zoom: 8, panX: 0, panY: 0 })
    expect(stroke).toHaveBeenCalledTimes(1)
  })

  it('draws only grid lines inside the viewport on a 2000x2000 doc', () => {
    const big = { ...doc, width: 2000, height: 2000, layers: [createLayer('a', 'A', 2000, 2000)] }
    const { renderer, ctx } = setup()
    renderer.render(big, 'all', V0)
    const move = vi.spyOn(ctx, 'moveTo')
    renderer.setCamera({ zoom: 8, panX: 0, panY: 0 })
    expect(move.mock.calls.length).toBeLessThan(100)
  })
})

describe('frame view', () => {
  const twoFrames = () => {
    const layer = createLayer('a', 'A', 16, 16, 2)
    writePixel(celOf(layer, 0).pixels, 1, 1, 0xff0000ff)
    writePixel(celOf(layer, 1).pixels, 2, 2, 0x00ff00ff)
    return { ...doc, layers: [layer] }
  }
  const lastPut = () => {
    const put = vi.spyOn(CanvasRenderingContext2D.prototype, 'putImageData')
    return () => put.mock.calls.at(-1)?.[0].data
  }
  const alphaAt = (data: Uint8ClampedArray | undefined, x: number, y: number) =>
    data?.[(y * 16 + x) * 4 + 3]

  afterEach(() => vi.restoreAllMocks())

  it('draws frame 1 pixel and not frame 0 pixel', () => {
    const data = lastPut()
    const { renderer } = setup()
    renderer.render(twoFrames(), 'all', { frame: 1, onion: false })
    expect(alphaAt(data(), 2, 2)).toBe(255)
    expect(alphaAt(data(), 1, 1)).toBe(0)
  })

  it('onion shows a faded neighbour where the active frame is empty', () => {
    const data = lastPut()
    const { renderer } = setup()
    renderer.render(twoFrames(), 'all', { frame: 1, onion: true })
    const faded = alphaAt(data(), 1, 1) ?? 0
    expect(faded).toBeGreaterThan(0)
    expect(faded).toBeLessThan(255)
    expect(alphaAt(data(), 2, 2)).toBe(255)
  })
})

describe('chunkRect', () => {
  it('splits into tile-aligned chunks of at most 256x256 covering the rect', () => {
    const chunks = chunkRect({ x: 0, y: 0, w: 2000, h: 2000 })
    expect(chunks).toHaveLength(64)
    expect(chunks.every((c) => c.w <= 256 && c.h <= 256)).toBe(true)
    expect(chunks.reduce((n, c) => n + c.w * c.h, 0)).toBe(2000 * 2000)
    const odd = chunkRect({ x: 250, y: 3, w: 10, h: 2 })
    expect(odd).toEqual([
      { x: 250, y: 3, w: 6, h: 2 },
      { x: 256, y: 3, w: 4, h: 2 },
    ])
  })
})

describe('reveal', () => {
  const DT = 1000 / 60
  let callbacks = new Map<number, FrameRequestCallback>()
  let nextId = 1
  let clock = 0

  const stubFrames = () => {
    callbacks = new Map()
    nextId = 1
    clock = 0
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      callbacks.set(nextId, cb)
      return nextId++
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      callbacks.delete(id)
    })
    vi.spyOn(performance, 'now').mockReturnValue(0)
  }

  const step = (): boolean => {
    const entry = callbacks.entries().next().value
    if (!entry) return false
    callbacks.delete(entry[0])
    clock += DT
    entry[1](clock)
    return true
  }

  const sized = (w: number, h: number) => ({
    ...doc,
    width: w,
    height: h,
    layers: [createLayer('a', 'A', w, h)],
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const RED = 0xff0000ff
  const BLUE = 0x0000ffff

  const stroke = (indices: number[], color: number, ms = DT, isDrawn = true): HandStep => ({
    indices: Uint32Array.from(indices),
    colors: new Uint32Array(indices.length).fill(color),
    delays: new Float32Array(indices.length).fill(ms),
    isDrawn,
  })

  /** jsdom has no pixels, so one fake sheet stands in for the offscreen canvas of a 16x16 doc. */
  const sheet = () => {
    let data = new Uint8ClampedArray(16 * 16 * 4)
    vi.spyOn(CanvasRenderingContext2D.prototype, 'getImageData').mockImplementation(() => {
      const image = new ImageData(16, 16)
      image.data.set(data)
      return image
    })
    vi.spyOn(CanvasRenderingContext2D.prototype, 'putImageData').mockImplementation((image) => {
      if (image.width === 16) data = image.data.slice()
    })
    return (index: number): number => pack(data, index * 4)
  }

  const pack = (data: Uint8ClampedArray, o: number): number => {
    const [r = 0, g = 0, b = 0, a = 0] = data.subarray(o, o + 4)
    return ((r << 24) | (g << 16) | (b << 8) | a) >>> 0
  }

  const painted = (): EditorDocument => {
    const layer = createLayer('a', 'A', 16, 16)
    writePixel(celOf(layer, 0).pixels, 1, 0, BLUE)
    return { ...doc, layers: [layer] }
  }

  it('shows an earlier color until a later stroke covers it, then the document', () => {
    stubFrames()
    const colorAt = sheet()
    const { renderer } = setup()
    renderer.render(doc, 'all', V0)
    renderer.reveal(painted(), [stroke([1], RED), stroke([1], BLUE)], V0)

    const seen: number[] = []
    while (step()) seen.push(colorAt(1))

    expect(seen).toEqual([RED, BLUE])
    expect(callbacks.size).toBe(0)
  })

  it('paints as many pixels as the time allows', () => {
    stubFrames()
    const colorAt = sheet()
    const { renderer } = setup()
    renderer.render(doc, 'all', V0)
    renderer.reveal(doc, [stroke([0, 1, 2, 3, 4, 5], RED, DT / 2)], V0)

    step()

    expect([0, 1, 2, 3].map(colorAt)).toEqual([RED, RED, 0, 0])
  })

  it('plays a second batch after the first one', () => {
    stubFrames()
    const colorAt = sheet()
    const { renderer } = setup()
    renderer.render(doc, 'all', V0)
    renderer.reveal(doc, [stroke([0, 1], RED)], V0)
    renderer.reveal(doc, [stroke([2, 3], RED)], V0)

    step()
    step()
    step()

    expect([0, 1, 2, 3].map(colorAt)).toEqual([RED, RED, RED, 0])
  })

  it('speeds up a long queue: 10 minutes of strokes end within 130 s', () => {
    stubFrames()
    sheet()
    const { renderer } = setup()
    renderer.render(doc, 'all', V0)
    renderer.reveal(
      doc,
      Array.from({ length: 600 }, () => stroke([0], RED, 1000)),
      V0,
    )

    while (step());

    expect(clock).toBeGreaterThan(30_000)
    expect(clock).toBeLessThan(130_000)
  })

  it('catches up after the tab was hidden', () => {
    stubFrames()
    sheet()
    const { renderer } = setup()
    renderer.render(doc, 'all', V0)
    renderer.reveal(doc, [stroke([0, 1, 2], RED, 1000)], V0)
    clock = 5000

    step()

    expect(callbacks.size).toBe(0)
  })

  it('never covers what someone else draws during the playback', () => {
    stubFrames()
    const colorAt = sheet()
    const { renderer } = setup()
    renderer.render(doc, 'all', V0)
    const steps = [stroke([0, 1, 2, 3, 4], RED)]
    renderer.reveal(doc, steps, V0)
    renderer.render(painted(), { x: 1, y: 0, w: 1, h: 1 }, V0)

    step()
    step()
    step()

    expect([0, 1, 2].map(colorAt)).toEqual([RED, BLUE, RED])
    expect(steps[0]?.colors[1]).toBe(RED)
  })

  it.each([
    ['a drawn step', true, 1],
    ['an instant step', false, 0],
  ])('shows the pencil during %s: %s', (_, isDrawn, pencils) => {
    stubFrames()
    sheet()
    const { renderer, ctx } = setup()
    renderer.render(doc, 'all', V0)
    const rotate = vi.spyOn(ctx, 'rotate')
    renderer.reveal(doc, [stroke([0, 1, 2], RED, 1000, isDrawn)], V0)

    step()
    expect(rotate).toHaveBeenCalledTimes(pencils)

    rotate.mockClear()
    renderer.render(doc, 'all', V0)
    expect(rotate).not.toHaveBeenCalled()
  })

  it('touches only the tiles that hold the painted pixels', () => {
    stubFrames()
    const d = sized(200, 200)
    const get = vi.spyOn(CanvasRenderingContext2D.prototype, 'getImageData')
    const { renderer } = setup()
    renderer.render(d, 'all', V0)
    get.mockClear()
    renderer.reveal(d, [stroke([0, 70, 64 * 200 + 1, 5], RED, DT / 3)], V0)
    step()
    expect(get.mock.calls).toEqual([
      [0, 0, 64, 64],
      [64, 0, 64, 64],
      [0, 64, 64, 64],
    ])
  })

  it('copies the painted pixel into a partial edge tile', () => {
    stubFrames()
    const d = sized(100, 90)
    const put = vi.spyOn(CanvasRenderingContext2D.prototype, 'putImageData')
    const { renderer } = setup()
    renderer.render(d, 'all', V0)
    put.mockClear()
    renderer.reveal(d, [stroke([66 * 100 + 70, 0], 0x112233ff)], V0)
    step()
    const [img, x, y] = put.mock.calls.at(-1) ?? []
    expect([x, y]).toEqual([64, 64])
    expect(img && pack(img.data, (2 * 36 + 6) * 4)).toBe(0x112233ff)
  })

  it.each([
    ['render all', (r: CanvasRenderer) => r.render(doc, 'all', V0)],
    ['dispose', (r: CanvasRenderer) => r.dispose()],
  ])('cancels the pending frame on %s', (_, act) => {
    stubFrames()
    const { renderer } = setup()
    renderer.render(doc, 'all', V0)
    renderer.reveal(doc, [stroke([1, 2, 3], RED)], V0)
    act(renderer)
    expect(callbacks.size).toBe(0)
  })

  it.each([
    ['the size differs', sized(32, 32), [stroke([1], RED)]],
    [
      'too many pixels wait',
      doc,
      [stroke([], RED), { ...stroke([], RED), indices: new Uint32Array(8_000_001) }],
    ],
  ])('shows the finished drawing at once when %s', (_, next, steps) => {
    stubFrames()
    const put = vi.spyOn(CanvasRenderingContext2D.prototype, 'putImageData')
    const { renderer } = setup()
    renderer.render(doc, 'all', V0)
    renderer.reveal(next, steps, V0)
    expect(callbacks.size).toBe(0)
    expect(put.mock.calls.at(-1)?.[0].width).toBe(next.width)
  })

  it('requests no frame for steps without pixels', () => {
    stubFrames()
    const { renderer } = setup()
    renderer.render(doc, 'all', V0)
    renderer.reveal(doc, [], V0)
    expect(callbacks.size).toBe(0)
  })
})

describe('selection overlay', () => {
  const rect = { x: 1, y: 1, w: 2, h: 2 }
  const by = { x: 3, y: 0 }
  const part = new Uint8ClampedArray(2 * 2 * 4).fill(255)

  const shown = () => {
    const made = setup()
    made.renderer.render(doc, 'all', V0)
    return made
  }

  afterEach(() => vi.restoreAllMocks())

  it('draws a dashed outline at rect + by and clears the dash after', () => {
    const { renderer, ctx } = shown()
    const dash = vi.spyOn(ctx, 'setLineDash')
    const stroke = vi.spyOn(ctx, 'strokeRect')
    renderer.setCamera({ zoom: 2, panX: 10, panY: 20 })
    stroke.mockClear()
    renderer.setSelection({ rect, by, part: null })
    expect(stroke.mock.calls.filter((c) => c.join() === '17.5,21.5,5,5')).toHaveLength(2)
    expect(dash.mock.calls.some(([segments]) => Array.from(segments).length > 0)).toBe(true)
    expect(ctx.getLineDash()).toEqual([])
  })

  it('with a part, covers the source square and draws the part at the offset', () => {
    const put = vi.spyOn(CanvasRenderingContext2D.prototype, 'putImageData')
    const { renderer, ctx } = shown()
    renderer.setCamera({ zoom: 2, panX: 10, panY: 20 })
    const styles: unknown[] = []
    const origins: number[][] = []
    const fill = vi.spyOn(ctx, 'fillRect').mockImplementation(() => {
      styles.push(ctx.fillStyle)
      origins.push([ctx.getTransform().e, ctx.getTransform().f])
    })
    const image = vi.spyOn(ctx, 'drawImage')
    put.mockClear()
    fill.mockClear()
    renderer.setSelection({ rect, by, part })
    expect(put).toHaveBeenCalledTimes(1)
    expect(put.mock.calls[0]?.[0].data).toEqual(part)
    expect(origins.at(-1)).toEqual([10, 20])
    expect(fill).toHaveBeenLastCalledWith(2, 2, 4, 4)
    expect(styles.at(-1)).toBeInstanceOf(CanvasPattern)
    expect(image).toHaveBeenLastCalledWith(
      expect.objectContaining({ width: 2, height: 2 }),
      8,
      2,
      4,
      4,
    )
  })

  it('keeps the part canvas while the part is the same array', () => {
    const put = vi.spyOn(CanvasRenderingContext2D.prototype, 'putImageData')
    const { renderer, ctx } = shown()
    put.mockClear()
    renderer.setSelection({ rect, by, part })
    renderer.setSelection({ rect, by: { x: 4, y: 1 }, part })
    expect(put).toHaveBeenCalledTimes(1)
    renderer.setSelection({ rect, by, part: part.slice() })
    expect(put).toHaveBeenCalledTimes(2)
    const image = vi.spyOn(ctx, 'drawImage')
    image.mockClear()
    renderer.setSelection({ rect, by, part: null })
    expect(image).toHaveBeenCalledTimes(1)
  })

  it('clips a part pushed past the right edge', () => {
    const { renderer, ctx } = shown()
    const clip = vi.spyOn(ctx, 'clip')
    const box = vi.spyOn(ctx, 'rect')
    clip.mockClear()
    box.mockClear()
    renderer.setSelection({ rect, by: { x: 14, y: 0 }, part })
    expect(clip).toHaveBeenCalled()
    expect(box).toHaveBeenCalledWith(0, 0, 16, 16)
  })

  it('setSelection(null) removes the outline and the part', () => {
    const { renderer, ctx } = shown()
    renderer.setSelection({ rect, by, part })
    const stroke = vi.spyOn(ctx, 'strokeRect')
    const image = vi.spyOn(ctx, 'drawImage')
    stroke.mockClear()
    image.mockClear()
    renderer.setSelection(null)
    expect(stroke).toHaveBeenCalledTimes(1)
    expect(image).toHaveBeenCalledTimes(1)
  })
})
