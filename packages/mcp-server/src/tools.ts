import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import {
  CallToolRequestSchema,
  type CallToolResult,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js'
import {
  ApplyOpsArgsSchema,
  type OpError,
  RegionArgsSchema,
  TOOL_NAMES,
  type ToolName,
  toolDefinitions,
} from '@pixel-drawer/contract'
import { z } from 'zod'
import type { Bridge } from './bridge.ts'

type ToolBridge = Pick<Bridge, 'call'>

// get_document_info takes no input: whatever the client sends is dropped, not relayed.
const ARGS_SCHEMA_BY_TOOL = {
  get_document_info: z.unknown().transform(() => undefined),
  get_region: RegionArgsSchema,
  apply_ops: ApplyOpsArgsSchema,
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

export function createMcpServer(bridge: ToolBridge): Server {
  const server = new Server(
    { name: 'pixel-drawer', version: '0.1.0' },
    { capabilities: { tools: {} } },
  )

  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: toolDefinitions() }))
  server.setRequestHandler(CallToolRequestSchema, (request) =>
    handleCallTool(bridge, request.params.name, request.params.arguments),
  )

  return server
}
