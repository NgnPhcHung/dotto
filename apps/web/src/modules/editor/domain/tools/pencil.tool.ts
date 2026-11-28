import type { Rgba } from '../color.ts'
import type { Point } from '../geometry.ts'
import type { Layer } from '../layer.ts'
import { createPatchBuilder, type Patch } from '../patch.ts'

export const pencilTool = (
  layer: Layer,
  width: number,
  height: number,
  args: { color: Rgba; points: readonly Point[] },
): Patch => {
  const pb = createPatchBuilder(layer, width, height)
  for (const p of args.points) pb.set(p.x, p.y, args.color)
  return pb.build()
}
