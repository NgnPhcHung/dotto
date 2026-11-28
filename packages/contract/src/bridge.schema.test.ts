import { describe, expect, it } from 'vitest'
import {
  BRIDGE_CLOSE_REPLACED,
  BridgeRequestSchema,
  BridgeResponseSchema,
  DEFAULT_BRIDGE_PORT,
  TOOL_NAMES,
  toolDefinitions,
} from './bridge.schema.ts'

describe('bridge', () => {
  it('has constants', () => {
    expect(BRIDGE_CLOSE_REPLACED).toBe(4001)
    expect(DEFAULT_BRIDGE_PORT).toBe(7357)
  })
  it('parses requests and responses', () => {
    expect(BridgeRequestSchema.safeParse({ id: '1', tool: 'apply_ops', args: {} }).success).toBe(
      true,
    )
    expect(BridgeRequestSchema.safeParse({ id: '1', tool: 'get_document_info' }).success).toBe(true)
    expect(BridgeRequestSchema.safeParse({ id: '1', tool: 'nope', args: {} }).success).toBe(false)
    expect(BridgeResponseSchema.safeParse({ id: '1', ok: true, result: 1 }).success).toBe(true)
    const errors = [{ path: 'ops[0]', message: 'bad' }]
    expect(BridgeResponseSchema.safeParse({ id: '1', ok: false, errors }).success).toBe(true)
  })
  it('lists 3 tools in order with object schemas', () => {
    const defs = toolDefinitions()
    expect(defs.map((d) => d.name)).toEqual([...TOOL_NAMES])
    for (const d of defs) expect(d.inputSchema).toMatchObject({ type: 'object' })
  })
  it('has no root $ref and keeps the case-sensitive hex pattern', () => {
    const defs = toolDefinitions()
    for (const d of defs) {
      expect(d.inputSchema.type).toBe('object')
      expect(d.inputSchema).not.toHaveProperty('$ref')
    }
    expect(JSON.stringify(defs[2]?.inputSchema)).toContain('A-F')
  })
})
