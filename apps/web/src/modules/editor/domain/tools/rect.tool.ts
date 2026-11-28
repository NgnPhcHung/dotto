import type { Rgba } from '../color.ts'
import type { Point } from '../geometry.ts'
import type { Layer } from '../layer.ts'
import { createPatchBuilder, type Patch } from '../patch.ts'

export const rectTool = (
  layer: Layer,
  width: number,
  height: number,
  args: { color: Rgba; from: Point; to: Point; filled: boolean },
): Patch => {
  const pb = createPatchBuilder(layer, width, height)
  const { from, to, color, filled } = args
  const x0 = Math.min(from.x, to.x)
  const x1 = Math.max(from.x, to.x)
  const y0 = Math.min(from.y, to.y)
  const y1 = Math.max(from.y, to.y)
  for (let y = Math.max(y0, 0); y <= Math.min(y1, height - 1); y++) {
    for (let x = Math.max(x0, 0); x <= Math.min(x1, width - 1); x++) {
      if (filled || x === x0 || x === x1 || y === y0 || y === y1) pb.set(x, y, color)
    }
  }
  return pb.build()
}
