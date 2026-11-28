import { describe, expect, it } from 'vitest'
import { parseHex, toHex, unpack } from './color.ts'

describe('color', () => {
  it('parses #rrggbb with opaque alpha', () => {
    expect(parseHex('#FEABC5')).toBe(0xfeabc5ff)
  })

  it('parses #rrggbbaa', () => {
    expect(parseHex('#feabc580')).toBe(0xfeabc580)
  })

  it('formats lowercase #rrggbbaa', () => {
    expect(toHex(0xfeabc580)).toBe('#feabc580')
  })

  it('unpacks channels', () => {
    expect(unpack(0xfeabc580)).toEqual([0xfe, 0xab, 0xc5, 0x80])
  })

  it.each(['#fff', '#12zz56', 'feabc5', '#feabc5zz'])('rejects invalid hex %s', (bad) => {
    expect(() => parseHex(bad)).toThrow(`invalid hex color: ${bad}`)
  })
})
