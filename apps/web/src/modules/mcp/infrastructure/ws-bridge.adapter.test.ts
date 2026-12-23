import { BRIDGE_CLOSE_REPLACED, type BridgeResponse } from '@dotto/contract'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { type BridgeStatus, createWsBridge } from './ws-bridge.adapter.ts'

const BRIDGE_URL = 'ws://127.0.0.1:7357'
const RESPONSE: BridgeResponse = { id: 'r1', ok: true, result: { applied: 1 } }
const REQUEST = { id: 'r1', tool: 'new_document', args: { width: 16, height: 16 } }

const deferred = (): {
  promise: Promise<BridgeResponse>
  resolve: (value: BridgeResponse) => void
} => {
  let resolve: (value: BridgeResponse) => void = () => undefined
  const promise = new Promise<BridgeResponse>((done) => {
    resolve = done
  })

  return { promise, resolve }
}

// Lets every pending promise callback run, so a test can check that nothing was sent.
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve))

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

const DROPPED = 1006

// Drops the newest socket and returns how long the bridge waits before it opens the next one.
const dropAndMeasureRetry = (): number => {
  sockets.at(-1)?.closeFromServer(DROPPED)
  const droppedAt = Date.now()
  vi.advanceTimersToNextTimer()

  return Date.now() - droppedAt
}

