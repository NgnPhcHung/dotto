import './zod-config.ts'
import { z } from 'zod'
import { LIMITS } from './limits.ts'

export const HexSchema = z.string().regex(/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/)
export const LayerIdSchema = z.string().regex(/^[a-z0-9]{1,12}$/)

// One deflated, base64 maxSide x maxSide RGBA buffer, with room for incompressible pixels.
const PixelDataSchema = z.base64().max(21_400_000)

const LayerV1Schema = z.strictObject({
  id: LayerIdSchema,
  name: z.string().min(1).max(LIMITS.maxLayerName),
  visible: z.boolean(),
  data: PixelDataSchema,
})

export const DocumentV1Schema = z
  .strictObject({
    format: z.literal('pixel-drawer'),
    version: z.literal(1),
    modifiedAt: z.iso.datetime(),
    width: z.int().min(1).max(LIMITS.maxSide),
    height: z.int().min(1).max(LIMITS.maxSide),
    palette: z.array(HexSchema).max(LIMITS.maxPalette),
    layers: z.array(LayerV1Schema).min(1).max(LIMITS.maxLayers),
  })
  .refine((d) => new Set(d.layers.map((l) => l.id)).size === d.layers.length, {
    message: 'layer ids must be unique',
    path: ['layers'],
  })

const LayerV2Schema = z.strictObject({
  id: LayerIdSchema,
  name: z.string().min(1).max(LIMITS.maxLayerName),
  visible: z.boolean(),
  cels: z.array(PixelDataSchema).min(1).max(LIMITS.maxFrames),
})

type SheetShape = {
  readonly width: number
  readonly height: number
  readonly layers: readonly { readonly cels: readonly unknown[] }[]
}

const framePixels = (d: SheetShape): number => (d.layers[0]?.cels.length ?? 0) * d.width * d.height

export const DocumentV2Schema = z
  .strictObject({
    format: z.literal('pixel-drawer'),
    version: z.literal(2),
    modifiedAt: z.iso.datetime(),
    width: z.int().min(1).max(LIMITS.maxSide),
    height: z.int().min(1).max(LIMITS.maxSide),
    palette: z.array(HexSchema).max(LIMITS.maxPalette),
    fps: z.int().min(1).max(LIMITS.maxFps),
    layers: z.array(LayerV2Schema).min(1).max(LIMITS.maxLayers),
  })
  .refine((d) => new Set(d.layers.map((l) => l.id)).size === d.layers.length, {
    message: 'layer ids must be unique',
    path: ['layers'],
  })
  .refine((d) => d.layers.every((l) => l.cels.length === d.layers[0]?.cels.length), {
    message: 'every layer must have the same number of cels',
    path: ['layers'],
  })
  .refine((d) => framePixels(d) <= LIMITS.maxFramePixels, {
    message: `frames x width x height must be at most ${LIMITS.maxFramePixels}`,
    path: ['layers'],
  })
  .refine((d) => d.layers.length * framePixels(d) <= LIMITS.maxDocPixels, {
    message: `layers x frames x width x height must be at most ${LIMITS.maxDocPixels}`,
    path: ['layers'],
  })

export type Hex = z.infer<typeof HexSchema>
export type DocumentV1 = z.infer<typeof DocumentV1Schema>
export type DocumentV2 = z.infer<typeof DocumentV2Schema>
