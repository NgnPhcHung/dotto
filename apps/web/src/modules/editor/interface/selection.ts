import type { Op } from '@dotto/contract'
import { compositeLayers } from '../domain/composite.ts'
import type { Point, Rect } from '../domain/geometry.ts'
import type { EditorDocument } from '../domain/layer.ts'
import type { PixelTiles } from '../domain/pixel-tiles.ts'

export type FloatingSelection = {
  readonly kind: 'floating'
  readonly rect: Rect
  readonly by: Point
  readonly frame: number
  /** Visible layers at lift time, bottom to top. */
  readonly layerIds: readonly string[]
  /** RGBA of `rect` at lift time; the renderer caches it by identity, so never mutate it. */
  readonly part: Uint8ClampedArray
}

export type Selection =
  | { readonly kind: 'none' }
  | { readonly kind: 'selected'; readonly rect: Rect }
  | FloatingSelection

export const ZERO: Point = { x: 0, y: 0 }

/** The square between two pixels, both included, in any order. */
export const rectFromCorners = (a: Point, b: Point): Rect => ({
  x: Math.min(a.x, b.x),
  y: Math.min(a.y, b.y),
  w: Math.abs(a.x - b.x) + 1,
  h: Math.abs(a.y - b.y) + 1,
})

/** True when `p` is on the square where it is shown now: its rect plus the floating offset. */
export const isInside = (selection: Selection, p: Point): boolean => {
  if (selection.kind === 'none') return false
  const { rect } = selection
  const by = selection.kind === 'floating' ? selection.by : ZERO
  const x = p.x - by.x
  const y = p.y - by.y
  return x >= rect.x && y >= rect.y && x < rect.x + rect.w && y < rect.y + rect.h
}

export const liftSelection = (
  rect: Rect,
  doc: EditorDocument,
  frame: number,
): FloatingSelection => ({
  kind: 'floating',
  rect,
  by: ZERO,
  frame,
  layerIds: doc.layers.filter((layer) => layer.visible).map((layer) => layer.id),
  // Onion off: the part must hold only this frame's pixels, never the faded ghosts.
  part: compositeLayers(doc, { frame, onion: false }, rect),
})

/** One move op per lifted layer that is still in `doc`; empty when nothing would move. */
export const moveOps = (selection: Selection, doc: EditorDocument): Op[] => {
  if (selection.kind !== 'floating') return []
  const { rect, by } = selection
  if (by.x === 0 && by.y === 0) return []
  const from = { x: rect.x, y: rect.y }
  const to = { x: rect.x + rect.w - 1, y: rect.y + rect.h - 1 }
  // A layer deleted since the lift would fail the whole batch.
  return selection.layerIds
    .filter((id) => doc.layers.some((layer) => layer.id === id))
    .map((layer) => ({ op: 'move', layer, from, to, by }))
}

/**
 * True when a lifted layer shows another cel on the lift frame than in `before`: a frame was
 * deleted or moved under the part. Painting changes a cel in place, so it keeps the same object.
 */
export const isLiftedCelReplaced = (
  selection: FloatingSelection,
  before: EditorDocument,
  after: EditorDocument,
): boolean => {
  const celOn = (doc: EditorDocument, id: string): PixelTiles | undefined =>
    doc.layers.find((layer) => layer.id === id)?.cels[selection.frame]
  return selection.layerIds.some((id) => {
    const old = celOn(before, id)
    const now = celOn(after, id)
    return old !== undefined && now !== undefined && old !== now
  })
}

const overlaps = (a: Rect, b: Rect): boolean =>
  b.w > 0 && b.h > 0 && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

/** True when `dirty` reaches the square the part was lifted from or the square it would land on. */
export const isPartTouched = (selection: FloatingSelection, dirty: Rect | 'all'): boolean => {
  if (dirty === 'all') return true
  const { rect, by } = selection
  return overlaps(rect, dirty) || overlaps({ ...rect, x: rect.x + by.x, y: rect.y + by.y }, dirty)
}
