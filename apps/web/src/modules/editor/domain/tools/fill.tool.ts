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
  const size = width * height
  const seen = new Uint8Array(size)
  // Each pixel is pushed at most once, so `size` slots are enough.
  const stack = new Uint32Array(size)
  let top = 0
  const visit = (j: number): void => {
    if (seen[j] === 1) return
    seen[j] = 1
    if (readPixel(layer, width, j % width, (j - (j % width)) / width) === target) stack[top++] = j
  }
  visit(at.y * width + at.x)
  while (top > 0) {
    const i = stack[--top] ?? 0
    const x = i % width
    const y = (i - x) / width
    pb.set(x, y, color)
    if (x > 0) visit(i - 1)
    if (x < width - 1) visit(i + 1)
    if (y > 0) visit(i - width)
    if (y < height - 1) visit(i + width)
  }
  return pb.build()
}
