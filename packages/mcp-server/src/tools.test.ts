import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { type BridgeResponse, type ToolName, toolDefinitions } from '@pixel-drawer/contract'
import { describe, expect, it, vi } from 'vitest'
import { createMcpServer, handleCallTool } from './tools.ts'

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

describe('createMcpServer', () => {
  it('lists the contract tool definitions to an MCP client', async () => {
    const server = createMcpServer(stubBridge({ id: 'a', ok: true, result: null }))
    const client = new Client({ name: 'test-client', version: '1.0.0' })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await server.connect(serverTransport)
    await client.connect(clientTransport)

    const { tools } = await client.listTools()

    expect(tools).toEqual(toolDefinitions())
    await client.close()
  })
})
