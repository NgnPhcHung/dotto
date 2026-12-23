import type { Rect } from './geometry.ts'
import { type EditorDocument, frameCount } from './layer.ts'
import { TILE } from './pixel-tiles.ts'

// Blends one pixel of every given tile (bottom to top) into `out` at `outIndex`.
const blendPixel = (
  tiles: readonly Uint8ClampedArray[],
  srcIndex: number,
  out: Uint8ClampedArray,
  outIndex: number,
): void => {
  let c0 = 0
  let c1 = 0
  let c2 = 0
  let da = 0
  for (const tile of tiles) {
    const sa = (tile[srcIndex + 3] ?? 0) / 255
    if (sa === 0) continue
    const outA = sa + da * (1 - sa)
    const destWeight = da * (1 - sa)
    c0 = ((tile[srcIndex] ?? 0) * sa + c0 * destWeight) / outA
    c1 = ((tile[srcIndex + 1] ?? 0) * sa + c1 * destWeight) / outA
    c2 = ((tile[srcIndex + 2] ?? 0) * sa + c2 * destWeight) / outA
    da = outA
  }
  if (da === 0) return
  out[outIndex] = Math.round(c0)
  out[outIndex + 1] = Math.round(c1)
  out[outIndex + 2] = Math.round(c2)
  out[outIndex + 3] = Math.round(da * 255)
}

// Which frame to composite; onion adds its neighbours, faded, behind it.
export type FrameView = { readonly frame: number; readonly onion: boolean }

const ONION_ALPHA = 0.3

// Tiles no visible layer has painted are skipped; their pixels stay 0,0,0,0.
const compositeFrame = (doc: EditorDocument, frame: number, area: Rect): Uint8ClampedArray => {
  const out = new Uint8ClampedArray(area.w * area.h * 4)
  const cels = doc.layers.filter((layer) => layer.visible).map((layer) => layer.cels[frame])
  const cols = Math.ceil(doc.width / TILE)
  for (let ty = Math.floor(area.y / TILE); ty * TILE < area.y + area.h; ty++) {
    for (let tx = Math.floor(area.x / TILE); tx * TILE < area.x + area.w; tx++) {
      const tiles = cels
        .map((cel) => cel?.tiles[ty * cols + tx])
        .filter((tile) => tile !== undefined)
      if (tiles.length === 0) continue
      const y1 = Math.min(area.y + area.h, (ty + 1) * TILE)
      const x1 = Math.min(area.x + area.w, (tx + 1) * TILE)
      for (let y = Math.max(area.y, ty * TILE); y < y1; y++) {
        for (let x = Math.max(area.x, tx * TILE); x < x1; x++) {
          const srcIndex = ((y % TILE) * TILE + (x % TILE)) * 4
          blendPixel(tiles, srcIndex, out, ((y - area.y) * area.w + x - area.x) * 4)
        }
      }
    }
  }
  return out
}

const fadeAlpha = (pixels: Uint8ClampedArray): Uint8ClampedArray => {
  for (let i = 3; i < pixels.length; i += 4) pixels[i] = Math.round((pixels[i] ?? 0) * ONION_ALPHA)
  return pixels
}

// rect must be inside the doc (callers pass patchBounds/unionRect results).
export const compositeLayers = (
  doc: EditorDocument,
  view: FrameView,
  rect?: Rect,
): Uint8ClampedArray => {
  const area = rect ?? { x: 0, y: 0, w: doc.width, h: doc.height }
  const current = compositeFrame(doc, view.frame, area)
  if (!view.onion) return current
  const ghosts = [view.frame - 1, view.frame + 1]
    .filter((frame) => frame >= 0 && frame < frameCount(doc))
    .map((frame) => fadeAlpha(compositeFrame(doc, frame, area)))
  if (ghosts.length === 0) return current
  // Bottom to top: prev, next, then the active frame over them.
  const stack = [...ghosts, current]
  // blendPixel reads every source before it writes, so blending into `current` is safe.
  for (let i = 0; i < current.length; i += 4) blendPixel(stack, i, current, i)
  return current
}

/** The colors (0xRRGGBBAA) shown at `indices`; only the touched part of each tile is blended. */
export const compositePixels = (
  doc: EditorDocument,
  view: FrameView,
  indices: Uint32Array,
): Uint32Array => {
  const cols = Math.ceil(doc.width / TILE)
  const tileOf = (x: number, y: number): number =>
    Math.floor(y / TILE) * cols + Math.floor(x / TILE)
  const bounds = new Map<number, { x0: number; y0: number; x1: number; y1: number }>()
  for (const index of indices) {
    const x = index % doc.width
    const y = (index - x) / doc.width
    const key = tileOf(x, y)
    const b = bounds.get(key)
    if (!b) bounds.set(key, { x0: x, y0: y, x1: x, y1: y })
    else {
      b.x0 = Math.min(b.x0, x)
      b.y0 = Math.min(b.y0, y)
      b.x1 = Math.max(b.x1, x)
      b.y1 = Math.max(b.y1, y)
    }
  }
  const tiles = new Map(
    [...bounds].map(([key, { x0, y0, x1, y1 }]) => {
      const rect = { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }
      return [key, { rect, data: compositeLayers(doc, view, rect) }]
    }),
  )
  return Uint32Array.from(indices, (index) => {
    const x = index % doc.width
    const y = (index - x) / doc.width
    const tile = tiles.get(tileOf(x, y))
    if (!tile) return 0
    const o = ((y - tile.rect.y) * tile.rect.w + x - tile.rect.x) * 4
    const [r = 0, g = 0, b = 0, a = 0] = tile.data.subarray(o, o + 4)
    return ((r << 24) | (g << 16) | (b << 8) | a) >>> 0
  })
}
