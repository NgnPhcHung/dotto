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

  const stroke = (indices: number[], color: number, ms = DT): HandStep => ({
    indices: Uint32Array.from(indices),
    colors: new Uint32Array(indices.length).fill(color),
    delays: new Float32Array(indices.length).fill(ms),
  })

  /** The first stroke of a stage, as the service records it. */
  const staged = (index: number): HandStep => ({ ...stroke([index], RED, 0), pauseMs: 2000 })

  /** The service marks the first stroke of every apply_ops call as a stage. */
  const opening = (step: HandStep): HandStep => ({ ...step, pauseMs: 2000 })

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

  const seconds = (n: number): HandStep[] => Array.from({ length: n }, () => stroke([2], RED, 1000))

  /** Steps until `index` shows red, and returns the clock of that tick. */
  const clockWhenRed = (colorAt: (index: number) => number, index: number): number => {
    while (colorAt(index) !== RED && step());
    return clock
  }

  it('speeds up a long queue: 10 minutes of strokes end after about 313 s', () => {
    stubFrames()
    sheet()
    const { renderer } = setup()
    renderer.render(doc, 'all', V0)
    renderer.reveal(doc, seconds(600), V0)

    while (step());

    expect(clock).toBeGreaterThan(300_000)
    expect(clock).toBeLessThan(330_000)
  })

  it('plays 2 minutes of strokes in 2 minutes', () => {
    stubFrames()
    sheet()
    const { renderer } = setup()
    renderer.render(doc, 'all', V0)
    renderer.reveal(doc, seconds(120), V0)

    while (step());

    expect(Math.abs(clock - 120_000)).toBeLessThanOrEqual(2 * DT)
  })

  it('keeps the pause between stages at 2 s while the strokes speed up', () => {
    stubFrames()
    const colorAt = sheet()
    const { renderer } = setup()
    renderer.render(doc, 'all', V0)
    renderer.reveal(doc, [opening(stroke([0], RED, 1000)), staged(1), ...seconds(300)], V0)
    const before = clockWhenRed(colorAt, 0)
    const after = clockWhenRed(colorAt, 1)

    expect(Math.abs(after - before - 2000)).toBeLessThanOrEqual(2 * DT)
  })

  it('draws the rest of a stage at the normal speed once its pause ends', () => {
    stubFrames()
    const colorAt = sheet()
    const { renderer } = setup()
    renderer.render(doc, 'all', V0)
    const stage: HandStep = { ...stroke([1, 2, 3, 4], RED), pauseMs: 2010 }
    stage.delays[0] = 0
    renderer.reveal(doc, [opening(stroke([0], RED)), stage, ...seconds(1)], V0)

    const done = clockWhenRed(colorAt, 4)

    expect(Math.abs(done - (2010 + 4 * DT))).toBeLessThanOrEqual(2 * DT)
  })

  it('does not count the pause twice on the tick that ends it', () => {
    stubFrames()
    const colorAt = sheet()
    const { renderer } = setup()
    renderer.render(doc, 'all', V0)
    renderer.reveal(doc, [opening(stroke([0], RED)), staged(1), ...seconds(1)], V0)
    clock = 2100 - DT

    step()

    expect([colorAt(1), colorAt(2)]).toEqual([RED, 0])
  })

  it('does not count pauses as strokes left to draw', () => {
    stubFrames()
    sheet()
    const { renderer } = setup()
    renderer.render(doc, 'all', V0)
    const stages = Array.from({ length: 30 }, () => staged(1))
    renderer.reveal(
      doc,
      [opening(stroke([2], RED, 1000)), ...seconds(59), ...stages, ...seconds(60)],
      V0,
    )

    while (step());

    expect(Math.abs(clock - 180_000)).toBeLessThanOrEqual(2 * DT)
  })

  it('starts the first stage on a new canvas at once', () => {
    stubFrames()
    const colorAt = sheet()
    const { renderer } = setup()
    renderer.render(doc, 'all', V0)
    renderer.reveal(doc, [staged(1), ...seconds(1)], V0)

    step()

    expect(colorAt(1)).toBe(RED)
  })

  it.each([
    [5000, 0, 0],
    [500, 0, 1500],
    [5000, 220, 220],
  ])(
    'on a canvas still for %i ms, after a %i ms redraw the stage starts at %i ms',
    (still, redraw, wait) => {
      stubFrames()
      const colorAt = sheet()
      const { renderer } = setup()
      renderer.render(doc, 'all', V0)
      renderer.reveal(doc, [stroke([0], RED)], V0)
      while (step());
      clock += still
      const sent = clock
      vi.mocked(performance.now).mockReturnValue(sent)

      const first = redraw ? [stroke([3], RED, redraw)] : []
      renderer.reveal(doc, [...first, staged(1), ...seconds(1)], V0)

      expect(Math.abs(clockWhenRed(colorAt, 1) - sent - wait)).toBeLessThanOrEqual(2 * DT)
    },
  )

  it('does not redraw on a tick inside a pause, and asks for the next one', () => {
    stubFrames()
    sheet()
    const { renderer, ctx } = setup()
    renderer.render(doc, 'all', V0)
    renderer.reveal(doc, [opening(stroke([0], RED)), staged(1)], V0)
    step()
    const draws = vi.spyOn(ctx, 'drawImage')
    draws.mockClear()

    step()

    expect(draws).not.toHaveBeenCalled()
    expect(callbacks.size).toBe(1)
  })

  it('catches up after the tab was hidden', () => {
    stubFrames()
    sheet()
    const { renderer } = setup()
    renderer.render(doc, 'all', V0)
    renderer.reveal(doc, [opening(stroke([0, 1, 2], RED, 1000)), staged(3)], V0)
    clock = 5100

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

  const undone = { x: 1, y: 0, w: 1, h: 1 }

  it('an undo during the playback shows the whole document and drops the waiting strokes', () => {
    stubFrames()
    const colorAt = sheet()
    const { renderer } = setup()
    renderer.render(doc, 'all', V0)
    renderer.reveal(doc, [stroke([0, 1, 2], RED)], V0)
    step()

    renderer.render(painted(), undone, V0, true)

    expect([0, 1, 2].map(colorAt)).toEqual([0, BLUE, 0])
    expect(callbacks.size).toBe(0)
  })

  it('a drawing sent after that undo waits only for the stage pause', () => {
    stubFrames()
    const colorAt = sheet()
    const { renderer } = setup()
    renderer.render(doc, 'all', V0)
    renderer.reveal(doc, [stroke([0], RED), ...seconds(20)], V0)
    step()
    renderer.render(doc, undone, V0, true)
    const sent = clock + 500
    clock = sent
    vi.mocked(performance.now).mockReturnValue(sent)

    renderer.reveal(doc, [staged(5)], V0)

    expect(Math.abs(clockWhenRed(colorAt, 5) - sent - 1500)).toBeLessThanOrEqual(2 * DT)
  })

  it('an undo with no playback puts only its rect', () => {
    stubFrames()
    const put = vi.spyOn(CanvasRenderingContext2D.prototype, 'putImageData')
    const { renderer } = setup()
    renderer.render(doc, 'all', V0)
    put.mockClear()

    renderer.render(doc, undone, V0, true)

    expect(put.mock.calls.map(([image]) => [image.width, image.height])).toEqual([[1, 1]])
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
