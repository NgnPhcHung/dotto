export type Rgba = number

export const TRANSPARENT: Rgba = 0

export const parseHex = (hex: string): Rgba => {
  if (!/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(hex)) throw new Error(`invalid hex color: ${hex}`)
  const digits = hex.slice(1)
  const value = Number.parseInt(digits.length === 6 ? `${digits}ff` : digits, 16)
  return value >>> 0
}

export const toHex = (c: Rgba): string => `#${(c >>> 0).toString(16).padStart(8, '0')}`

export const unpack = (c: Rgba): [number, number, number, number] => [
  (c >>> 24) & 0xff,
  (c >>> 16) & 0xff,
  (c >>> 8) & 0xff,
  c & 0xff,
]
