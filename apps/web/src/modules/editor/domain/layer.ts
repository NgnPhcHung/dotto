import type { Rgba } from './color.ts'

export type Layer = {
  readonly id: string
  readonly name: string
  readonly visible: boolean
  readonly pixels: Uint8ClampedArray
}

export type EditorDocument = {
  readonly width: number
  readonly height: number
  readonly layers: readonly Layer[]
  readonly palette: readonly string[]
  readonly modifiedAt: string
}

export const createLayer = (id: string, name: string, width: number, height: number): Layer => ({
  id,
  name,
  visible: true,
  pixels: new Uint8ClampedArray(width * height * 4),
})

export const readPixel = (layer: Layer, width: number, x: number, y: number): Rgba => {
  const o = (y * width + x) * 4
  const p = layer.pixels
  return (
    (((p[o] ?? 0) << 24) | ((p[o + 1] ?? 0) << 16) | ((p[o + 2] ?? 0) << 8) | (p[o + 3] ?? 0)) >>> 0
  )
}
