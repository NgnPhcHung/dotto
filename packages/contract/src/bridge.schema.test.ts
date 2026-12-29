import { describe, expect, it } from 'vitest'
import {
  BRIDGE_CLOSE_REPLACED,
  BridgeRequestSchema,
  BridgeResponseSchema,
  CONFIRM_TOOLS,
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
  it('lists 36 tools in order with object schemas', () => {
    const defs = toolDefinitions()
    expect(defs).toHaveLength(36)
    expect(defs.map((d) => d.name)).toEqual([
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
    ])
    expect(defs.map((d) => d.name)).toEqual([...TOOL_NAMES])
    for (const d of defs) expect(d.inputSchema).toMatchObject({ type: 'object' })
  })
  it('asks the user in the tab only for the tools that replace the drawing or share it', () => {
    expect([...CONFIRM_TOOLS].sort()).toEqual([
      'clear_palette',
      'join_session',
      'new_document',
      'open_document',
      'start_session',
    ])
  })
  it('says which tools need a confirm in their description', () => {
    for (const d of toolDefinitions()) {
      expect(d.description.includes('confirm')).toBe(CONFIRM_TOOLS.has(d.name))
    }
  })
  it('has no top-level oneOf or anyOf, which some MCP clients reject', () => {
    for (const d of toolDefinitions()) {
      expect(d.inputSchema).not.toHaveProperty('oneOf')
      expect(d.inputSchema).not.toHaveProperty('anyOf')
    }
  })
  it('makes frame optional on get_region and apply_ops', () => {
    const byName = new Map(toolDefinitions().map((d) => [d.name, d.inputSchema]))
    for (const name of ['get_region', 'apply_ops'] as const) {
      expect(byName.get(name)).toMatchObject({ properties: { frame: { minimum: 1, maximum: 64 } } })
      expect(byName.get(name)?.required).not.toContain('frame')
    }
  })
  it('says new_document replaces the drawing and can need a confirm in the tab', () => {
    const def = toolDefinitions().find((d) => d.name === 'new_document')
    expect(def?.description).toContain('replaces the current drawing')
    expect(def?.description).toContain('confirm')
    expect(def?.inputSchema).toMatchObject({ required: ['width', 'height'] })
  })
  it('says the confirm tools run at once unless the user chose Ask me first', () => {
    for (const d of toolDefinitions()) {
      expect(d.description.includes('Ask me first')).toBe(CONFIRM_TOOLS.has(d.name))
    }
  })
  it('says what undo can and cannot bring back after a drawing is replaced', () => {
    const byName = new Map(toolDefinitions().map((d) => [d.name, d.description]))
    for (const name of ['new_document', 'open_document'] as const) {
      expect(byName.get(name)).toContain('Undo restores the old drawing')
      expect(byName.get(name)).not.toContain('undo history')
    }
    expect(byName.get('start_session')).toContain('the undo history is cleared')
    expect(byName.get('join_session')).toContain('undo cannot bring it back')
  })
  it('says apply_ops has the move op and its rules', () => {
    const def = toolDefinitions().find((d) => d.name === 'apply_ops')
    expect(def?.description).toContain('moves pixels with move ops')
    expect(def?.description).toContain('send one move op per visible layer in the same batch')
  })
  it('asks to send every realtime stage in one call', () => {
    const byName = new Map(toolDefinitions().map((d) => [d.name, d.description]))
    expect(byName.get('apply_ops')).toContain('newStage: true')
    expect(byName.get('apply_ops')).toContain('in one call')
    expect(byName.get('apply_ops')).not.toContain('never the whole picture at once')
    expect(byName.get('get_document_info')).toContain('in one apply_ops call')
  })
  it('has no root $ref and keeps the case-sensitive hex pattern', () => {
    const defs = toolDefinitions()
    for (const d of defs) {
      expect(d.inputSchema.type).toBe('object')
      expect(d.inputSchema).not.toHaveProperty('$ref')
    }
    const applyOps = defs.find((d) => d.name === 'apply_ops')
    const setColor = defs.find((d) => d.name === 'set_color')
    expect(JSON.stringify(applyOps?.inputSchema)).toContain('A-F')
    expect(JSON.stringify(setColor?.inputSchema)).toContain('A-F')
  })
})
