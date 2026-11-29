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
})
