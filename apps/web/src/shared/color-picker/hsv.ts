export type Rgb = { r: number; g: number; b: number }

export type Hsv = { h: number; s: number; v: number }

const HEX_PATTERN = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})(?:[0-9a-f]{2})?$/i

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(value, max))

/** Converts RGB (0-255) to HSV: `h` in [0, 360), `s` and `v` in [0, 1]. Inputs are clamped. */
export const rgbToHsv = (rgb: Rgb): Hsv => {
  const r = clamp(rgb.r, 0, 255) / 255
  const g = clamp(rgb.g, 0, 255) / 255
  const b = clamp(rgb.b, 0, 255) / 255
  const max = Math.max(r, g, b)
  const delta = max - Math.min(r, g, b)

  let h = 0
  if (delta !== 0) {
    if (max === r) h = ((g - b) / delta) % 6
    else if (max === g) h = (b - r) / delta + 2
    else h = (r - g) / delta + 4
    h *= 60
    if (h < 0) h += 360
  }

  return { h, s: max === 0 ? 0 : delta / max, v: max }
}

/** Converts HSV to integer RGB. `h` wraps around 360; `s` and `v` are clamped to [0, 1]. */
export const hsvToRgb = (hsv: Hsv): Rgb => {
  const h = ((hsv.h % 360) + 360) % 360
  const s = clamp(hsv.s, 0, 1)
  const v = clamp(hsv.v, 0, 1)
  const channel = (n: number): number => {
    const k = (n + h / 60) % 6
    return Math.round((v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255)
  }

  return { r: channel(5), g: channel(3), b: channel(1) }
}

/** Parses `#rrggbb` or `#rrggbbaa` (alpha ignored), case-insensitive. */
export const parseRgbHex = (hex: string): Rgb | undefined => {
  const match = HEX_PATTERN.exec(hex)
  if (!match) return undefined
  const [r = '', g = '', b = ''] = match.slice(1)
  return {
    r: Number.parseInt(r, 16),
    g: Number.parseInt(g, 16),
    b: Number.parseInt(b, 16),
  }
}

/** Formats RGB as lowercase `#rrggbb`. Channels are rounded and clamped. */
export const toRgbHex = (rgb: Rgb): string =>
  `#${[rgb.r, rgb.g, rgb.b]
    .map((c) =>
      Math.round(clamp(c, 0, 255))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`
