/** An item's extent on the drag axis in list content coordinates, scroll offset included. */
export type Span = { readonly start: number; readonly end: number }

/** Movement in px before a mouse or pen press becomes a drag. */
export const DRAG_THRESHOLD_PX = 4
/** Hold time in ms before a touch press lifts the item. */
export const LONG_PRESS_MS = 300
/** Duration in ms of the glide into the drop slot. */
export const SETTLE_MS = 120
/** Distance in px from a scroll edge where auto-scroll starts. */
export const EDGE_ZONE_PX = 64
/** Largest auto-scroll step in px per animation frame. */
export const MAX_SCROLL_PX = 16

function spanAt(spans: readonly Span[], index: number): Span {
  const span = spans[index]
  if (!span) throw new RangeError(`No span at index ${index}`)
  return span
}

const center = (span: Span) => (span.start + span.end) / 2

/** Final index after removal: the count of other items whose center is before the pointer. */
export function slotIndex(pointer: number, spans: readonly Span[], from: number): number {
  return spans.filter((span, i) => i !== from && center(span) < pointer).length
}

/**
 * Distance a sibling shifts: the dragged size plus the gap to the next span, or to the previous one when `from` is last.
 * Throws RangeError when `from` is not a valid index.
 */
export function itemStep(spans: readonly Span[], from: number): number {
  const dragged = spanAt(spans, from)
  const size = dragged.end - dragged.start
  const next = spans[from + 1]
  const previous = spans[from - 1]
  if (next) return size + (next.start - dragged.end)
  if (previous) return size + (dragged.start - previous.end)
  return size
}

/** Offset of the sibling at `index` while the dragged item sits over slot `to`. */
export function shiftFor(index: number, from: number, to: number, step: number): number {
  if (index > from && index <= to) return -step
  if (index >= to && index < from) return step
  return 0
}

/** Where the dragged item's start lands when dropped on slot `to`. Throws RangeError on a bad index. */
export function slotStart(spans: readonly Span[], from: number, to: number): number {
  const dragged = spanAt(spans, from)
  const target = spanAt(spans, to)
  const size = dragged.end - dragged.start
  return to > from ? target.end - size : target.start
}

/** Scroll step in px for a pointer near an edge: 0 outside the zones, linear up to the cap. The start zone wins when the zones overlap. */
export function autoScrollDelta(pointer: number, edgeStart: number, edgeEnd: number): number {
  const intoStart = (edgeStart + EDGE_ZONE_PX - pointer) / EDGE_ZONE_PX
  if (intoStart > 0) return -MAX_SCROLL_PX * Math.min(1, intoStart)
  const intoEnd = (pointer - (edgeEnd - EDGE_ZONE_PX)) / EDGE_ZONE_PX
  if (intoEnd > 0) return MAX_SCROLL_PX * Math.min(1, intoEnd)
  return 0
}

/** Document index of a row shown at `screenIndex`, since the layer list shows the top layer first. */
export function toDocIndex(screenIndex: number, count: number): number {
  return count - 1 - screenIndex
}
