import type { Rgba } from '../color.ts'
import type { Point } from '../geometry.ts'
import type { Layer } from '../layer.ts'
import { createPatchBuilder, type Patch } from '../patch.ts'

export const linePoints = (from: Point, to: Point): Point[] => {
  if (![from.x, from.y, to.x, to.y].every(Number.isInteger)) {
    throw new Error('line points must be integers')
  }
  const [a, b] = from.y < to.y || (from.y === to.y && from.x <= to.x) ? [from, to] : [to, from]
  const dx = Math.abs(b.x - a.x)
  const dy = Math.abs(b.y - a.y)
  const sx = a.x < b.x ? 1 : -1
  const out: Point[] = []
  let x = a.x
  let y = a.y
  let err = dx - dy
  for (;;) {
    out.push({ x, y })
    if (x === b.x && y === b.y) return out
    const e2 = 2 * err
    if (e2 > -dy) {
      err -= dy
      x += sx
    }
    if (e2 < dx) {
      err += dx
      y += 1
    }
  }
}

export const lineTool = (
  layer: Layer,
  width: number,
  height: number,
  args: { color: Rgba; from: Point; to: Point },
): Patch => {
  const pb = createPatchBuilder(layer, width, height)
  for (const p of linePoints(args.from, args.to)) pb.set(p.x, p.y, args.color)
  return pb.build()
}
