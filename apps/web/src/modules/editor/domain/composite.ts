import type { Rect } from './geometry.ts'
import type { EditorDocument } from './layer.ts'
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

// rect must be inside the doc (callers pass patchBounds/unionRect results).
// Tiles no visible layer has painted are skipped; their pixels stay 0,0,0,0.
export const compositeLayers = (doc: EditorDocument, rect?: Rect): Uint8ClampedArray => {
  const area = rect ?? { x: 0, y: 0, w: doc.width, h: doc.height }
  const out = new Uint8ClampedArray(area.w * area.h * 4)
  const layers = doc.layers.filter((layer) => layer.visible)
  const cols = Math.ceil(doc.width / TILE)
  for (let ty = Math.floor(area.y / TILE); ty * TILE < area.y + area.h; ty++) {
    for (let tx = Math.floor(area.x / TILE); tx * TILE < area.x + area.w; tx++) {
      const tiles = layers
        .map((layer) => layer.pixels.tiles[ty * cols + tx])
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
