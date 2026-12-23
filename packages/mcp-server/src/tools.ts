import {
  AddLayerArgsSchema,
  ApplyOpsArgsSchema,
  ColorArgsSchema,
  EmptyArgsSchema,
  ExportPngArgsSchema,
  ExportPngResultSchema,
  JoinSessionArgsSchema,
  LayerArgsSchema,
  MoveFrameArgsSchema,
  MoveFrameToArgsSchema,
  MoveLayerArgsSchema,
  NewDocumentArgsSchema,
  type OpError,
  OpenDocumentArgsSchema,
  PanViewArgsSchema,
  RegionArgsSchema,
  RenameLayerArgsSchema,
  SetActiveFrameArgsSchema,
  SetBrushSizeArgsSchema,
  SetFpsArgsSchema,
  SetLayerVisibleArgsSchema,
  SetOnionSkinArgsSchema,
  SetPlayingArgsSchema,
  SetToolArgsSchema,
  SetZoomArgsSchema,
  TOOL_NAMES,
  type ToolName,
  toolDefinitions,
} from '@dotto/contract'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import {
  CallToolRequestSchema,
  type CallToolResult,
  ErrorCode,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListToolsRequestSchema,
  McpError,
} from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import type { Bridge } from './bridge.ts'
import { DRAWING_GUIDE } from './drawing-guide.ts'

type ToolBridge = Pick<Bridge, 'call'>

// Actions without input take none: {} or nothing is accepted, any key is an error, nothing is relayed.
const NO_ARGS = EmptyArgsSchema.optional().transform(() => undefined)

// get_document_info takes no input: whatever the client sends is dropped, not relayed.
const ARGS_SCHEMA_BY_TOOL = {
  get_document_info: z.unknown().transform(() => undefined),
  get_region: RegionArgsSchema,
  apply_ops: ApplyOpsArgsSchema,
  new_document: NewDocumentArgsSchema,
  add_frame: NO_ARGS,
  duplicate_frame: NO_ARGS,
  delete_frame: NO_ARGS,
  move_frame: MoveFrameArgsSchema,
  set_active_frame: SetActiveFrameArgsSchema,
  set_fps: SetFpsArgsSchema,
  set_onion_skin: SetOnionSkinArgsSchema,
  set_playing: SetPlayingArgsSchema,
  // A client may send no arguments at all when it leaves out the optional name.
  add_layer: AddLayerArgsSchema.optional(),
  delete_layer: LayerArgsSchema,
  rename_layer: RenameLayerArgsSchema,
  move_layer: MoveLayerArgsSchema,
  set_layer_visible: SetLayerVisibleArgsSchema,
  set_active_layer: LayerArgsSchema,
  undo: NO_ARGS,
  redo: NO_ARGS,
  add_palette_color: ColorArgsSchema,
  remove_palette_color: ColorArgsSchema,
  clear_palette: NO_ARGS,
  set_tool: SetToolArgsSchema,
  set_color: ColorArgsSchema,
  set_brush_size: SetBrushSizeArgsSchema,
  move_frame_to: MoveFrameToArgsSchema,
  set_zoom: SetZoomArgsSchema,
  pan_view: PanViewArgsSchema,
  reset_view: NO_ARGS,
  // Every export_png arg is optional, so a client may send none.
  export_png: ExportPngArgsSchema.optional(),
  save_document: NO_ARGS,
  open_document: OpenDocumentArgsSchema,
  start_session: NO_ARGS,
  join_session: JoinSessionArgsSchema,
  end_session: NO_ARGS,
} as const satisfies Record<ToolName, z.ZodType>

// Served by this server, not relayed, so it works while the editor tab is closed.
const DRAWING_GUIDE_TOOL = {
  name: 'get_drawing_guide',
  description:
    'Returns the pixel-art method: palette, shading, outlines, animation and checks. Call it once per conversation, before your first drawing; do not call it again if the guide is already above.',
  inputSchema: { type: 'object' as const, properties: {}, additionalProperties: false },
}

const isToolName = (name: string): name is ToolName => TOOL_NAMES.some((tool) => tool === name)

const formatPath = (path: ReadonlyArray<PropertyKey>): string =>
  path
    .map((segment) => (typeof segment === 'number' ? `[${segment}]` : `.${String(segment)}`))
    .join('')
    .replace(/^\./, '')

const toOpErrors = (error: z.ZodError): Array<OpError> =>
  error.issues.map((issue) => ({ path: formatPath(issue.path), message: issue.message }))

const textResult = (value: unknown, isError: boolean): CallToolResult => {
  const content = [{ type: 'text' as const, text: JSON.stringify(value) }]

  return isError ? { isError: true, content } : { content }
}

