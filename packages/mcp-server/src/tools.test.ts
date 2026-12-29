import {
  type BridgeResponse,
  LIMITS,
  TOOL_NAMES,
  type ToolName,
  toolDefinitions,
} from '@dotto/contract'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { describe, expect, it, vi } from 'vitest'
import { DRAWING_GUIDE } from './drawing-guide.ts'
import { createMcpServer, DRAW_METHOD, handleCallTool } from './tools.ts'

const VALID_OP = {
  op: 'rect',
  layer: 'l1',
  color: '#ff0000',
  from: { x: 0, y: 0 },
  to: { x: 3, y: 3 },
  filled: true,
}

const stubBridge = (response: BridgeResponse) => ({
  call: vi.fn<(tool: ToolName, args: unknown) => Promise<BridgeResponse>>(async () => response),
})

describe('handleCallTool', () => {
  it('given an unknown tool name, returns isError without calling the tab', async () => {
    const bridge = stubBridge({ id: 'a', ok: true, result: null })

    const result = await handleCallTool(bridge, 'delete_everything', {})

    expect(result).toMatchObject({ isError: true })
    expect(bridge.call).not.toHaveBeenCalled()
  })

  it('given apply_ops with a bad color, returns isError with the issue path', async () => {
    const bridge = stubBridge({ id: 'a', ok: true, result: null })

    const result = await handleCallTool(bridge, 'apply_ops', {
      ops: [{ ...VALID_OP, color: 'red' }],
    })

    expect(result).toMatchObject({
      isError: true,
      content: [{ type: 'text', text: expect.stringContaining('ops[0].color') }],
    })
    expect(bridge.call).not.toHaveBeenCalled()
  })

  it('given get_region with a region wider than 64, returns isError', async () => {
    const bridge = stubBridge({ id: 'a', ok: true, result: null })

    const result = await handleCallTool(bridge, 'get_region', {
      layer: 'l1',
      x: 0,
      y: 0,
      w: 65,
      h: 1,
    })

    expect(result).toMatchObject({ isError: true })
    expect(bridge.call).not.toHaveBeenCalled()
  })

  it('given valid apply_ops, relays the parsed args and returns the result as JSON text', async () => {
    const bridge = stubBridge({ id: 'a', ok: true, result: { applied: 1 } })

    const result = await handleCallTool(bridge, 'apply_ops', { ops: [VALID_OP] })

    expect(bridge.call).toHaveBeenCalledWith('apply_ops', { ops: [VALID_OP] })
    expect(result).toEqual({ content: [{ type: 'text', text: '{"applied":1}' }] })
  })

  it('given get_document_info with no arguments, relays the call without args', async () => {
    const bridge = stubBridge({ id: 'a', ok: true, result: { width: 32 } })

    await handleCallTool(bridge, 'get_document_info', undefined)

    expect(bridge.call).toHaveBeenCalledWith('get_document_info', undefined)
  })

  it.each([
    ['new_document', { width: 64, height: 32 }],
    ['move_frame', { direction: 'left' }],
    ['set_active_frame', { frame: 3 }],
    ['set_fps', { fps: 12 }],
    ['set_onion_skin', { on: true }],
    ['set_playing', { on: false }],
    ['apply_ops', { ops: [VALID_OP], frame: 2 }],
    ['move_frame_to', { from: 2, to: 1 }],
    ['rename_layer', { layer: 'l1', name: 'Sky' }],
    ['set_tool', { tool: 'select' }],
    ['set_zoom', { zoom: 4 }],
    ['pan_view', { dx: -40, dy: 12 }],
    ['export_png', { kind: 'sheet', scale: 2 }],
    ['open_document', { document: '{}' }],
    ['open_document', { document: 'x'.repeat(LIMITS.maxOpenDocumentChars) }],
    ['join_session', { code: 'K7Q-4PX' }],
  ] as const)('given valid %s args, relays them unchanged', async (tool, args) => {
    const bridge = stubBridge({ id: 'a', ok: true, result: null })

    const result = await handleCallTool(bridge, tool, args)

    expect(bridge.call).toHaveBeenCalledWith(tool, args)
    expect(result).toEqual({ content: [{ type: 'text', text: 'null' }] })
  })

  it.each([
    ['add_frame', {}],
    ['duplicate_frame', undefined],
    ['delete_frame', {}],
    ['undo', undefined],
    ['clear_palette', {}],
    ['reset_view', undefined],
    ['save_document', {}],
    ['start_session', undefined],
    ['end_session', {}],
  ] as const)('given %s with no input, relays the call without args', async (tool, args) => {
    const bridge = stubBridge({ id: 'a', ok: true, result: null })

    await handleCallTool(bridge, tool, args)

    expect(bridge.call).toHaveBeenCalledWith(tool, undefined)
  })

  it.each([
    ['add_frame', '', { frame: 2 }],
    ['new_document', 'width', { width: 2001, height: 32 }],
    ['set_active_frame', 'frame', { frame: 0 }],
    ['set_fps', 'fps', { fps: 31 }],
    ['move_frame', 'direction', { direction: 'up' }],
    ['get_region', 'frame', { layer: 'l1', x: 0, y: 0, w: 1, h: 1, frame: 65 }],
    ['set_brush_size', 'size', { size: 0 }],
    ['move_frame_to', 'from', { from: 0, to: 1 }],
    ['add_palette_color', 'color', { color: 'red' }],
    ['set_zoom', 'zoom', { zoom: 65 }],
    ['export_png', 'scale', { scale: 17 }],
    ['open_document', 'document', { document: 7 }],
    ['open_document', 'document', { document: 'x'.repeat(LIMITS.maxOpenDocumentChars + 1) }],
    ['join_session', 'code', { code: '' }],
    ['start_session', '', { code: 'ABC123' }],
  ] as const)(
    'given %s with bad args, returns isError at "%s" without calling the tab',
    async (tool, path, args) => {
      const bridge = stubBridge({ id: 'a', ok: true, result: null })

      const result = await handleCallTool(bridge, tool, args)

      expect(result).toMatchObject({
        isError: true,
        content: [{ type: 'text', text: expect.stringContaining(`"path":"${path}"`) }],
      })
      expect(bridge.call).not.toHaveBeenCalled()
    },
  )

  it('given export_png with no arguments, relays the call without args', async () => {
    const bridge = stubBridge({ id: 'a', ok: true, result: null })

    await handleCallTool(bridge, 'export_png', undefined)

    expect(bridge.call).toHaveBeenCalledWith('export_png', undefined)
  })

  it('given an export_png reply, returns one image block and one text block with the rest', async () => {
    const bridge = stubBridge({
      id: 'a',
      ok: true,
      result: {
        image: 'iVBO',
        mimeType: 'image/png',
        width: 2,
        height: 2,
        bytes: 3,
        downloaded: false,
      },
    })

    const result = await handleCallTool(bridge, 'export_png', {})

    expect(result).toEqual({
      content: [
        { type: 'image', data: 'iVBO', mimeType: 'image/png' },
        {
          type: 'text',
          text: JSON.stringify({
            mimeType: 'image/png',
            width: 2,
            height: 2,
            bytes: 3,
            downloaded: false,
          }),
        },
      ],
    })
  })

  it('given an export_png reply that is not an image, returns it as JSON text', async () => {
    const bridge = stubBridge({ id: 'a', ok: true, result: { image: 42 } })

    const result = await handleCallTool(bridge, 'export_png', {})

    expect(result).toEqual({ content: [{ type: 'text', text: '{"image":42}' }] })
  })

  it.each([
    ['no arguments', undefined],
    ['empty arguments', {}],
  ])(
    'given get_drawing_guide with %s, returns the guide without calling the tab',
    async (_, args) => {
      const bridge = stubBridge({ id: 'a', ok: true, result: null })

      const result = await handleCallTool(bridge, 'get_drawing_guide', args)

      expect(result).toEqual({ content: [{ type: 'text', text: DRAWING_GUIDE }] })
      expect(bridge.call).not.toHaveBeenCalled()
    },
  )

  it('given get_drawing_guide with an extra key, returns isError without calling the tab', async () => {
    const bridge = stubBridge({ id: 'a', ok: true, result: null })

    const result = await handleCallTool(bridge, 'get_drawing_guide', { topic: 'shading' })

    expect(result).toMatchObject({ isError: true })
    expect(bridge.call).not.toHaveBeenCalled()
  })

  it('given the tab rejects the batch, returns isError with its errors as JSON text', async () => {
    const errors = [{ path: 'ops[0].layer', message: 'Unknown layer id' }]
    const bridge = stubBridge({ id: 'a', ok: false, errors })

    const result = await handleCallTool(bridge, 'apply_ops', { ops: [VALID_OP] })

    expect(result).toEqual({
      isError: true,
      content: [{ type: 'text', text: JSON.stringify(errors) }],
    })
  })
})

