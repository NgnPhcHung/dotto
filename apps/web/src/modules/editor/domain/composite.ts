import type { Rect } from './geometry.ts'
import type { EditorDocument } from './layer.ts'

// rect must be inside the doc (callers pass patchBounds/unionRect results)
export const compositeLayers = (doc: EditorDocument, rect?: Rect): Uint8ClampedArray => {
  const area = rect ?? { x: 0, y: 0, w: doc.width, h: doc.height }
  const out = new Uint8ClampedArray(area.w * area.h * 4)
  const layers = doc.layers.filter((layer) => layer.visible)
  for (let y = 0; y < area.h; y++) {
    for (let x = 0; x < area.w; x++) {
      const srcIndex = ((area.y + y) * doc.width + area.x + x) * 4
      const outIndex = (y * area.w + x) * 4
      let c0 = 0
      let c1 = 0
      let c2 = 0
      let da = 0
      for (const layer of layers) {
        const sa = (layer.pixels[srcIndex + 3] ?? 0) / 255
        const outA = sa + da * (1 - sa)
        if (outA === 0) continue
        const destWeight = da * (1 - sa)
        c0 = ((layer.pixels[srcIndex] ?? 0) * sa + c0 * destWeight) / outA
        c1 = ((layer.pixels[srcIndex + 1] ?? 0) * sa + c1 * destWeight) / outA
        c2 = ((layer.pixels[srcIndex + 2] ?? 0) * sa + c2 * destWeight) / outA
        da = outA
      }
      if (da === 0) continue
      out[outIndex] = Math.round(c0)
      out[outIndex + 1] = Math.round(c1)
      out[outIndex + 2] = Math.round(c2)
      out[outIndex + 3] = Math.round(da * 255)
    }
  }
  return out
}
