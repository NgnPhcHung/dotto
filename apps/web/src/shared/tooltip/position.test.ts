import { expect, it } from 'vitest'
import { computeTooltipPosition, type Rect, type TooltipPlacement } from './position.ts'

const viewport = { width: 1000, height: 800 }
const tooltip = { width: 100, height: 30 }
const trigger: Rect = { top: 400, left: 500, width: 40, height: 20 }

it.each<[TooltipPlacement, { top: number; left: number; arrowOffset: number }]>([
  ['top', { top: 362, left: 470, arrowOffset: 50 }],
  ['top-start', { top: 362, left: 500, arrowOffset: 20 }],
  ['top-end', { top: 362, left: 440, arrowOffset: 80 }],
  ['bottom', { top: 428, left: 470, arrowOffset: 50 }],
  ['bottom-start', { top: 428, left: 500, arrowOffset: 20 }],
  ['bottom-end', { top: 428, left: 440, arrowOffset: 80 }],
  ['left', { top: 395, left: 392, arrowOffset: 15 }],
  ['right', { top: 395, left: 548, arrowOffset: 15 }],
])('places %s in open space', (placement, expected) => {
  expect(computeTooltipPosition({ trigger, tooltip, viewport, placement })).toEqual({
    ...expected,
    placement,
  })
})

it.each<[TooltipPlacement, Rect, { top: number; left: number; placement: TooltipPlacement }]>([
  [
    'top',
    { top: 20, left: 500, width: 40, height: 20 },
    { top: 48, left: 470, placement: 'bottom' },
  ],
  [
    'top-start',
    { top: 20, left: 500, width: 40, height: 20 },
    { top: 48, left: 500, placement: 'bottom-start' },
  ],
  [
    'bottom',
    { top: 760, left: 500, width: 40, height: 20 },
    { top: 722, left: 470, placement: 'top' },
  ],
  [
    'bottom-end',
    { top: 760, left: 500, width: 40, height: 20 },
    { top: 722, left: 440, placement: 'top-end' },
  ],
  [
    'left',
    { top: 400, left: 20, width: 40, height: 20 },
    { top: 395, left: 68, placement: 'right' },
  ],
  [
    'right',
    { top: 400, left: 940, width: 40, height: 20 },
    { top: 395, left: 832, placement: 'left' },
  ],
])('flips %s to the opposite side when it has no room', (placement, flipTrigger, expected) => {
  expect(
    computeTooltipPosition({ trigger: flipTrigger, tooltip, viewport, placement }),
  ).toMatchObject(expected)
})

it('keeps the chosen side when the opposite side has no more room', () => {
  const result = computeTooltipPosition({
    trigger: { top: 20, left: 500, width: 40, height: 20 },
    tooltip,
    viewport: { width: 1000, height: 60 },
    placement: 'top',
  })
  expect(result).toMatchObject({ top: -18, placement: 'top' })
})

it('clamps at the left edge and keeps the arrow at the trigger center', () => {
  const result = computeTooltipPosition({
    trigger: { top: 400, left: 10, width: 20, height: 20 },
    tooltip,
    viewport,
    placement: 'top',
  })
  expect(result).toEqual({ top: 362, left: 8, placement: 'top', arrowOffset: 12 })
})

it('clamps at the right edge and keeps the arrow at the trigger center', () => {
  const result = computeTooltipPosition({
    trigger: { top: 400, left: 970, width: 20, height: 20 },
    tooltip,
    viewport,
    placement: 'bottom',
  })
  expect(result).toEqual({ top: 428, left: 892, placement: 'bottom', arrowOffset: 88 })
})

it('stops the arrow at the inset when the trigger center is past it', () => {
  const atLeft = computeTooltipPosition({
    trigger: { top: 400, left: 0, width: 10, height: 20 },
    tooltip,
    viewport,
    placement: 'top',
  })
  const atRight = computeTooltipPosition({
    trigger: { top: 400, left: 995, width: 5, height: 20 },
    tooltip,
    viewport,
    placement: 'top',
  })
  expect(atLeft).toMatchObject({ left: 8, arrowOffset: 10 })
  expect(atRight).toMatchObject({ left: 892, arrowOffset: 90 })
})

it('pins a box bigger than the viewport to the margin', () => {
  const result = computeTooltipPosition({
    trigger: { top: 400, left: 100, width: 40, height: 20 },
    tooltip: { width: 400, height: 30 },
    viewport: { width: 300, height: 800 },
    placement: 'bottom',
  })
  expect(result).toEqual({ top: 428, left: 8, placement: 'bottom', arrowOffset: 112 })
})

it('rounds outputs to whole pixels', () => {
  const result = computeTooltipPosition({
    trigger: { top: 400.3, left: 100.4, width: 33, height: 20 },
    tooltip: { width: 101, height: 30 },
    viewport,
    placement: 'top',
  })
  expect(result).toEqual({ top: 362, left: 66, placement: 'top', arrowOffset: 51 })
})
