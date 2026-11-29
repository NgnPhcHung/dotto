import './zod-config.ts'
import { z } from 'zod'
import { ApplyOpsArgsSchema, RegionArgsSchema } from './op.schema.ts'

export const TOOL_NAMES = ['get_document_info', 'get_region', 'apply_ops'] as const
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
}
export type ToolInputSchema = { type: 'object'; [key: string]: unknown }

const DESCRIPTIONS: Record<ToolName, string> = {
  get_document_info:
    'Returns the canvas width, height, modifiedAt, palette and layers (id, name, visible; index 0 is the bottom). Call this first to learn the layer ids.',
  get_region:
    'Reads a rectangle of pixels from one layer; coordinates are 0-based from the top-left and w and h are at most 64. The result is { rows } where rows[y][x] is a #rrggbbaa string.',
  apply_ops:
    'Draws with pixels, line, rect and fill ops; coordinates are 0-based from the top-left and colors are #rrggbb or #rrggbbaa (#00000000 erases). The batch is all-or-nothing and is one undo step. It has at most 1,000 ops and at most 65,536 points in total across all pixels ops.',
}

export function toolDefinitions(): {
  name: ToolName
  description: string
  inputSchema: ToolInputSchema
}[] {
  const schemas: Record<ToolName, ToolInputSchema> = {
    get_document_info: { type: 'object', properties: {} },
    get_region: { ...z.toJSONSchema(RegionArgsSchema), type: 'object' },
    apply_ops: { ...z.toJSONSchema(ApplyOpsArgsSchema), type: 'object' },
  }
  return TOOL_NAMES.map((name) => ({
    name,
    description: DESCRIPTIONS[name],
    inputSchema: schemas[name],
  }))
}
