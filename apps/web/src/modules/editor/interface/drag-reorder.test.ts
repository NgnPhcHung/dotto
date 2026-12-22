import { describe, expect, it } from 'vitest'
import {
  autoScrollDelta,
  itemStep,
  type Span,
  shiftFor,
  slotIndex,
  slotStart,
  toDocIndex,
} from './drag-reorder.ts'

const spans: readonly Span[] = [
  { start: 0, end: 40 },
  { start: 48, end: 88 },
  { start: 96, end: 136 },
  { start: 144, end: 184 },
]

describe('slotIndex', () => {
  it('stays on the origin slot before the next center', () => {
    expect(slotIndex(10, spans, 0)).toBe(0)
  })

  it('moves past a center', () => {
    expect(slotIndex(70, spans, 0)).toBe(1)
  })

  it('clamps to the last slot', () => {
    expect(slotIndex(999, spans, 0)).toBe(3)
  })

  it('clamps to the first slot when dragging up', () => {
    expect(slotIndex(-50, spans, 3)).toBe(0)
  })

  it('does not count a center the pointer sits exactly on', () => {
    expect(slotIndex(68, spans, 0)).toBe(0)
  })
})

describe('itemStep', () => {
  it('is the dragged size plus the gap', () => {
    expect(itemStep(spans, 0)).toBe(48)
    expect(itemStep(spans, 3)).toBe(48)
  })

  it('uses the gap to the next span, or to the previous one for the last item', () => {
    const uneven: readonly Span[] = [
      { start: 0, end: 40 },
      { start: 50, end: 90 },
      { start: 100, end: 140 },
      { start: 160, end: 200 },
    ]
    expect(itemStep(uneven, 1)).toBe(50)
    expect(itemStep(uneven, 2)).toBe(60)
    expect(itemStep(uneven, 3)).toBe(60)
  })

  it('has no gap for a one-item list', () => {
    expect(itemStep([{ start: 0, end: 40 }], 0)).toBe(40)
  })
})

describe('shiftFor', () => {
  it('shifts siblings back when dragging down', () => {
    expect(shiftFor(1, 0, 2, 48)).toBe(-48)
    expect(shiftFor(2, 0, 2, 48)).toBe(-48)
    expect(shiftFor(3, 0, 2, 48)).toBe(0)
  })

  it('shifts siblings forward when dragging up', () => {
    expect(shiftFor(1, 3, 1, 48)).toBe(48)
    expect(shiftFor(2, 3, 1, 48)).toBe(48)
    expect(shiftFor(0, 3, 1, 48)).toBe(0)
  })

  it('does not shift the dragged item', () => {
    expect(shiftFor(0, 0, 2, 48)).toBe(0)
  })
})

describe('slotStart', () => {
  it('lands at the end of the target when dragging down', () => {
    expect(slotStart(spans, 0, 2)).toBe(96)
  })

  it('subtracts the dragged size from the target end when sizes differ', () => {
    const sized: readonly Span[] = [
      { start: 0, end: 10 },
      { start: 20, end: 100 },
      { start: 110, end: 120 },
    ]
    expect(slotStart(sized, 0, 1)).toBe(90)
  })

  it('lands at the start of the target when dragging up', () => {
    expect(slotStart(spans, 3, 0)).toBe(0)
  })
})

describe('autoScrollDelta', () => {
  it('is zero away from the edges', () => {
    expect(autoScrollDelta(150, 0, 300)).toBe(0)
  })

  it('scrolls up faster closer to the start edge', () => {
    expect(autoScrollDelta(0, 0, 300)).toBe(-16)
    expect(autoScrollDelta(32, 0, 300)).toBe(-8)
  })

  it('scrolls down at the end edge and beyond', () => {
    expect(autoScrollDelta(300, 0, 300)).toBe(16)
    expect(autoScrollDelta(500, 0, 300)).toBe(16)
  })

  it('checks the start zone first when the zones overlap', () => {
    expect(autoScrollDelta(32, 0, 100)).toBe(-8)
    expect(autoScrollDelta(90, 0, 100)).toBeGreaterThan(0)
  })

  it('lets the start zone win inside the overlap of both zones', () => {
    expect(autoScrollDelta(50, 0, 100)).toBe(-3.5)
  })

  it('ramps linearly into the end zone and is exactly zero at the zone borders', () => {
    expect(autoScrollDelta(268, 0, 300)).toBe(8)
    expect(autoScrollDelta(64, 0, 300)).toBe(0)
    expect(autoScrollDelta(236, 0, 300)).toBe(0)
  })

  it('is capped before the start edge', () => {
    expect(autoScrollDelta(-100, 0, 300)).toBe(-16)
  })
})

describe('toDocIndex', () => {
  it('reverses the screen order', () => {
    expect(toDocIndex(0, 4)).toBe(3)
    expect(toDocIndex(3, 4)).toBe(0)
  })
})
