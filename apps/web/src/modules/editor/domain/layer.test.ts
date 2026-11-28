import { describe, expect, it } from 'vitest'
import { createLayer, readPixel } from './layer.ts'

describe('layer', () => {
  it('readPixel returns a positive value for high-bit channels', () => {
    const layer = createLayer('a', 'A', 1, 1)
    layer.pixels.set([0xff, 0x80, 0x01, 0x80])
    expect(readPixel(layer, 1, 0, 0)).toBe(0xff800180)
  })
})
