import './zod-config.ts'
import { z } from 'zod'
import { LIMITS } from './limits.ts'
import { ApplyOpsArgsSchema, RegionArgsSchema } from './op.schema.ts'
import {
  AddLayerArgsSchema,
  ColorArgsSchema,
  EmptyArgsSchema,
  ExportPngArgsSchema,
  JoinSessionArgsSchema,
  LayerArgsSchema,
  MoveFrameArgsSchema,
  MoveFrameToArgsSchema,
  MoveLayerArgsSchema,
  NewDocumentArgsSchema,
  OpenDocumentArgsSchema,
  PanViewArgsSchema,
  RenameLayerArgsSchema,
  SetActiveFrameArgsSchema,
  SetBrushSizeArgsSchema,
  SetFpsArgsSchema,
  SetLayerVisibleArgsSchema,
  SetOnionSkinArgsSchema,
  SetPlayingArgsSchema,
  type SetToolArgs,
  SetToolArgsSchema,
  SetZoomArgsSchema,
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
  'add_layer',
  'delete_layer',
  'rename_layer',
  'move_layer',
  'set_layer_visible',
  'set_active_layer',
  'undo',
  'redo',
  'add_palette_color',
  'remove_palette_color',
  'clear_palette',
  'set_tool',
  'set_color',
  'set_brush_size',
  'move_frame_to',
  'set_zoom',
  'pan_view',
  'reset_view',
  'export_png',
  'save_document',
  'open_document',
  'start_session',
  'join_session',
  'end_session',
] as const
export type ToolName = (typeof TOOL_NAMES)[number]

/** Tools that can wait for the user to confirm in the editor tab, so they need more wait time left. */
export const CONFIRM_TOOLS: ReadonlySet<ToolName> = new Set<ToolName>([
  'new_document',
  'clear_palette',
  'open_document',
  'start_session',
  'join_session',
])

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

/** What the tab answers to export_png; the MCP server turns `image` into an image block. */
export const ExportPngResultSchema = z.strictObject({
  image: z.string(),
  mimeType: z.literal('image/png'),
  width: z.int(),
  height: z.int(),
  bytes: z.int(),
  downloaded: z.boolean(),
})

export type BridgeRequest = z.infer<typeof BridgeRequestSchema>
export type ExportPngResult = z.infer<typeof ExportPngResultSchema>
export type BridgeResponse = z.infer<typeof BridgeResponseSchema>
export type OpError = z.infer<typeof OpErrorSchema>
/** The Draw together state of the tab, as get_document_info and start_session report it. */
export type SessionInfo = {
  readonly phase: 'off' | 'hosting' | 'joining' | 'joined'
  /** The room code to share; null until the room is open, or when there is no room. */
  readonly roomCode: string | null
  /** Why the room has no code, like "Sharing is not available, try again". */
  readonly message: string | null
}
/** How the tab shows what the AI draws. */
export type DrawMode = 'blast' | 'realtime'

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
  readonly activeLayerId: string
  /** #rrggbbaa */
  readonly activeColor: string
  readonly activeTool: SetToolArgs['tool']
  readonly brushSize: number
  readonly canUndo: boolean
  readonly canRedo: boolean
  /** Colors the user painted with, newest first. */
  readonly recentColors: readonly string[]
  /** True during a Draw together session: layers, frames, fps and the palette cannot change. */
  readonly sessionLocked: boolean
  /** The editor itself does not know it; the tab always adds it to its reply. */
  readonly drawMode?: DrawMode
  /** Left out when the canvas is not on screen. */
  readonly zoom?: number
  /** Left out when Draw together is not available in the tab. */
  readonly session?: SessionInfo
}
export type ToolInputSchema = { type: 'object'; [key: string]: unknown }

const FRAME_ARG_NOTE =
  'It works on the active frame. If you pass frame (1-based, the number the timeline shows), the editor first switches to that frame and it stays active. A failed call changes nothing, also not the active frame.'

const CONFIRM_NOTE =
  'It runs at once, unless the user chose "Ask me first" in the editor: then the user must confirm it in the editor tab, and if the user cancels or does not answer in time, nothing changes and the tool returns an error.'

const UNDO_NOTE =
  'Undo restores the old drawing until the editor tab is reloaded or closed; a very large old drawing can drop out of undo earlier.'

