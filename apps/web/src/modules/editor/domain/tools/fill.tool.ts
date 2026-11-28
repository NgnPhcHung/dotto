import type { Rgba } from '../color.ts'
import { inBounds, type Point } from '../geometry.ts'
import { type Layer, readPixel } from '../layer.ts'
import { createPatchBuilder, type Patch } from '../patch.ts'

export const fillTool = (
  layer: Layer,
  width: number,
  height: number,
  args: { color: Rgba; at: Point },
): Patch => {
  const pb = createPatchBuilder(layer, width, height)
  const { at, color } = args
  if (!inBounds(width, height, at)) return pb.build()
  const target = readPixel(layer, width, at.x, at.y)
  if (target === color >>> 0) return pb.build()
  const seen = new Uint8Array(width * height)
  const start = at.y * width + at.x
  const stack: number[] = [start]
  seen[start] = 1
  while (stack.length > 0) {
    const i = stack.pop() ?? 0
    const x = i % width
    const y = (i - x) / width
    pb.set(x, y, color)
    const next: [number, number][] = [
      [x - 1, y],
      [x + 1, y],
      [x, y - 1],
      [x, y + 1],
    ]
    for (const [nx, ny] of next) {
      if (!inBounds(width, height, { x: nx, y: ny })) continue
      const j = ny * width + nx
      if (seen[j] === 1 || readPixel(layer, width, nx, ny) !== target) continue
      seen[j] = 1
      stack.push(j)
    }
  }
  return pb.build()
}