describe('drawing texts', () => {
  it('given the guide and the method, names only tools the server has', () => {
    const knownNames: ReadonlyArray<string> = [...TOOL_NAMES, 'get_drawing_guide']
    const snakeCaseWords = `${DRAWING_GUIDE}\n${DRAW_METHOD}`.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? []

    expect(DRAWING_GUIDE.trim()).not.toBe('')
    expect(snakeCaseWords.filter((word) => !knownNames.includes(word))).toEqual([])
  })

  it('given the guide and the method, ask for a 256 px export, not a fixed scale', () => {
    for (const text of [DRAWING_GUIDE, DRAW_METHOD]) {
      expect(text).toContain('256 px')
      expect(text).not.toContain('scale of 8')
    }
  })

  it('given a realtime drawing, the guide asks to write every stage before the first stroke', () => {
    expect(DRAWING_GUIDE).toContain('newStage: true')
    expect(DRAWING_GUIDE).toContain('write all stages of the frame')
  })

  it('given a locked session, skips the sketch erase so the shared drawing stays', () => {
    for (const text of [DRAWING_GUIDE, DRAW_METHOD]) {
      expect(text).toContain('skip the sketch and its erase')
    }
  })
})

describe('createMcpServer', () => {
  it('lists the contract tool definitions plus get_drawing_guide to an MCP client', async () => {
    const server = createMcpServer(stubBridge({ id: 'a', ok: true, result: null }))
    const client = new Client({ name: 'test-client', version: '1.0.0' })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await server.connect(serverTransport)
    await client.connect(clientTransport)

    const { tools } = await client.listTools()

    expect(tools).toHaveLength(37)
    expect(tools.slice(0, 36)).toEqual(toolDefinitions())
    expect(tools[36]?.description).toContain('once per conversation')
    expect(tools[36]).toMatchObject({
      name: 'get_drawing_guide',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    })
    await client.close()
  })

  it('sends the drawing method as instructions, short enough for clients that cut them', async () => {
    const server = createMcpServer(stubBridge({ id: 'a', ok: true, result: null }))
    const client = new Client({ name: 'test-client', version: '1.0.0' })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await server.connect(serverTransport)
    await client.connect(clientTransport)

    expect(client.getInstructions()).toBe(DRAW_METHOD)
    expect(DRAW_METHOD).toContain('drawMode')
    expect(DRAW_METHOD).toContain('get_drawing_guide')
    expect(DRAW_METHOD).toContain('send them all in one apply_ops call')
    expect(DRAW_METHOD).toContain('newStage: true')
    expect(DRAW_METHOD).not.toContain('whole picture at once')
    expect(DRAW_METHOD).toContain('Export at most one more time')
    expect(DRAW_METHOD).toContain('once per conversation')
    expect(DRAW_METHOD.length).toBeLessThan(2048)
    await client.close()
  })

  it('lists the single draw prompt, returns its message and rejects other names', async () => {
    const server = createMcpServer(stubBridge({ id: 'a', ok: true, result: null }))
    const client = new Client({ name: 'test-client', version: '1.0.0' })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await server.connect(serverTransport)
    await client.connect(clientTransport)

    const { prompts } = await client.listPrompts()
    const { messages } = await client.getPrompt({ name: 'draw' })

    expect(client.getServerCapabilities()).toHaveProperty('prompts')
    expect(prompts).toEqual([{ name: 'draw', description: expect.any(String) }])
    expect(messages).toEqual([
      {
        role: 'user',
        content: { type: 'text', text: expect.stringContaining(DRAW_METHOD) },
      },
    ])
    await expect(client.getPrompt({ name: 'erase' })).rejects.toThrow('Unknown prompt: erase')
    await client.close()
  })
})
