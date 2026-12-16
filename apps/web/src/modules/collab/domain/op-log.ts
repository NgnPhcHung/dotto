// Same shape as the editor's PixelChange, so results can go straight to applyRemotePixels.
export type LogChange = {
  readonly layerId: string
  readonly frame: number
  readonly indices: Uint32Array
  readonly colors: Uint32Array
}

// Pixel index -> color. A Map keeps first-insertion order, and set() on a known key keeps its place.
type CelWrites = { layerId: string; frame: number; colors: Map<number, number> }

const NO_PIXELS: ReadonlySet<number> = new Set()

export const celKey = (layerId: string, frame: number): string => `${layerId}:${frame}`

const writeInsertedPixels = (
  op: LogChange,
  colors: Map<number, number>,
  pending: ReadonlySet<number>,
): void => {
  const { indices } = op
  for (let n = 0; n < indices.length; n++) {
    const index = indices[n] ?? 0
    if (!pending.has(index)) colors.set(index, op.colors[n] ?? 0)
  }
}

const overwriteKnownPixels = (op: LogChange, colors: Map<number, number>): void => {
  const { indices } = op
  for (let n = 0; n < indices.length; n++) {
    const index = indices[n] ?? 0
    if (colors.has(index)) colors.set(index, op.colors[n] ?? 0)
  }
}

const toLogChange = ({ layerId, frame, colors }: CelWrites): LogChange => ({
  layerId,
  frame,
  indices: Uint32Array.from(colors.keys()),
  colors: Uint32Array.from(colors.values()),
})

/**
 * Convergence rule: for every pixel touched by an inserted (remote) op and not drawn locally
 * since the last flush, return the color of its last writer in `tail`. Every tab runs this on
 * the same log order, so every tab ends with the same pixels.
 */
export const resolveTail = (
  tail: readonly LogChange[],
  inserted: ReadonlySet<number>,
  pending: ReadonlyMap<string, ReadonlySet<number>>,
): LogChange[] => {
  const cels = new Map<string, CelWrites>()
  tail.forEach((op, position) => {
    const key = celKey(op.layerId, op.frame)
    const isInserted = inserted.has(position)
    const known = cels.get(key)
    if (!known && !isInserted) return

    const cel = known ?? { layerId: op.layerId, frame: op.frame, colors: new Map() }
    cels.set(key, cel)
    if (isInserted) writeInsertedPixels(op, cel.colors, pending.get(key) ?? NO_PIXELS)
    else overwriteKnownPixels(op, cel.colors)
  })

  return [...cels.values()].filter((cel) => cel.colors.size > 0).map(toLogChange)
}
