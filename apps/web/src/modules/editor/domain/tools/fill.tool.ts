import type { Rgba } from '../color.ts'
import { inBounds, type Point } from '../geometry.ts'
import type { Layer } from '../layer.ts'
import { createPatchBuilder, type Patch } from '../patch.ts'
import { readPixel } from '../pixel-tiles.ts'

export const fillTool = (
  layer: Layer,
  width: number,
  height: number,
  args: { color: Rgba; at: Point },
): Patch => {
  const pb = createPatchBuilder(layer, width, height)
  const { at, color } = args
  if (!inBounds(width, height, at)) return pb.build()
  const target = readPixel(layer.pixels, at.x, at.y)
  if (target === color >>> 0) return pb.build()
  // 1 bit per pixel; the stack grows with the filled area, not with the document.
  const seen = new Uint8Array(Math.ceil((width * height) / 8))
  const stack: number[] = []
  const visit = (j: number): void => {
    const byte = j >>> 3
    const bit = 1 << (j & 7)
    const marks = seen[byte] ?? 0
    if ((marks & bit) !== 0) return
    seen[byte] = marks | bit
    const x = j % width
    if (readPixel(layer.pixels, x, (j - x) / width) === target) stack.push(j)
  }
  visit(at.y * width + at.x)
  for (let i = stack.pop(); i !== undefined; i = stack.pop()) {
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
