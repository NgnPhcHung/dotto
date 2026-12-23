import { BRIDGE_CLOSE_REPLACED, BridgeRequestSchema, type BridgeResponse } from '@dotto/contract'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { type Bridge, createBridge } from './bridge.ts'

const EDITOR_ORIGIN = 'http://localhost:5173'

let bridge: Bridge | undefined

afterEach(async () => {
  await bridge?.close()
  bridge = undefined
})

const startBridge = async (
  opts: { timeoutMs?: number; maxPayload?: number } = {},
): Promise<Bridge> => {
  bridge = await createBridge({ port: 0, allowedOrigins: [EDITOR_ORIGIN], ...opts })

  return bridge
}

const connectTab = (
  port: number,
  opts: { origin?: string | null; host?: string; hostname?: string } = {},
): Promise<{ socket: WebSocket; outcome: 'open' | 'refused'; detail: string }> => {
  const socket = new WebSocket(`ws://${opts.hostname ?? '127.0.0.1'}:${port}`, {
    ...(opts.origin === null ? {} : { origin: opts.origin ?? EDITOR_ORIGIN }),
    headers: { host: opts.host ?? `127.0.0.1:${port}` },
  })

  return new Promise((resolve) => {
    socket.once('open', () => resolve({ socket, outcome: 'open', detail: '' }))
    socket.once('error', (error) => resolve({ socket, outcome: 'refused', detail: error.message }))
  })
}

const nextClose = (socket: WebSocket): Promise<number> =>
  new Promise((resolve) => socket.once('close', (code) => resolve(code)))

describe('createBridge: upgrade checks', () => {
  it('given an Origin outside the allowlist, refuses the upgrade with 403', async () => {
    const { port } = await startBridge()

    const tab = await connectTab(port, { origin: 'https://evil.example' })

    expect(tab).toMatchObject({ outcome: 'refused', detail: expect.stringContaining('403') })
  })

  it.each([null, 'null'])('given Origin %s, refuses the upgrade with 403', async (origin) => {
    const { port } = await startBridge()

    const tab = await connectTab(port, { origin })

    expect(tab).toMatchObject({ outcome: 'refused', detail: expect.stringContaining('403') })
  })

  it('listens on 127.0.0.1 only, so ::1 is refused', async () => {
    const { port } = await startBridge()

    const tab = await connectTab(port, { hostname: '[::1]' })

    expect(tab).toMatchObject({
      outcome: 'refused',
      detail: expect.stringContaining('ECONNREFUSED'),
    })
  })

  it('given a Host that is not loopback (DNS rebinding), refuses the upgrade with 403', async () => {
    const { port } = await startBridge()

    const tab = await connectTab(port, { host: `evil.example:${port}` })

    expect(tab).toMatchObject({ outcome: 'refused', detail: expect.stringContaining('403') })
  })

  it('given a loopback Host on another port, refuses the upgrade with 403', async () => {
    const { port } = await startBridge()

    const tab = await connectTab(port, { host: `127.0.0.1:${port + 1}` })

    expect(tab.outcome).toBe('refused')
  })

  it('given an allowed Origin and a 127.0.0.1 or localhost Host, accepts the tab', async () => {
    const { port } = await startBridge()

    const byIp = await connectTab(port)
    const byName = await connectTab(port, { host: `localhost:${port}` })

    expect([byIp.outcome, byName.outcome]).toEqual(['open', 'open'])
  })
})