const DESCRIPTIONS: Record<ToolName, string> = {
  get_document_info:
    'Returns the canvas width, height, modifiedAt, palette, layers (id, name, visible; index 0 is the bottom), frames (the frame count), activeFrame (1-based, as the timeline shows), fps, onionSkin, playing, activeLayerId, activeColor (#rrggbbaa), activeTool, brushSize, canUndo, canRedo, recentColors (newest first), sessionLocked (true during Draw together: layers, frames, fps and the palette cannot change), drawMode (blast: draw the finished picture in as few calls as you can; realtime: the user watches it being drawn by hand, so send all its stages in one apply_ops call), zoom (left out when the canvas is not on screen) and session (Draw together: { phase off, hosting, joining or joined, roomCode, message }; left out when Draw together is not available). Call this first to learn the layer ids and the frames.',
  get_region: `Reads a rectangle of pixels from one layer; coordinates are 0-based from the top-left and w and h are at most ${LIMITS.maxRegionSide}. The result is { rows } where rows[y][x] is a #rrggbbaa string. ${FRAME_ARG_NOTE}`,
  apply_ops: `Draws with pixels, line, rect and fill ops and moves pixels with move ops; coordinates are 0-based from the top-left and colors are #rrggbb or #rrggbbaa (#00000000 erases). A move op moves the rectangle between from and to (inclusive corners) by the offset by: the old place becomes transparent, transparent pixels of the moved part do not erase what is under them, and pixels moved past the edge are lost; to move what the user sees, send one move op per visible layer in the same batch. The batch is all-or-nothing and is one undo step. When drawMode is realtime, each op is one stroke of the hand, so order points along the stroke. First add the layers you need and write the ops of every stage (sketch, silhouette, outline, flat colors, shading, details); then send them all, in that order, in one call, with newStage: true on the first op of each stage. Dotto pauses 2 seconds before each new stage and each new call, so do not wait yourself. If an error names ops, nothing was drawn: fix them and send the call again. A call has at most 1,000 ops and at most 65,536 points in total across all pixels ops; in realtime, split a longer drawing between two stages and send the next call when the first one returns. ${FRAME_ARG_NOTE}`,
  new_document: `Creates a new blank drawing of width x height pixels (each 1 to ${LIMITS.maxSide}) with one layer and one frame. It replaces the current drawing. ${UNDO_NOTE} ${CONFIRM_NOTE} It fails during a Draw together session. Call get_document_info after it to learn the new layer id.`,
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
  add_layer: `Adds a blank layer right above the active layer and makes it the active layer, like the Add layer button. name is optional (1 to ${LIMITS.maxLayerName} characters, default "Layer N"). It returns { layerId }. A drawing has at most ${LIMITS.maxLayers} layers, fewer for very big drawings.`,
  delete_layer:
    'Deletes a layer by id, like the Delete layer button. It fails on the only layer. Undo brings it back.',
  rename_layer: `Renames a layer by id; name is 1 to ${LIMITS.maxLayerName} characters.`,
  move_layer:
    'Moves a layer one step up (toward the top of the layers panel, drawn over more layers) or down, like the Move layer up and Move layer down buttons. It fails when the layer is already at that edge.',
  set_layer_visible:
    'Shows (visible: true) or hides (visible: false) a layer, like the eye button. It has no undo step; call it again to change it back.',
  set_active_layer:
    'Selects the layer the user draws on next, like a click on the layer in the layers panel. apply_ops always names its layer, so it does not need this.',
  undo: 'Undoes the newest step, whoever made it, like Ctrl+Z. It returns { undone, canUndo, canRedo }; undone is false when there was nothing to undo, or when the call only cancelled a move the user had not placed yet.',
  redo: 'Redoes the newest undone step, like Ctrl+Shift+Z. It returns { redone, canUndo, canRedo }; redone is false when there was nothing to redo, or when the call only cancelled a move the user had not placed yet.',
  add_palette_color: `Adds a color (#rrggbb or #rrggbbaa) to the end of the palette. It fails when the color is already in it or the palette has ${LIMITS.maxPalette} colors.`,
  remove_palette_color:
    'Removes a color (#rrggbb or #rrggbbaa) from the palette. The drawing is not changed. It fails when the color is not in the palette.',
  clear_palette: `Removes every color from the palette. The drawing is not changed. ${CONFIRM_NOTE}`,
  set_tool:
    'Selects the tool the user draws with next: pencil, eraser, line, rect, fill, picker or select. It does not change how apply_ops draws.',
  set_color:
    'Sets the active color the user draws with next (#rrggbb or #rrggbbaa). It does not change how apply_ops draws.',
  set_brush_size: `Sets the brush size of the pencil and the eraser, from 1 to ${LIMITS.maxBrushSize} pixels. It does not change how apply_ops draws.`,
  move_frame_to:
    'Moves frame from to the place of frame to (both 1-based, the numbers the timeline shows), like dragging a frame in the timeline. The moved frame becomes the active frame.',
  set_zoom: `Zooms the canvas around its centre, like the zoom buttons; zoom is ${LIMITS.minZoom} (1/16) to ${LIMITS.maxZoom}. The zoom is rounded to a sharp step: a whole number from 1 up, or 1/2, 1/4, 1/8 or 1/16 below 1. It returns { zoom }. It only changes the view, not the pixels. It fails when the canvas is not on screen.`,
  pan_view:
    'Moves the view by dx and dy screen pixels (whole numbers, -10000 to 10000), like dragging with the middle mouse button. Positive dx moves the drawing right; positive dy moves it down. It only changes the view, not the pixels. It fails when the canvas is not on screen.',
  reset_view:
    'Fits the whole drawing in the canvas, like the 0 key. It returns { zoom }. It only changes the view, not the pixels. It fails when the canvas is not on screen.',
  export_png: `Exports a PNG and returns it as an image you can look at, plus { mimeType, width, height, bytes, downloaded }. A part the user is still moving is placed first, as one undo step. kind "frame" (default) is one frame: frame is 1-based and defaults to the active frame. kind "sheet" is a sprite sheet of all frames and takes no frame. scale (1 to ${LIMITS.maxExportScale}, default 1) makes each pixel bigger; an image over ${LIMITS.maxPngSide} pixels on a side is refused. background is #rrggbb or "transparent" (default). download: true also asks the editor tab to save the file; downloaded: true means the tab asked, and the browser may still block it. A PNG over ${LIMITS.maxExportPngBytes / 1_000_000} MB is refused and saves nothing: use a smaller scale.`,
  save_document:
    'Saves the drawing as a drawing.pixel.json file in the editor tab, like the Save button. A part the user is still moving is placed first, as one undo step. It returns { fileName, bytes }. The browser may still block the download.',
  open_document: `Opens a drawing from document, the text of a .pixel.json file (at most ${LIMITS.maxOpenDocumentChars / 1_000_000} million characters). It replaces the current drawing. ${UNDO_NOTE} ${CONFIRM_NOTE} Text that is not a drawing is refused and changes nothing.`,
  start_session: `Starts a Draw together room for this drawing. Anyone with the room code can see and change the drawing, and the undo history is cleared. ${CONFIRM_NOTE} It returns { phase, roomCode }; when roomCode is null, call get_document_info later and read session.roomCode. It fails when a session is already running.`,
  join_session: `Joins the Draw together room with this room code (6 letters and numbers, like K7Q-4PX). The host's drawing replaces the current drawing, and undo cannot bring it back. ${CONFIRM_NOTE} It returns { phase: "joining" } without waiting for the host; call get_document_info until session.phase is joined. It fails when a session is already running or the code is not valid.`,
  end_session:
    'Ends the Draw together session, or stops joining a room. It returns { phase: "off" }. It fails when no session is running.',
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
    add_layer: toInputSchema(AddLayerArgsSchema),
    delete_layer: toInputSchema(LayerArgsSchema),
    rename_layer: toInputSchema(RenameLayerArgsSchema),
    move_layer: toInputSchema(MoveLayerArgsSchema),
    set_layer_visible: toInputSchema(SetLayerVisibleArgsSchema),
    set_active_layer: toInputSchema(LayerArgsSchema),
    undo: toInputSchema(EmptyArgsSchema),
    redo: toInputSchema(EmptyArgsSchema),
    add_palette_color: toInputSchema(ColorArgsSchema),
    remove_palette_color: toInputSchema(ColorArgsSchema),
    clear_palette: toInputSchema(EmptyArgsSchema),
    set_tool: toInputSchema(SetToolArgsSchema),
    set_color: toInputSchema(ColorArgsSchema),
    set_brush_size: toInputSchema(SetBrushSizeArgsSchema),
    move_frame_to: toInputSchema(MoveFrameToArgsSchema),
    set_zoom: toInputSchema(SetZoomArgsSchema),
    pan_view: toInputSchema(PanViewArgsSchema),
    reset_view: toInputSchema(EmptyArgsSchema),
    export_png: toInputSchema(ExportPngArgsSchema),
    save_document: toInputSchema(EmptyArgsSchema),
    open_document: toInputSchema(OpenDocumentArgsSchema),
    start_session: toInputSchema(EmptyArgsSchema),
    join_session: toInputSchema(JoinSessionArgsSchema),
    end_session: toInputSchema(EmptyArgsSchema),
  }
  return TOOL_NAMES.map((name) => ({
    name,
    description: DESCRIPTIONS[name],
    inputSchema: schemas[name],
  }))
}
