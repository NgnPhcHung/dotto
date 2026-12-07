import type { BridgeResponse } from '@pixel-drawer/contract'
import { describe, expect, it, vi } from 'vitest'
import { createRelayBridge, type RelayFetch } from './relay-bridge.adapter.ts'

const TOKEN = '0123456789abcdef0123456789abcdef'
const REQUEST = { id: 'r1', tool: 'get_document_info' }
const RESPONSE: BridgeResponse = { id: 'r1', ok: true, result: { width: 32 } }

type Call = { url: string; init: RequestInit }

// Answers each fetch with the next queued response; when the queue is empty it waits for abort.
const fakeFetch = (responses: Array<Response>): { calls: Array<Call>; fetchImpl: RelayFetch } => {
  const calls: Array<Call> = []
  const fetchImpl: RelayFetch = (url, init) => {
    calls.push({ url, init })
    const next = responses.shift()

    if (next) return Promise.resolve(next)

    return new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () =>
        reject(new DOMException('aborted', 'AbortError')),
      )
    })
  }

  return { calls, fetchImpl }
}

const SECOND_REQUEST = { id: 'r2', tool: 'get_document_info' }
const SECOND_RESPONSE: BridgeResponse = { id: 'r2', ok: true, result: { width: 32 } }

/**
 * Polls get the queued responses, then wait for abort. Replies get `replyStatus` and their
 * bodies are kept, so the order of polls and replies does not matter.
 */
const routedFetch = (polls: Array<Response>, replyStatus = 200) => {
  const replies: Array<unknown> = []
  let waiting = 0
  const fetchImpl: RelayFetch = (url, init) => {
    if (url.startsWith('/api/relay/reply')) {
      if (replyStatus === 200) replies.push(JSON.parse(String(init.body)))

      return Promise.resolve(new Response(null, { status: replyStatus }))
    }
    const next = polls.shift()

    if (next) return Promise.resolve(next)

    waiting += 1

    return new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => {
        waiting -= 1
        reject(new DOMException('aborted', 'AbortError'))
      })
    })
  }

  return { replies, fetchImpl, openPolls: () => waiting }
}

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

// Lets every pending promise callback run, so a test can check that nothing was posted.
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve))

const waitForCalls = (calls: Array<Call>, count: number): Promise<void> =>
  vi.waitFor(() => expect(calls.length).toBeGreaterThanOrEqual(count))

describe('createRelayBridge', () => {
  it('a polled request: runs onMessage, posts the reply, then polls again', async () => {
    const { calls, fetchImpl } = fakeFetch([
      Response.json(REQUEST),
      new Response(null, { status: 204 }),
      new Response(null, { status: 204 }),
    ])
    const onMessage = vi.fn((_raw: unknown): BridgeResponse => RESPONSE)
    const bridge = createRelayBridge({ token: TOKEN, onMessage, fetchImpl })

    bridge.connect()
    expect(bridge.getStatus()).toBe('connecting')
    await waitForCalls(calls, 4)

    expect(bridge.getStatus()).toBe('connected')
    expect(onMessage).toHaveBeenCalledWith(REQUEST)
    expect(calls.map((call) => call.url)).toEqual([
      `/api/relay/poll?token=${TOKEN}`,
      `/api/relay/reply?token=${TOKEN}`,
      `/api/relay/poll?token=${TOKEN}`,
      `/api/relay/poll?token=${TOKEN}`,
    ])
    expect(JSON.parse(String(calls[1]?.init.body))).toEqual(RESPONSE)
    bridge.disconnect()
  })

  it('a failed poll: becomes error and stops polling', async () => {
    const { calls, fetchImpl } = fakeFetch([new Response('down', { status: 500 })])
    const bridge = createRelayBridge({ token: TOKEN, onMessage: () => RESPONSE, fetchImpl })

    bridge.connect()

    await vi.waitFor(() => expect(bridge.getStatus()).toBe('error'))
    expect(calls).toHaveLength(1)
  })

  it('disconnect: aborts the open poll and stays disconnected', async () => {
    const { calls, fetchImpl } = fakeFetch([])
    const bridge = createRelayBridge({ token: TOKEN, onMessage: () => RESPONSE, fetchImpl })
    const statuses: Array<string> = []
    bridge.subscribe((status) => statuses.push(status))

    bridge.connect()
    await waitForCalls(calls, 1)
    bridge.disconnect()
    await Promise.resolve()

    expect(calls[0]?.init.signal?.aborted).toBe(true)
    expect(statuses).toEqual(['connecting', 'disconnected'])
  })

  it('a reply that waits for the user: the next call is polled and answered meanwhile', async () => {
    const relay = routedFetch([Response.json(REQUEST), Response.json(SECOND_REQUEST)])
    const first = deferred()
    const onMessage = vi.fn((raw: unknown) =>
      raw !== null && typeof raw === 'object' && 'id' in raw && raw.id === 'r1'
        ? first.promise
        : Promise.resolve(SECOND_RESPONSE),
    )
    const bridge = createRelayBridge({ token: TOKEN, onMessage, fetchImpl: relay.fetchImpl })

    bridge.connect()
    await vi.waitFor(() => expect(relay.replies).toEqual([SECOND_RESPONSE]))
    first.resolve(RESPONSE)

    await vi.waitFor(() => expect(relay.replies).toEqual([SECOND_RESPONSE, RESPONSE]))
    expect(bridge.getStatus()).toBe('connected')
    bridge.disconnect()
  })

  it('a reply that is ready after a disconnect: is not posted', async () => {
    const relay = routedFetch([Response.json(REQUEST)])
    const first = deferred()
    const onMessage = vi.fn(() => first.promise)
    const bridge = createRelayBridge({ token: TOKEN, onMessage, fetchImpl: relay.fetchImpl })

    bridge.connect()
    await vi.waitFor(() => expect(onMessage).toHaveBeenCalled())
    bridge.disconnect()
    first.resolve(RESPONSE)
    await flush()

    expect(relay.replies).toEqual([])
    expect(bridge.getStatus()).toBe('disconnected')
  })

  it('a failed reply post: becomes error and stops polling', async () => {
    const relay = routedFetch([Response.json(REQUEST)], 500)
    const bridge = createRelayBridge({
      token: TOKEN,
      onMessage: () => RESPONSE,
      fetchImpl: relay.fetchImpl,
    })

    bridge.connect()

    await vi.waitFor(() => expect(bridge.getStatus()).toBe('error'))
    expect(relay.openPolls()).toBe(0)
  })

  it('an onMessage that rejects: becomes error and raises no unhandled rejection', async () => {
    const relay = routedFetch([Response.json(REQUEST)])
    const bridge = createRelayBridge({
      token: TOKEN,
      onMessage: () => Promise.reject(new Error('editor bug')),
      fetchImpl: relay.fetchImpl,
    })

    bridge.connect()

    await vi.waitFor(() => expect(bridge.getStatus()).toBe('error'))
    expect(relay.replies).toEqual([])
  })
})
