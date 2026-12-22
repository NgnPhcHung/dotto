// @vitest-environment jsdom
import 'vitest-canvas-mock'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { compositeLayers } from '../domain/composite.ts'
import { celOf, createLayer } from '../domain/layer.ts'
import { writePixel } from '../domain/pixel-tiles.ts'
import { chunkRect, createCanvasRenderer } from './canvas-renderer.adapter.ts'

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

  it('reveals 7 pixels in the first frame of 300 queued', () => {
    stubFrames()
    const known = new ImageData(16, 16)
    known.data.fill(9)
    vi.spyOn(CanvasRenderingContext2D.prototype, 'getImageData').mockReturnValue(known)
    const put = vi.spyOn(CanvasRenderingContext2D.prototype, 'putImageData')
    const { renderer } = setup()
    renderer.render(doc, 'all', V0)
    renderer.reveal(
      doc,
      Uint32Array.from({ length: 200 }, (_, i) => i),
      V0,
    )
    renderer.reveal(
      doc,
      Uint32Array.from({ length: 100 }, (_, i) => i),
      V0,
    )
    step()
    const data = put.mock.calls.at(-1)?.[0].data
    expect(data?.filter((_, i) => i % 4 === 0 && data[i] === 0)).toHaveLength(7)
  })

  it('finishes a 512x512 queue within 241 frames', () => {
    stubFrames()
    const big = sized(512, 512)
    const put = vi.spyOn(CanvasRenderingContext2D.prototype, 'putImageData')
    const { renderer } = setup()
    renderer.render(big, 'all', V0)
    put.mockClear()
    renderer.reveal(
      big,
      Uint32Array.from({ length: 512 * 512 }, (_, i) => i),
      V0,
    )
    let frames = 0
    while (step()) frames++
    expect(frames).toBeLessThanOrEqual(241)
    expect(frames).toBeGreaterThan(200)
    expect(put.mock.calls.some(([img]) => img.width > 64)).toBe(false)
  })

  it('touches only the tiles that hold the frame pixels', () => {
    stubFrames()
    const d = sized(200, 200)
    const get = vi.spyOn(CanvasRenderingContext2D.prototype, 'getImageData')
    const { renderer } = setup()
    renderer.render(d, 'all', V0)
    get.mockClear()
    renderer.reveal(d, Uint32Array.of(0, 70, 64 * 200 + 1), V0)
    step()
    expect(get.mock.calls).toEqual([
      [0, 0, 64, 64],
      [64, 0, 64, 64],
      [0, 64, 64, 64],
    ])
  })

  it('keeps shown pixels except the revealed ones', () => {
    stubFrames()
    const d = sized(16, 16)
    const known = new ImageData(16, 16)
    known.data.fill(9)
    vi.spyOn(CanvasRenderingContext2D.prototype, 'getImageData').mockReturnValue(known)
    const put = vi.spyOn(CanvasRenderingContext2D.prototype, 'putImageData')
    const { renderer } = setup()
    renderer.render(d, 'all', V0)
    renderer.reveal(d, Uint32Array.of(17), V0)
    step()
    const data = put.mock.calls.at(-1)?.[0].data
    const expected = new Uint8ClampedArray(16 * 16 * 4).fill(9)
    expected.set(
      compositeLayers(d, V0, { x: 0, y: 0, w: 16, h: 16 }).subarray(17 * 4, 17 * 4 + 4),
      17 * 4,
    )
    expect(data).toEqual(expected)
  })

  it('cancels the pending frame on render all', () => {
    stubFrames()
    const { renderer } = setup()
    renderer.render(doc, 'all', V0)
    renderer.reveal(doc, Uint32Array.of(1, 2, 3), V0)
    renderer.render(doc, 'all', V0)
    expect(callbacks.size).toBe(0)
  })

  it('renders fully and requests no frame when the size differs', () => {
    stubFrames()
    const put = vi.spyOn(CanvasRenderingContext2D.prototype, 'putImageData')
    const { renderer } = setup()
    renderer.render(doc, 'all', V0)
    renderer.reveal(sized(32, 32), Uint32Array.of(1), V0)
    expect(callbacks.size).toBe(0)
    expect(put.mock.calls.at(-1)?.[0].width).toBe(32)
  })

  it('cancels the pending frame on dispose', () => {
    stubFrames()
    const { renderer } = setup()
    renderer.render(doc, 'all', V0)
    renderer.reveal(doc, Uint32Array.of(1), V0)
    renderer.dispose()
    expect(callbacks.size).toBe(0)
  })

  it('renders fully and requests no frame when the deadline has passed', () => {
    stubFrames()
    const d = sized(200, 200)
    const put = vi.spyOn(CanvasRenderingContext2D.prototype, 'putImageData')
    const { renderer } = setup()
    renderer.render(d, 'all', V0)
    renderer.reveal(d, Uint32Array.of(1, 2, 3), V0)
    put.mockClear()
    clock = 5000
    step()
    expect(put.mock.calls.at(-1)?.[0].width).toBe(200)
    expect(callbacks.size).toBe(0)
  })

  it('ignores an empty order', () => {
    stubFrames()
    const d = sized(200, 200)
    const get = vi.spyOn(CanvasRenderingContext2D.prototype, 'getImageData')
    const { renderer } = setup()
    renderer.render(d, 'all', V0)
    get.mockClear()
    renderer.reveal(d, Uint32Array.of(0), V0)
    renderer.reveal(d, new Uint32Array(0), V0)
    renderer.reveal(d, Uint32Array.of(64 * 200 + 1), V0)
    while (step());
    expect(get.mock.calls).toContainEqual([0, 64, 64, 64])
  })

  it('keeps the queue on a dirty-rect render', () => {
    stubFrames()
    const get = vi.spyOn(CanvasRenderingContext2D.prototype, 'getImageData')
    const { renderer } = setup()
    renderer.render(doc, 'all', V0)
    get.mockClear()
    renderer.reveal(doc, Uint32Array.of(0, 1, 2), V0)
    renderer.render(doc, { x: 5, y: 5, w: 1, h: 1 }, V0)
    expect(callbacks.size).toBe(1)
    step()
    expect(get).toHaveBeenCalled()
  })

  it('copies the revealed pixel into a partial edge tile', () => {
    stubFrames()
    const layer = createLayer('a', 'A', 100, 90)
    writePixel(celOf(layer, 0).pixels, 70, 66, 0x112233ff)
    const d = { ...sized(100, 90), layers: [layer] }
    const put = vi.spyOn(CanvasRenderingContext2D.prototype, 'putImageData')
    const { renderer } = setup()
    renderer.render(d, 'all', V0)
    renderer.reveal(d, Uint32Array.of(66 * 100 + 70), V0)
    put.mockClear()
    step()
    const [img, x, y] = put.mock.calls.at(-1) ?? []
    expect([x, y]).toEqual([64, 64])
    const o = (2 * 36 + 6) * 4
    expect(Array.from(img?.data.subarray(o, o + 4) ?? [])).toEqual([0x11, 0x22, 0x33, 0xff])
  })

  it('composites from the view it was given', () => {
    stubFrames()
    const layer = createLayer('a', 'A', 16, 16, 2)
    writePixel(celOf(layer, 1).pixels, 2, 2, 0x00ff00ff)
    const d = { ...doc, layers: [layer] }
    const put = vi.spyOn(CanvasRenderingContext2D.prototype, 'putImageData')
    const { renderer } = setup()
    renderer.render(d, 'all', V0)
    renderer.reveal(d, Uint32Array.of(2 * 16 + 2), { frame: 1, onion: false })
    step()
    expect(put.mock.calls.at(-1)?.[0].data[(2 * 16 + 2) * 4 + 3]).toBe(255)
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
