import { describe, expect, it } from 'vitest'
import { unionRect } from './geometry.ts'

describe('geometry', () => {
  it('unions two rects', () => {
    expect(unionRect({ x: 0, y: 0, w: 2, h: 2 }, { x: 3, y: 1, w: 1, h: 4 })).toEqual({
      x: 0,
      y: 0,
      w: 4,
      h: 5,
    })
  })

  it('keeps a when a sets the far edges', () => {
    expect(unionRect({ x: 0, y: 0, w: 5, h: 5 }, { x: 1, y: 1, w: 1, h: 1 })).toEqual({
      x: 0,
      y: 0,
      w: 5,
      h: 5,
    })
  })
})