describe('createBridge: connection lifecycle', () => {
  it('given a second tab, closes the first with 4001 and fails its pending call', async () => {
    const started = await startBridge()
    const first = await connectTab(started.port)
    const firstClosed = nextClose(first.socket)
    const pendingCall = started.call('get_document_info', undefined)

    await connectTab(started.port)

    expect(await firstClosed).toBe(BRIDGE_CLOSE_REPLACED)
    expect(await pendingCall).toMatchObject({
      ok: false,
      errors: [{ message: expect.stringContaining('replaced') }],
    })
  })

  it('given a tab that closes during a pending call, fails the call at once', async () => {
    const started = await startBridge({ timeoutMs: 5000 })
    const tab = await connectTab(started.port)
    const pendingCall = started.call('get_document_info', undefined)

    tab.socket.close()

    expect(await pendingCall).toMatchObject({
      ok: false,
      errors: [{ message: expect.stringContaining('disconnected') }],
    })
  })

  it('given no tab, resolves the "not connected" error', async () => {
    const started = await startBridge()

    const response = await started.call('get_document_info', undefined)

    expect(response).toMatchObject({
      ok: false,
      errors: [
        {
          path: '',
          message: 'No editor tab is connected. Open Dotto and click "Connect AI".',
        },
      ],
    })
  })

  it('given a tab that never answers, resolves a timeout error', async () => {
    const started = await startBridge({ timeoutMs: 50 })
    await connectTab(started.port)

    const response = await started.call('get_document_info', undefined)

    expect(response).toMatchObject({
      ok: false,
      errors: [{ path: '', message: expect.stringContaining('did not answer') }],
    })
  })

  it('given no timeoutMs, waits 20 s for the tab before the timeout error', async () => {
    const started = await startBridge()
    await connectTab(started.port)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let response: BridgeResponse | undefined
    void started.call('get_document_info', undefined).then((r) => {
      response = r
    })

    await vi.advanceTimersByTimeAsync(19_999)
    const beforeLimit = response
    await vi.advanceTimersByTimeAsync(1)
    vi.useRealTimers()

    expect(beforeLimit).toBeUndefined()
    expect(response).toMatchObject({
      ok: false,
      errors: [{ message: 'The editor tab did not answer within 20000 ms.' }],
    })
  })

  it('given no timeoutMs, waits 50 s for a confirm tool so the 45 s dialog answers first', async () => {
    const started = await startBridge()
    await connectTab(started.port)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let response: BridgeResponse | undefined
    void started.call('new_document', { width: 32, height: 32 }).then((r) => {
      response = r
    })

    await vi.advanceTimersByTimeAsync(20_000)
    const afterDefaultLimit = response
    await vi.advanceTimersByTimeAsync(29_999)
    const beforeLimit = response
    await vi.advanceTimersByTimeAsync(1)
    vi.useRealTimers()

    expect(afterDefaultLimit).toBeUndefined()
    expect(beforeLimit).toBeUndefined()
    expect(response).toMatchObject({
      ok: false,
      errors: [{ message: 'The editor tab did not answer within 50000 ms.' }],
    })
  })

  it('given a message larger than maxPayload, closes the tab with 1009', async () => {
    const started = await startBridge({ maxPayload: 1024 })
    const tab = await connectTab(started.port)
    const closed = nextClose(tab.socket)

    tab.socket.send('x'.repeat(2048))

    expect(await closed).toBe(1009)
  })
})

describe('createBridge: relaying calls', () => {
  it('given a tab that answers, returns its response to the caller', async () => {
    const started = await startBridge()
    const tab = await connectTab(started.port)
    tab.socket.on('message', (data) => {
      const request = BridgeRequestSchema.parse(JSON.parse(String(data)))
      tab.socket.send(JSON.stringify({ id: request.id, ok: true, result: { applied: 1 } }))
    })

    const response = await started.call('apply_ops', { ops: [] })

    expect(response).toMatchObject({ ok: true, result: { applied: 1 } })
  })

  it('given invalid JSON and unknown ids first, ignores them and keeps waiting', async () => {
    const started = await startBridge()
    const tab = await connectTab(started.port)
    tab.socket.on('message', (data) => {
      const request = BridgeRequestSchema.parse(JSON.parse(String(data)))
      tab.socket.send('{not json')
      tab.socket.send(JSON.stringify({ id: 'other-id', ok: true, result: 'wrong' }))
      tab.socket.send(JSON.stringify({ id: request.id, ok: true, extra: 1 }))
      tab.socket.send(JSON.stringify({ id: request.id, ok: true, result: 'right' }))
    })

    const response = await started.call('get_document_info', undefined)

    expect(response).toMatchObject({ ok: true, result: 'right' })
  })

  it('sends each call with a unique id', async () => {
    const started = await startBridge()
    const tab = await connectTab(started.port)
    const seenIds: Array<string> = []
    tab.socket.on('message', (data) => {
      const request = BridgeRequestSchema.parse(JSON.parse(String(data)))
      seenIds.push(request.id)
      tab.socket.send(JSON.stringify({ id: request.id, ok: true, result: null }))
    })

    await Promise.all([
      started.call('get_document_info', undefined),
      started.call('get_document_info', undefined),
    ])

    expect(new Set(seenIds).size).toBe(2)
  })
})
