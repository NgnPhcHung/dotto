import { describe, expect, it } from 'vitest'
import { createLayer } from './layer.ts'
import { tileBytes } from './pixel-tiles.ts'

describe('layer', () => {
  it('createLayer: a new 2000x2000 layer holds 0 tile bytes', () => {
    const layer = createLayer('a', 'A', 2000, 2000)
    expect(tileBytes(layer.pixels)).toBe(0)
  })
})
