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

export async function handleCallTool(
  bridge: ToolBridge,
  name: string,
  args: unknown,
): Promise<CallToolResult> {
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

const DRAW_PROMPT_TEXT =
  'For this drawing request, use only the dotto tools. Call get_document_info first. If I have not said what to draw yet, ask me.'

export function createMcpServer(bridge: ToolBridge): Server {
  const server = new Server(
    { name: 'dotto', version: '0.1.0' },
    { capabilities: { tools: {}, prompts: {} } },
  )

  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: toolDefinitions() }))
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
