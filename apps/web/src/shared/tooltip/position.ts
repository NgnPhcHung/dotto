export type TooltipPlacement =
  | 'top'
  | 'top-start'
  | 'top-end'
  | 'bottom'
  | 'bottom-start'
  | 'bottom-end'
  | 'left'
  | 'right'

export type Rect = { top: number; left: number; width: number; height: number }

export type Size = { width: number; height: number }

type Side = 'top' | 'bottom' | 'left' | 'right'

const VIEWPORT_MARGIN = 8
const ARROW_INSET = 10

const OPPOSITE: Record<TooltipPlacement, TooltipPlacement> = {
  top: 'bottom',
  'top-start': 'bottom-start',
  'top-end': 'bottom-end',
  bottom: 'top',
  'bottom-start': 'top-start',
  'bottom-end': 'top-end',
  left: 'right',
  right: 'left',
}

const sideOf = (placement: TooltipPlacement): Side => placement.split('-')[0] as Side

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(value, max))

const mainStart = (side: Side, trigger: Rect, tooltip: Size, gap: number): number => {
  switch (side) {
    case 'top':
      return trigger.top - gap - tooltip.height
    case 'bottom':
      return trigger.top + trigger.height + gap
    case 'left':
      return trigger.left - gap - tooltip.width
    case 'right':
      return trigger.left + trigger.width + gap
  }
}

const room = (side: Side, trigger: Rect, viewport: Size, gap: number): number => {
  switch (side) {
    case 'top':
      return trigger.top - gap - VIEWPORT_MARGIN
    case 'bottom':
      return viewport.height - VIEWPORT_MARGIN - (trigger.top + trigger.height + gap)
    case 'left':
      return trigger.left - gap - VIEWPORT_MARGIN
    case 'right':
      return viewport.width - VIEWPORT_MARGIN - (trigger.left + trigger.width + gap)
  }
}

/**
 * Places a fixed-position tooltip box next to its trigger.
 *
 * Returns the box's viewport `top`/`left`, the `placement` actually used, and `arrowOffset`:
 * the distance from the box's start edge (left for top/bottom, top for left/right) to the
 * trigger's center, kept at least 10px from either box edge.
 *
 * If the chosen side has no room (8px viewport margin) and the opposite side has more, the
 * tooltip flips to that side. The box is then shifted along the cross axis to stay inside the
 * viewport margin, pinned to the margin when it is larger than the viewport.
 */
export const computeTooltipPosition = ({
  trigger,
  tooltip,
  viewport,
  placement,
  gap = 8,
}: {
  trigger: Rect
  tooltip: Size
  viewport: Size
  placement: TooltipPlacement
  gap?: number
}): { top: number; left: number; placement: TooltipPlacement; arrowOffset: number } => {
  const preferredSide = sideOf(placement)
  const vertical = preferredSide === 'top' || preferredSide === 'bottom'
  const needed = vertical ? tooltip.height : tooltip.width
  const preferredRoom = room(preferredSide, trigger, viewport, gap)
  const opposite = OPPOSITE[placement]
  const used =
    preferredRoom < needed && room(sideOf(opposite), trigger, viewport, gap) > preferredRoom
      ? opposite
      : placement

  const triggerStart = vertical ? trigger.left : trigger.top
  const triggerSize = vertical ? trigger.width : trigger.height
  const boxSize = vertical ? tooltip.width : tooltip.height
  const viewportSize = vertical ? viewport.width : viewport.height

  const aligned = used.endsWith('-start')
    ? triggerStart
    : used.endsWith('-end')
      ? triggerStart + triggerSize - boxSize
      : triggerStart + (triggerSize - boxSize) / 2
  const cross = Math.round(
    clamp(aligned, VIEWPORT_MARGIN, viewportSize - VIEWPORT_MARGIN - boxSize),
  )
  const main = Math.round(mainStart(sideOf(used), trigger, tooltip, gap))
  const arrowOffset = Math.round(
    clamp(
      triggerStart + triggerSize / 2 - cross,
      ARROW_INSET,
      Math.max(ARROW_INSET, boxSize - ARROW_INSET),
    ),
  )

  return vertical
    ? { top: main, left: cross, placement: used, arrowOffset }
    : { top: cross, left: main, placement: used, arrowOffset }
}