afterEach(() => {
  vi.useRealTimers()
})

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

  it('a first connect that never opens: becomes disconnected with no retry, and connect opens a new socket', () => {
    vi.useFakeTimers()
    const { bridge, socket } = setup()

    socket.closeFromServer(DROPPED)
    vi.advanceTimersByTime(60_000)
    const statusAfterWait = bridge.getStatus()
    const socketsAfterWait = sockets.length
    bridge.connect()

    expect([statusAfterWait, socketsAfterWait]).toEqual(['disconnected', 1])

    expect(sockets).toHaveLength(2)
    expect(bridge.getStatus()).toBe('connecting')
  })

  it('an error then a close before it opened: becomes error with no retry', () => {
    vi.useFakeTimers()
    const { bridge, socket } = setup()

    socket.fail()
    socket.closeFromServer(DROPPED)
    vi.advanceTimersByTime(60_000)

    expect(bridge.getStatus()).toBe('error')
    expect(sockets).toHaveLength(1)
  })

  it('a drop after it opened: goes connecting and opens a new socket after 1, 2, 4 ... 30 s', () => {
    vi.useFakeTimers()
    const { bridge, socket, statuses } = setup()
    socket.open()

    const waits = Array.from({ length: 7 }, dropAndMeasureRetry)

    expect(waits).toEqual([1000, 2000, 4000, 8000, 16_000, 30_000, 30_000])
    expect(sockets).toHaveLength(8)
    expect(sockets.every((next) => next.url === BRIDGE_URL)).toBe(true)
    expect(bridge.getStatus()).toBe('connecting')
    expect(statuses).toEqual(['connecting', 'connected', 'connecting'])
  })

  it('a new socket that opens: is connected, answers calls, and the next drop waits 1 s again', async () => {
    vi.useFakeTimers()
    const { bridge, socket, onMessage } = setup()
    socket.open()
    dropAndMeasureRetry()
    dropAndMeasureRetry()
    const reopened = sockets[2]

    reopened?.open()
    reopened?.receive(JSON.stringify(REQUEST))
    await vi.advanceTimersByTimeAsync(0)

    expect(bridge.getStatus()).toBe('connected')
    expect(onMessage).toHaveBeenCalledWith(REQUEST)
    expect(reopened?.sent.map((text) => JSON.parse(text))).toEqual([RESPONSE])
    expect(dropAndMeasureRetry()).toBe(1000)
  })

  it('a reply ready after a drop: is not sent on the new socket', async () => {
    vi.useFakeTimers()
    sockets.length = 0
    const reply = deferred()
    const bridge = createWsBridge({
      url: BRIDGE_URL,
      onMessage: () => reply.promise,
      WebSocketImpl: FakeSocket,
    })
    bridge.connect()
    sockets[0]?.open()
    sockets[0]?.receive(JSON.stringify(REQUEST))

    dropAndMeasureRetry()
    sockets[1]?.open()
    reply.resolve(RESPONSE)
    await vi.advanceTimersByTimeAsync(0)

    expect(sockets.map((next) => next.sent)).toEqual([[], []])
  })

  it('a new socket the browser refuses: is tried again with the next wait', () => {
    vi.useFakeTimers()
    let isRefused = false
    class RefusingSocket extends FakeSocket {
      constructor(url: string) {
        super(url)
        if (isRefused) throw new Error('blocked')
      }
    }
    sockets.length = 0
    const bridge = createWsBridge({
      url: BRIDGE_URL,
      onMessage: () => RESPONSE,
      WebSocketImpl: RefusingSocket,
    })
    bridge.connect()
    sockets[0]?.open()
    isRefused = true

    const firstWait = dropAndMeasureRetry()
    isRefused = false
    vi.advanceTimersToNextTimer()

    expect(firstWait).toBe(1000)
    expect(sockets).toHaveLength(3)
    expect(bridge.getStatus()).toBe('connecting')
  })

  it('close with code 4001 after a drop and reconnect: becomes replaced and never reconnects', () => {
    vi.useFakeTimers()
    const { bridge, socket } = setup()
    socket.open()
    dropAndMeasureRetry()
    sockets[1]?.open()

    sockets[1]?.closeFromServer(BRIDGE_CLOSE_REPLACED)
    vi.advanceTimersByTime(60_000)

    expect(bridge.getStatus()).toBe('replaced')
    expect(sockets).toHaveLength(2)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('disconnect while it waits to reconnect: stops the retry, no socket opens after it', () => {
    vi.useFakeTimers()
    const { bridge, socket, statuses } = setup()
    socket.open()
    socket.closeFromServer(DROPPED)

    bridge.disconnect()
    vi.advanceTimersByTime(60_000)

    expect(sockets).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(0)
    expect(statuses).toEqual(['connecting', 'connected', 'connecting', 'disconnected'])
  })

  it('a valid request: sends the onMessage result back as JSON', async () => {
    const { onMessage, socket } = setup()
    socket.open()
    const request = { id: 'r1', tool: 'apply_ops', args: { ops: [] } }

    socket.receive(JSON.stringify(request))

    expect(onMessage).toHaveBeenCalledWith(request)
    await vi.waitFor(() => expect(socket.sent.map((text) => JSON.parse(text))).toEqual([RESPONSE]))
  })

  it('a reply that waits for the user: is sent once it is ready', async () => {
    sockets.length = 0
    const reply = deferred()
    const bridge = createWsBridge({
      url: BRIDGE_URL,
      onMessage: () => reply.promise,
      WebSocketImpl: FakeSocket,
    })
    bridge.connect()
    const socket = sockets[0]
    socket?.open()

    socket?.receive(JSON.stringify(REQUEST))
    await flush()
    const sentBefore = socket?.sent.length
    reply.resolve(RESPONSE)
    await flush()

    expect(sentBefore).toBe(0)
    expect(socket?.sent.map((text) => JSON.parse(text))).toEqual([RESPONSE])
  })

  it('a reply that is ready after a disconnect: is not sent, also not on a new socket', async () => {
    sockets.length = 0
    const reply = deferred()
    const bridge = createWsBridge({
      url: BRIDGE_URL,
      onMessage: () => reply.promise,
      WebSocketImpl: FakeSocket,
    })
    bridge.connect()
    sockets[0]?.open()
    sockets[0]?.receive(JSON.stringify(REQUEST))

    bridge.disconnect()
    bridge.connect()
    sockets[1]?.open()
    reply.resolve(RESPONSE)
    await flush()

    expect(sockets.map((socket) => socket.sent)).toEqual([[], []])
  })

  it('an onMessage that rejects: sends nothing and raises no unhandled rejection', async () => {
    sockets.length = 0
    const bridge = createWsBridge({
      url: BRIDGE_URL,
      onMessage: () => Promise.reject(new Error('editor bug')),
      WebSocketImpl: FakeSocket,
    })
    bridge.connect()
    sockets[0]?.open()

    sockets[0]?.receive(JSON.stringify(REQUEST))
    await flush()

    expect(sockets[0]?.sent).toEqual([])
    expect(bridge.getStatus()).toBe('connected')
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
