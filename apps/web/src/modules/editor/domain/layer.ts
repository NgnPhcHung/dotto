import { createPixelTiles, type PixelTiles } from './pixel-tiles.ts'

export const DEFAULT_FPS = 8

// One cel (the pixels of this layer) per frame; every layer holds the same number of cels.
export type Layer = {
  readonly id: string
  readonly name: string
  readonly visible: boolean
  readonly cels: readonly PixelTiles[]
}

export type EditorDocument = {
  readonly width: number
  readonly height: number
  readonly layers: readonly Layer[]
  readonly palette: readonly string[]
  readonly fps: number
  readonly modifiedAt: string
}

export type Cel = { readonly layerId: string; readonly frame: number; readonly pixels: PixelTiles }

export const frameCount = (doc: EditorDocument): number => doc.layers[0]?.cels.length ?? 0

export const celOf = (layer: Layer, frame: number): Cel => {
  const pixels = layer.cels[frame]
  if (!pixels) throw new Error(`layer ${layer.id} has no frame ${frame}`)
  return { layerId: layer.id, frame, pixels }
}

export const createLayer = (
  id: string,
  name: string,
  width: number,
  height: number,
  frames = 1,
): Layer => ({
  id,
  name,
  visible: true,
  cels: Array.from({ length: frames }, () => createPixelTiles(width, height)),
})
