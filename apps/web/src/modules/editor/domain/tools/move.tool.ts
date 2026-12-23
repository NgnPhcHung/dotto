import type { Point } from '../geometry.ts'
import type { Cel } from '../layer.ts'
import { createPatchBuilder, type Patch } from '../patch.ts'
import { readPixel } from '../pixel-tiles.ts'

export const moveTool = (
  cel: Cel,
  width: number,
  height: number,
  args: { from: Point; to: Point; by: Point },
): Patch => {
  const pb = createPatchBuilder(cel, width, height)
  const { from, to, by } = args
  if (by.x === 0 && by.y === 0) return pb.build()
  const x0 = Math.max(Math.min(from.x, to.x), 0)
  const x1 = Math.min(Math.max(from.x, to.x), width - 1)
  const y0 = Math.max(Math.min(from.y, to.y), 0)
  const y1 = Math.min(Math.max(from.y, to.y), height - 1)
  if (x0 > x1 || y0 > y1) return pb.build()
  const w = x1 - x0 + 1
  // Every source pixel is read before any write, so an overlapping drop place reads no moved pixel.
  const part = Uint32Array.from({ length: w * (y1 - y0 + 1) }, (_, n) =>
    readPixel(cel.pixels, x0 + (n % w), y0 + Math.floor(n / w)),
  )
  part.forEach((_, n) => {
    pb.set(x0 + (n % w), y0 + Math.floor(n / w), 0)
  })
  part.forEach((color, n) => {
    // Transparent part pixels keep what is under the drop place; set() skips points off the canvas.
    if ((color & 0xff) !== 0) pb.set(x0 + (n % w) + by.x, y0 + Math.floor(n / w) + by.y, color)
  })
  return pb.build()
}
