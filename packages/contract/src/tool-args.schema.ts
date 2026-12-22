import './zod-config.ts'
import { z } from 'zod'
import { HexSchema, LayerIdSchema } from './document.schema.ts'
import { LIMITS } from './limits.ts'

// 1-based, the same number the timeline counter shows.
export const FrameNumberSchema = z.int().min(1).max(LIMITS.maxFrames)

export const EmptyArgsSchema = z.strictObject({})

export const NewDocumentArgsSchema = z.strictObject({
  width: z.int().min(1).max(LIMITS.maxSide),
  height: z.int().min(1).max(LIMITS.maxSide),
})

export const SetActiveFrameArgsSchema = z.strictObject({ frame: FrameNumberSchema })

export const MoveFrameArgsSchema = z.strictObject({ direction: z.enum(['left', 'right']) })

export const SetFpsArgsSchema = z.strictObject({ fps: z.int().min(1).max(LIMITS.maxFps) })

export const SetOnionSkinArgsSchema = z.strictObject({ on: z.boolean() })

export const SetPlayingArgsSchema = z.strictObject({ on: z.boolean() })

const LayerNameSchema = z.string().min(1).max(LIMITS.maxLayerName)

export const LayerArgsSchema = z.strictObject({ layer: LayerIdSchema })

export const AddLayerArgsSchema = z.strictObject({ name: LayerNameSchema.optional() })

export const RenameLayerArgsSchema = z.strictObject({ layer: LayerIdSchema, name: LayerNameSchema })

export const MoveLayerArgsSchema = z.strictObject({
  layer: LayerIdSchema,
  direction: z.enum(['up', 'down']),
})

export const SetLayerVisibleArgsSchema = z.strictObject({
  layer: LayerIdSchema,
  visible: z.boolean(),
})

export const ColorArgsSchema = z.strictObject({ color: HexSchema })

export const SetToolArgsSchema = z.strictObject({
  tool: z.enum(['pencil', 'eraser', 'line', 'rect', 'fill', 'picker', 'select']),
})

export const SetBrushSizeArgsSchema = z.strictObject({
  size: z.int().min(1).max(LIMITS.maxBrushSize),
})

export const MoveFrameToArgsSchema = z.strictObject({
  from: FrameNumberSchema,
  to: FrameNumberSchema,
})

export const SetZoomArgsSchema = z.strictObject({
  zoom: z.number().min(LIMITS.minZoom).max(LIMITS.maxZoom),
})

const PanPxSchema = z.int().min(-10_000).max(10_000)

export const PanViewArgsSchema = z.strictObject({ dx: PanPxSchema, dy: PanPxSchema })

export const ExportPngArgsSchema = z.strictObject({
  kind: z.enum(['frame', 'sheet']).optional(),
  scale: z.int().min(1).max(LIMITS.maxExportScale).optional(),
  background: z.union([z.literal('transparent'), z.string().regex(/^#[0-9a-fA-F]{6}$/)]).optional(),
  frame: FrameNumberSchema.optional(),
  download: z.boolean().optional(),
})
/** The text of a .pixel.json file, as the Open button reads it. */
export const OpenDocumentArgsSchema = z.strictObject({
  document: z.string().max(LIMITS.maxOpenDocumentChars),
})
// Loose on purpose: the room controller reads the code and gives the user-facing error.
export const JoinSessionArgsSchema = z.strictObject({ code: z.string().min(1).max(32) })

export type NewDocumentArgs = z.infer<typeof NewDocumentArgsSchema>
export type SetActiveFrameArgs = z.infer<typeof SetActiveFrameArgsSchema>
export type MoveFrameArgs = z.infer<typeof MoveFrameArgsSchema>
export type SetFpsArgs = z.infer<typeof SetFpsArgsSchema>
export type SetOnionSkinArgs = z.infer<typeof SetOnionSkinArgsSchema>
export type SetPlayingArgs = z.infer<typeof SetPlayingArgsSchema>
export type LayerArgs = z.infer<typeof LayerArgsSchema>
export type AddLayerArgs = z.infer<typeof AddLayerArgsSchema>
export type RenameLayerArgs = z.infer<typeof RenameLayerArgsSchema>
export type MoveLayerArgs = z.infer<typeof MoveLayerArgsSchema>
export type SetLayerVisibleArgs = z.infer<typeof SetLayerVisibleArgsSchema>
export type ColorArgs = z.infer<typeof ColorArgsSchema>
export type SetToolArgs = z.infer<typeof SetToolArgsSchema>
export type SetBrushSizeArgs = z.infer<typeof SetBrushSizeArgsSchema>
export type MoveFrameToArgs = z.infer<typeof MoveFrameToArgsSchema>
export type SetZoomArgs = z.infer<typeof SetZoomArgsSchema>
export type PanViewArgs = z.infer<typeof PanViewArgsSchema>
export type ExportPngArgs = z.infer<typeof ExportPngArgsSchema>
export type OpenDocumentArgs = z.infer<typeof OpenDocumentArgsSchema>
export type JoinSessionArgs = z.infer<typeof JoinSessionArgsSchema>
