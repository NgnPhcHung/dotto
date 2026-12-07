import './zod-config.ts'
import { z } from 'zod'
import { LIMITS } from './limits.ts'
import { ApplyOpsArgsSchema, RegionArgsSchema } from './op.schema.ts'
import {
  EmptyArgsSchema,
  MoveFrameArgsSchema,
  NewDocumentArgsSchema,
  SetActiveFrameArgsSchema,
  SetFpsArgsSchema,
  SetOnionSkinArgsSchema,
  SetPlayingArgsSchema,
} from './tool-args.schema.ts'

export const TOOL_NAMES = [
  'get_document_info',
  'get_region',
  'apply_ops',
  'new_document',
  'add_frame',
  'duplicate_frame',
  'delete_frame',
  'move_frame',
  'set_active_frame',
  'set_fps',
  'set_onion_skin',
  'set_playing',
] as const
export type ToolName = (typeof TOOL_NAMES)[number]

export const BRIDGE_CLOSE_REPLACED = 4001
export const DEFAULT_BRIDGE_PORT = 7357

export const BridgeRequestSchema = z.strictObject({
  id: z.string().max(64),
  tool: z.enum(TOOL_NAMES),
  args: z.unknown().optional(),
})

const OpErrorSchema = z.strictObject({ path: z.string(), message: z.string() })

export const BridgeResponseSchema = z.union([
  z.strictObject({ id: z.string().max(64), ok: z.literal(true), result: z.unknown() }),
  z.strictObject({ id: z.string().max(64), ok: z.literal(false), errors: z.array(OpErrorSchema) }),
])

export type BridgeRequest = z.infer<typeof BridgeRequestSchema>
export type BridgeResponse = z.infer<typeof BridgeResponseSchema>
export type OpError = z.infer<typeof OpErrorSchema>
export type DocumentInfo = {
  readonly width: number
  readonly height: number
  readonly modifiedAt: string
  readonly palette: readonly string[]
  readonly layers: readonly {
    readonly id: string
    readonly name: string
    readonly visible: boolean
  }[]
  readonly frames: number
  /** 1-based, the same number the timeline counter shows. */
  readonly activeFrame: number
  readonly fps: number
  readonly onionSkin: boolean
  readonly playing: boolean
}
export type ToolInputSchema = { type: 'object'; [key: string]: unknown }

const FRAME_ARG_NOTE =
  'It works on the active frame. If you pass frame (1-based, the number the timeline shows), the editor first switches to that frame and it stays active. A failed call changes nothing, also not the active frame.'

const DESCRIPTIONS: Record<ToolName, string> = {
  get_document_info:
    'Returns the canvas width, height, modifiedAt, palette, layers (id, name, visible; index 0 is the bottom), frames (the frame count), activeFrame (1-based, as the timeline shows), fps, onionSkin and playing. Call this first to learn the layer ids and the frames.',
  get_region: `Reads a rectangle of pixels from one layer; coordinates are 0-based from the top-left and w and h are at most ${LIMITS.maxRegionSide}. The result is { rows } where rows[y][x] is a #rrggbbaa string. ${FRAME_ARG_NOTE}`,
  apply_ops: `Draws with pixels, line, rect and fill ops; coordinates are 0-based from the top-left and colors are #rrggbb or #rrggbbaa (#00000000 erases). The batch is all-or-nothing and is one undo step. It has at most 1,000 ops and at most 65,536 points in total across all pixels ops. ${FRAME_ARG_NOTE}`,
  new_document: `Creates a new blank drawing of width x height pixels (each 1 to ${LIMITS.maxSide}) with one layer and one frame. It replaces the current drawing and its undo history, so the user must confirm it in the editor tab. If the user cancels or does not answer in time, nothing changes and the tool returns an error. Call get_document_info after it to learn the new layer id.`,
  add_frame:
    'Adds a blank frame right after the active frame and makes it the active frame, like the Add frame button. It fails when the drawing already has the most frames its size allows.',
  duplicate_frame:
    'Copies the active frame into a new frame right after it and makes the copy the active frame, like the Duplicate frame button. It fails when the drawing already has the most frames its size allows.',
  delete_frame:
    'Deletes the active frame, like the Delete frame button. The frame that takes its place becomes active, or the new last frame if you deleted the last one. It fails when it is the only frame.',
  move_frame:
    'Moves the active frame one step left or right in the timeline and keeps it active, like the Move frame left and Move frame right buttons. It fails when the frame is already at that edge.',
  set_active_frame:
    'Selects a frame by its number (1-based, the number the timeline shows). Later get_region and apply_ops calls without frame use this frame.',
  set_fps: `Sets the playback speed in frames per second, from 1 to ${LIMITS.maxFps}.`,
  set_onion_skin:
    'Turns onion skin on or off, like the Onion skin button. It only changes the view, not the pixels.',
  set_playing:
    'Starts (on: true) or stops (on: false) playback, like the Play button. Playback needs at least 2 frames. While it plays, the active frame keeps changing, so stop it before you draw or pass frame to apply_ops.',
}

const toInputSchema = (schema: z.ZodType): ToolInputSchema => ({
  ...z.toJSONSchema(schema),
  type: 'object',
})

export function toolDefinitions(): {
  name: ToolName
  description: string
  inputSchema: ToolInputSchema
}[] {
  const schemas: Record<ToolName, ToolInputSchema> = {
    get_document_info: { type: 'object', properties: {} },
    get_region: toInputSchema(RegionArgsSchema),
    apply_ops: toInputSchema(ApplyOpsArgsSchema),
    new_document: toInputSchema(NewDocumentArgsSchema),
    add_frame: toInputSchema(EmptyArgsSchema),
    duplicate_frame: toInputSchema(EmptyArgsSchema),
    delete_frame: toInputSchema(EmptyArgsSchema),
    move_frame: toInputSchema(MoveFrameArgsSchema),
    set_active_frame: toInputSchema(SetActiveFrameArgsSchema),
    set_fps: toInputSchema(SetFpsArgsSchema),
    set_onion_skin: toInputSchema(SetOnionSkinArgsSchema),
    set_playing: toInputSchema(SetPlayingArgsSchema),
  }
  return TOOL_NAMES.map((name) => ({
    name,
    description: DESCRIPTIONS[name],
    inputSchema: schemas[name],
  }))
}
