import { describe, expect, it } from 'vitest'
import { hsvToRgb, parseRgbHex, type Rgb, rgbToHsv, toRgbHex } from './hsv.ts'

describe('rgbToHsv', () => {
  it.each<[string, Rgb, { h: number; s: number; v: number }]>([
    ['red', { r: 255, g: 0, b: 0 }, { h: 0, s: 1, v: 1 }],
    ['green', { r: 0, g: 255, b: 0 }, { h: 120, s: 1, v: 1 }],
    ['blue', { r: 0, g: 0, b: 255 }, { h: 240, s: 1, v: 1 }],
    ['black', { r: 0, g: 0, b: 0 }, { h: 0, s: 0, v: 0 }],
    ['white', { r: 255, g: 255, b: 255 }, { h: 0, s: 0, v: 1 }],
    ['magenta (negative hue wraps)', { r: 255, g: 0, b: 255 }, { h: 300, s: 1, v: 1 }],
  ])('converts %s', (_name, rgb, expected) => {
    expect(rgbToHsv(rgb)).toEqual(expected)
  })

  it('gives s = 0 for a gray', () => {
    const hsv = rgbToHsv({ r: 128, g: 128, b: 128 })
    expect(hsv.s).toBe(0)
    expect(hsv.h).toBe(0)
    expect(hsv.v).toBeCloseTo(128 / 255)
  })

  it('clamps out-of-range input', () => {
    expect(rgbToHsv({ r: 300, g: -20, b: -1 })).toEqual({ h: 0, s: 1, v: 1 })
  })
})

describe('hsvToRgb', () => {
  it.each<[string, { h: number; s: number; v: number }, Rgb]>([
    ['red', { h: 0, s: 1, v: 1 }, { r: 255, g: 0, b: 0 }],
    ['green', { h: 120, s: 1, v: 1 }, { r: 0, g: 255, b: 0 }],
    ['blue', { h: 240, s: 1, v: 1 }, { r: 0, g: 0, b: 255 }],
    ['black', { h: 200, s: 1, v: 0 }, { r: 0, g: 0, b: 0 }],
    ['white', { h: 200, s: 0, v: 1 }, { r: 255, g: 255, b: 255 }],
    ['gray', { h: 90, s: 0, v: 0.5 }, { r: 128, g: 128, b: 128 }],
  ])('converts %s', (_name, hsv, expected) => {
    expect(hsvToRgb(hsv)).toEqual(expected)
  })

  it('wraps the hue', () => {
    expect(hsvToRgb({ h: 360, s: 1, v: 1 })).toEqual({ r: 255, g: 0, b: 0 })
    expect(hsvToRgb({ h: 480, s: 1, v: 1 })).toEqual({ r: 0, g: 255, b: 0 })
    expect(hsvToRgb({ h: -120, s: 1, v: 1 })).toEqual({ r: 0, g: 0, b: 255 })
  })

  it('clamps s and v', () => {
    expect(hsvToRgb({ h: 0, s: 2, v: 2 })).toEqual({ r: 255, g: 0, b: 0 })
    expect(hsvToRgb({ h: 0, s: -1, v: -1 })).toEqual({ r: 0, g: 0, b: 0 })
  })
})

describe('round trip', () => {
  const colors: Rgb[] = [
    { r: 0, g: 0, b: 0 },
    { r: 255, g: 255, b: 255 },
    { r: 255, g: 0, b: 0 },
    { r: 18, g: 52, b: 86 },
    { r: 200, g: 100, b: 50 },
    { r: 1, g: 2, b: 3 },
    { r: 254, g: 253, b: 252 },
    { r: 128, g: 128, b: 128 },
    { r: 17, g: 238, b: 119 },
  ]

  it.each(colors)('keeps %o', (rgb) => {
    expect(hsvToRgb(rgbToHsv(rgb))).toEqual(rgb)
  })

  it('keeps every gray', () => {
    for (let c = 0; c < 256; c++) {
      expect(hsvToRgb(rgbToHsv({ r: c, g: c, b: c }))).toEqual({ r: c, g: c, b: c })
    }
  })
})

describe('parseRgbHex', () => {
  it('parses #rrggbb in any case', () => {
    expect(parseRgbHex('#ff8000')).toEqual({ r: 255, g: 128, b: 0 })
    expect(parseRgbHex('#FF8000')).toEqual({ r: 255, g: 128, b: 0 })
  })

  it('ignores alpha in #rrggbbaa', () => {
    expect(parseRgbHex('#11223344')).toEqual({ r: 17, g: 34, b: 51 })
  })

  it.each([
    '',
    'ff8000',
    '#fff',
    '#ff80',
    '#ff80000',
    '#gg0000',
    '#ff8000zz',
    ' #ff8000',
    '#ff8000 ',
  ])('rejects %j', (hex) => {
    expect(parseRgbHex(hex)).toBeUndefined()
  })
})

describe('toRgbHex', () => {
  it('returns lowercase #rrggbb', () => {
    expect(toRgbHex({ r: 255, g: 128, b: 10 })).toBe('#ff800a')
    expect(toRgbHex({ r: 0, g: 0, b: 0 })).toBe('#000000')
  })

  it('round trips with parseRgbHex', () => {
    expect(toRgbHex(parseRgbHex('#ABCDEF') as Rgb)).toBe('#abcdef')
  })
})
