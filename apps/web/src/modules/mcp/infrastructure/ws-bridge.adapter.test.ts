import { BRIDGE_CLOSE_REPLACED, type BridgeResponse } from '@pixel-drawer/contract'
import { describe, expect, it, vi } from 'vitest'
import { type BridgeStatus, createWsBridge } from './ws-bridge.adapter.ts'

const BRIDGE_URL = 'ws://127.0.0.1:7357'
const RESPONSE: BridgeResponse = { id: 'r1', ok: true, result: { applied: 1 } }

// Every FakeSocket the bridge creates, in order; reset by each test.
const sockets: Array<FakeSocket> = []

class FakeSocket {
  onopen: ((event: Event) => void) | null = null
  onclose: ((event: CloseEvent) => void) | null = null
  onerror: ((event: Event) => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  readonly sent: Array<string> = []
  closedWith: number | undefined

  constructor(readonly url: string) {
    sockets.push(this)
  }

  send(data: string): void {
    this.sent.push(data)
  }

  close(code?: number): void {
    this.closedWith = code
  }

  open(): void {
    this.onopen?.(new Event('open'))
  }

  receive(data: unknown): void {
    this.onmessage?.(new MessageEvent('message', { data }))
  }

  fail(): void {
    this.onerror?.(new Event('error'))
  }

  closeFromServer(code: number): void {
    this.onclose?.(new CloseEvent('close', { code }))
  }
}

const setup = () => {
  sockets.length = 0
  const onMessage = vi.fn((_raw: unknown): BridgeResponse => RESPONSE)
  const bridge = createWsBridge({ url: BRIDGE_URL, onMessage, WebSocketImpl: FakeSocket })
  const statuses: Array<BridgeStatus> = []
  bridge.subscribe((status) => statuses.push(status))
  bridge.connect()
  const socket = sockets[0]
  if (!socket) throw new Error('no socket was created')

  return { bridge, onMessage, socket, statuses }
}

describe('createWsBridge', () => {
  it('starts disconnected and opens no socket before connect', () => {
    sockets.length = 0

    const bridge = createWsBridge({
      url: BRIDGE_URL,
      onMessage: () => RESPONSE,
      WebSocketImpl: FakeSocket,
    })

    expect(bridge.getStatus()).toBe('disconnected')
    expect(sockets).toHaveLength(0)
  })

  it('connect then open: goes connecting, then connected, on the given url', () => {
    const { bridge, socket, statuses } = setup()

    socket.open()

    expect(socket.url).toBe(BRIDGE_URL)
    expect(statuses).toEqual(['connecting', 'connected'])
    expect(bridge.getStatus()).toBe('connected')
  })

  it('connect while connecting or connected: opens no second socket', () => {
    const { bridge, socket } = setup()

    bridge.connect()
    socket.open()
    bridge.connect()

    expect(sockets).toHaveLength(1)
  })

  it('close with code 4001: becomes replaced', () => {
    const { bridge, socket } = setup()
    socket.open()

    socket.closeFromServer(BRIDGE_CLOSE_REPLACED)

    expect(bridge.getStatus()).toBe('replaced')
  })

  it('a plain close: becomes disconnected, and connect opens a new socket', () => {
    const { bridge, socket } = setup()
    socket.open()

    socket.closeFromServer(1006)
    bridge.connect()

    expect(sockets).toHaveLength(2)
    expect(bridge.getStatus()).toBe('connecting')
  })

  it('an error then a close: becomes error', () => {
    const { bridge, socket } = setup()

    socket.fail()
    socket.closeFromServer(1006)

    expect(bridge.getStatus()).toBe('error')
  })

  it('a valid request: sends the onMessage result back as JSON', () => {
    const { onMessage, socket } = setup()
    socket.open()
    const request = { id: 'r1', tool: 'apply_ops', args: { ops: [] } }

    socket.receive(JSON.stringify(request))

    expect(onMessage).toHaveBeenCalledWith(request)
    expect(socket.sent.map((text) => JSON.parse(text))).toEqual([RESPONSE])
  })

  it('a non-JSON, binary or oversized message: is ignored and nothing is sent', () => {
    const { onMessage, socket } = setup()
    socket.open()

    socket.receive('{not json')
    socket.receive(new ArrayBuffer(4))
    socket.receive(JSON.stringify({ id: 'r1', pad: 'x'.repeat(2 * 1024 * 1024) }))

    expect(onMessage).not.toHaveBeenCalled()
    expect(socket.sent).toEqual([])
  })

  it('disconnect: closes the socket with 1000 and later events change nothing', () => {
    const { bridge, socket, statuses } = setup()
    socket.open()

    bridge.disconnect()
    socket.closeFromServer(BRIDGE_CLOSE_REPLACED)

    expect(socket.closedWith).toBe(1000)
    expect(bridge.getStatus()).toBe('disconnected')
    expect(statuses).toEqual(['connecting', 'connected', 'disconnected'])
  })

  it('unsubscribe: the listener gets no more updates', () => {
    sockets.length = 0
    const bridge = createWsBridge({
      url: BRIDGE_URL,
      onMessage: () => RESPONSE,
      WebSocketImpl: FakeSocket,
    })
    const listener = vi.fn()
    const unsubscribe = bridge.subscribe(listener)

    unsubscribe()
    bridge.connect()

    expect(listener).not.toHaveBeenCalled()
  })

  it('a socket constructor that throws: becomes error', () => {
    class ThrowingSocket extends FakeSocket {
      constructor(url: string) {
        super(url)
        throw new Error('blocked')
      }
    }
    const bridge = createWsBridge({
      url: BRIDGE_URL,
      onMessage: () => RESPONSE,
      WebSocketImpl: ThrowingSocket,
    })

    bridge.connect()

    expect(bridge.getStatus()).toBe('error')
  })
})
