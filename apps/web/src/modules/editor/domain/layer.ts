import { createPixelTiles, type PixelTiles } from './pixel-tiles.ts'

export type Layer = {
  readonly id: string
  readonly name: string
  readonly visible: boolean
  readonly pixels: PixelTiles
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
  pixels: createPixelTiles(width, height),
})
