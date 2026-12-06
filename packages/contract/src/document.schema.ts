import './zod-config.ts'
import { z } from 'zod'
import { LIMITS } from './limits.ts'

export const HexSchema = z.string().regex(/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/)
export const LayerIdSchema = z.string().regex(/^[a-z0-9]{1,12}$/)

const LayerV1Schema = z.strictObject({
  id: LayerIdSchema,
  name: z.string().min(1).max(LIMITS.maxLayerName),
  visible: z.boolean(),
  data: z.base64().max(21_400_000),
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

export type Hex = z.infer<typeof HexSchema>
export type DocumentV1 = z.infer<typeof DocumentV1Schema>