// The AI sees the PNG itself; the other fields stay JSON text. A malformed reply falls back to text.
const exportResult = (value: unknown): CallToolResult => {
  const parsed = ExportPngResultSchema.safeParse(value)

  if (!parsed.success) return textResult(value, false)

  const { image, ...rest } = parsed.data

  return {
    content: [
      { type: 'image', data: image, mimeType: rest.mimeType },
      { type: 'text', text: JSON.stringify(rest) },
    ],
  }
}

const drawingGuideResult = (args: unknown): CallToolResult => {
  const parsed = NO_ARGS.safeParse(args)

  if (!parsed.success) return textResult(toOpErrors(parsed.error), true)

  return { content: [{ type: 'text', text: DRAWING_GUIDE }] }
}

export async function handleCallTool(
  bridge: ToolBridge,
  name: string,
  args: unknown,
): Promise<CallToolResult> {
  if (name === DRAWING_GUIDE_TOOL.name) return drawingGuideResult(args)

  if (!isToolName(name)) {
    return textResult([{ path: '', message: `Unknown tool: ${name}` }], true)
  }

  const parsed = ARGS_SCHEMA_BY_TOOL[name].safeParse(args)

  if (!parsed.success) return textResult(toOpErrors(parsed.error), true)

  const response = await bridge.call(name, parsed.data)

  if (!response.ok) return textResult(response.errors, true)

  return name === 'export_png' ? exportResult(response.result) : textResult(response.result, false)
}

const DRAW_PROMPT = { name: 'draw', description: 'Draw something in Dotto' }

/** How to draw in each mode. Sent to every client; some cut `instructions` at 2,048 characters. */
export const DRAW_METHOD = `Call get_drawing_guide once per conversation, before your first drawing (not again if the guide is already above): it has the full pixel-art method.
Before you draw, call get_document_info and read drawMode.
- blast: draw the finished picture in as few calls as you can.
- realtime: the user watches the picture being drawn by hand. Work like a human pixel artist, in stages, big to small, one or more apply_ops calls per stage. Never send the whole picture at once.

REALTIME
Think before you draw, not while you draw. Before the first apply_ops, plan everything: subject, pose, light direction (default top-left), 8 to 16 colors with 2 or 3 tones per material, and the shapes and coordinates for every stage. Shift shadows toward blue and lights toward yellow.
Then send the stages one after another. Between stages, do not re-plan, export or check: send the next apply_ops right away.
If sessionLocked is true, skip the sketch and add no layers: draw every stage on a layer that exists.
1. Sketch: a few light lines for the main shapes, on a new layer.
2. Silhouette: one solid color, on another new layer above the sketch. The shape alone must be recognizable.
3. Outline: 1 pixel wide, with even steps (3-2-1, not 3-1-4). Then delete the sketch layer, like erasing it.
4. Flat colors: one color per area, large areas first.
5. Shading: only on the side away from the light.
6. Details last: face, texture, a few highlights.

Draw like a hand:
- One op is one stroke. Use line for straight strokes, rect and fill for areas, and pixels for curves, with the points in order along the stroke, not row by row.
- Go top to bottom and left to right. Finish one part, then go to the nearest one.
- Draw a main shape before the parts attached to it.

After the last stage, call export_png with a scale that makes the short side 256 px or more, look, and fix what you see with apply_ops. Export at most one more time, only to confirm the fixes. Avoid jagged lines, shading all around the edge and too many similar colors.`

const DRAW_PROMPT_TEXT = `For this drawing request, use only the dotto tools. If I have not said what to draw yet, ask me.

${DRAW_METHOD}`

export function createMcpServer(bridge: ToolBridge): Server {
  const server = new Server(
    { name: 'dotto', version: '0.1.0' },
    { capabilities: { tools: {}, prompts: {} }, instructions: DRAW_METHOD },
  )

  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: [...toolDefinitions(), DRAWING_GUIDE_TOOL],
  }))
  server.setRequestHandler(CallToolRequestSchema, (request) =>
    handleCallTool(bridge, request.params.name, request.params.arguments),
  )

  server.setRequestHandler(ListPromptsRequestSchema, () => ({ prompts: [DRAW_PROMPT] }))
  server.setRequestHandler(GetPromptRequestSchema, (request) => {
    if (request.params.name !== DRAW_PROMPT.name) {
      throw new McpError(ErrorCode.InvalidParams, `Unknown prompt: ${request.params.name}`)
    }

    return {
      messages: [{ role: 'user', content: { type: 'text', text: DRAW_PROMPT_TEXT } }],
    }
  })

  return server
}
