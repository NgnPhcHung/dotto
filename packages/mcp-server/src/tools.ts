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
import {
  ApplyOpsArgsSchema,
  EmptyArgsSchema,
  MoveFrameArgsSchema,
  NewDocumentArgsSchema,
  type OpError,
  RegionArgsSchema,
  SetActiveFrameArgsSchema,
  SetFpsArgsSchema,
  SetOnionSkinArgsSchema,
  SetPlayingArgsSchema,
  TOOL_NAMES,
  type ToolName,
  toolDefinitions,
} from '@pixel-drawer/contract'
import { z } from 'zod'
import type { Bridge } from './bridge.ts'

type ToolBridge = Pick<Bridge, 'call'>

// Frame actions take no input: {} or nothing is accepted, any key is an error, nothing is relayed.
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

  return response.ok ? textResult(response.result, false) : textResult(response.errors, true)
}

const DRAW_PROMPT = { name: 'draw', description: 'Draw something in Pixel Drawer' }

const DRAW_PROMPT_TEXT =
  'For this drawing request, use only the pixel-drawer tools. Call get_document_info first. If I have not said what to draw yet, ask me.'

export function createMcpServer(bridge: ToolBridge): Server {
  const server = new Server(
    { name: 'pixel-drawer', version: '0.1.0' },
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
