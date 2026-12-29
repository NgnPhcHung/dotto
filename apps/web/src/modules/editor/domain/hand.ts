import type { Op } from '@dotto/contract'
import { linePoints } from './tools/line.tool.ts'

/** One thing the hand does. The canvas plays steps in order, apart from the finished document. */
export type HandStep = {
  /** y * width + x, in the order the hand paints them. */
  readonly indices: Uint32Array
  /** What the canvas shows at `indices[n]` once painted, as 0xRRGGBBAA. */
  readonly colors: Uint32Array
  /** Milliseconds the hand needs to get to `indices[n]`. */
  readonly delays: Float32Array
  /**
   * Real milliseconds the canvas rests before the first pixel, on the first stroke of a stage.
   * The speed-up never shortens it.
   */
  readonly pauseMs?: number
}

type Size = { readonly width: number; readonly height: number }

const SIDES_PER_SEC = 0.8
const BRUSHES_PER_SIDE = 8
const LIFT_MS = 60
/** The hand moves this much faster while it is off the paper. */
const LIFTED_SPEED = 4
/** People slow down where a stroke starts, ends or turns (Sezgin et al. 2001). */
const END_SLOWDOWN = 1.8
const CORNER_SLOWDOWN = 2.5
/** Cosine of about 50 degrees: the steps of a pixel line are not corners. */
const CORNER_COS = 0.65

const outlinePath = (op: Extract<Op, { op: 'rect' }>, width: number): Uint32Array => {
  const x0 = Math.min(op.from.x, op.to.x)
  const x1 = Math.max(op.from.x, op.to.x)
  const y0 = Math.min(op.from.y, op.to.y)
  const y1 = Math.max(op.from.y, op.to.y)
  const path = new Set<number>()
  for (let x = x0; x <= x1; x++) path.add(y0 * width + x)
  for (let y = y0; y <= y1; y++) path.add(y * width + x1)
  for (let x = x1; x >= x0; x--) path.add(y1 * width + x)
  for (let y = y1; y >= y0; y--) path.add(y * width + x0)
  return Uint32Array.from(path)
}

/**
 * Back-and-forth diagonal bands, the way a hand shades an area. Band, place along the band and
 * place across it are packed in one number, so a big area sorts without a compare callback.
 */
const sweepPath = (area: Uint32Array, { width, height }: Size, brush: number): Uint32Array => {
  const span = width + height
  const keys = Float64Array.from(area, (index) => {
    const x = index % width
    const y = (index - x) / width
    const band = Math.floor((x + y) / brush)
    const along = x - y + height
    return (band * span + (band % 2 === 0 ? along : span - along)) * brush + ((x + y) % brush)
  }).sort()
  return Uint32Array.from(keys, (key) => {
    const across = key % brush
    const place = Math.floor(key / brush)
    const band = Math.floor(place / span)
    const along = band % 2 === 0 ? place % span : span - (place % span)
    const sum = band * brush + across
    const x = (sum + along - height) / 2
    return (sum - x) * width + x
  })
}

/** The pixels of one op in the order a hand would paint them, and how wide its brush is. */
export const handPath = (
  op: Op,
  changed: Uint32Array,
  size: Size,
): { indices: Uint32Array; brush: number } => {
  const { width } = size
  if (op.op === 'pixels') {
    return { indices: Uint32Array.from(op.points, (p) => p.y * width + p.x), brush: 1 }
  }
  if (op.op === 'line') {
    const points = linePoints(op.from, op.to)
    const isBackward = points[0]?.x !== op.from.x || points[0]?.y !== op.from.y
    if (isBackward) points.reverse()
    return { indices: Uint32Array.from(points, (p) => p.y * width + p.x), brush: 1 }
  }
  if (op.op === 'rect' && !op.filled) return { indices: outlinePath(op, width), brush: 1 }
  const brush = Math.max(2, Math.round(Math.max(size.width, size.height) / BRUSHES_PER_SIDE))
  return { indices: sweepPath(changed, size, brush), brush }
}

/** The first delay is 0: the pause before a stroke belongs to the caller. */
export const handDelays = (indices: Uint32Array, brush: number, size: Size): Float32Array => {
  const { width } = size
  const pixelMs = 1000 / (SIDES_PER_SEC * Math.max(size.width, size.height))
  const reach = brush * 1.5
  const delta = (from: number, to: number): { x: number; y: number; length: number } => {
    const a = indices[from] ?? 0
    const b = indices[to] ?? 0
    const x = (b % width) - (a % width)
    const y = Math.floor(b / width) - Math.floor(a / width)
    return { x, y, length: Math.hypot(x, y) }
  }
  const isTouching = (n: number): boolean =>
    n > 0 && n < indices.length && delta(n - 1, n).length <= reach
  const isCorner = (n: number): boolean => {
    if (![n - 1, n, n + 1, n + 2].every(isTouching)) return false
    const a = delta(n - 2, n)
    const b = delta(n, n + 2)
    return a.x * b.x + a.y * b.y < CORNER_COS * a.length * b.length
  }
  return Float32Array.from(indices, (_, n) => {
    if (n === 0) return 0
    const { length } = delta(n - 1, n)
    if (length > reach) return LIFT_MS + (length * pixelMs) / LIFTED_SPEED
    if (brush > 1) return pixelMs / brush
    const isEnd = !isTouching(n - 1) || !isTouching(n + 1)
    return length * pixelMs * (isCorner(n) ? CORNER_SLOWDOWN : isEnd ? END_SLOWDOWN : 1)
  })
}
