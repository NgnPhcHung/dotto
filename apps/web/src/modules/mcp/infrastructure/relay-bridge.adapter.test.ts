import type { BridgeResponse } from '@dotto/contract'
import { afterEach, describe, expect, it, vi } from 'vitest'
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
 * Polls get the queued answers (an Error is a network failure), then wait for abort. The first
 * `failedReplies` replies get `failedReplyStatus`; the bodies of the others are kept, so the order
 * of polls and replies does not matter. The times of each poll and reply are kept for the backoff
 * checks.
 */
const routedFetch = (
  polls: Array<Response | Error>,
  failedReplies = 0,
  failedReplyStatus = 502,
) => {
  const replies: Array<unknown> = []
  const pollTimes: Array<number> = []
  const replyTimes: Array<number> = []
  const replySignals: Array<AbortSignal | null | undefined> = []
  let replyFailuresLeft = failedReplies
  let waiting = 0
  const fetchImpl: RelayFetch = (url, init) => {
    if (url.startsWith('/api/relay/reply')) {
      replyTimes.push(Date.now())
      replySignals.push(init.signal)

      if (replyFailuresLeft > 0) {
        replyFailuresLeft -= 1

        return Promise.resolve(new Response(null, { status: failedReplyStatus }))
      }
      replies.push(JSON.parse(String(init.body)))

      return Promise.resolve(new Response(null, { status: 200 }))
    }
    pollTimes.push(Date.now())
    const next = polls.shift()

    if (next instanceof Error) return Promise.reject(next)

    if (next) return Promise.resolve(next)

    waiting += 1

    return new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => {
        waiting -= 1
        reject(new DOMException('aborted', 'AbortError'))
      })
    })
  }

  return { replies, pollTimes, replyTimes, replySignals, fetchImpl, openPolls: () => waiting }
}

const gapsOf = (times: ReadonlyArray<number>): Array<number> =>
  times.slice(1).map((time, index) => time - (times[index] ?? time))

const empty = (): Response => new Response(null, { status: 204 })
const serverError = (): Response => new Response('down', { status: 500 })

afterEach(() => {
  vi.useRealTimers()
})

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

  it.each([
    { failure: 'a 500', answer: serverError() },
    { failure: 'a network error', answer: new TypeError('Failed to fetch') },
  ])('$failure before any poll worked: becomes error and never polls again', async ({ answer }) => {
    vi.useFakeTimers()
    const relay = routedFetch([answer])
    const bridge = createRelayBridge({
      token: TOKEN,
      onMessage: () => RESPONSE,
      fetchImpl: relay.fetchImpl,
    })

    bridge.connect()
    await vi.advanceTimersByTimeAsync(60_000)

    expect(bridge.getStatus()).toBe('error')
    expect(relay.pollTimes).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('failed polls after one worked: stays connecting and polls again after 1, 2, 4 ... 30 s', async () => {
    vi.useFakeTimers()
    const relay = routedFetch([
      empty(),
      serverError(),
      serverError(),
      serverError(),
      serverError(),
      serverError(),
      new TypeError('Failed to fetch'),
      serverError(),
    ])
    const bridge = createRelayBridge({
      token: TOKEN,
      onMessage: () => RESPONSE,
      fetchImpl: relay.fetchImpl,
    })
    const statuses: Array<string> = []
    bridge.subscribe((status) => statuses.push(status))

    bridge.connect()
    await vi.advanceTimersByTimeAsync(100_000)

    expect(gapsOf(relay.pollTimes)).toEqual([0, 1000, 2000, 4000, 8000, 16_000, 30_000, 30_000])
    expect(relay.openPolls()).toBe(1)
    expect(statuses).toEqual(['connecting'])
    bridge.disconnect()
  })

  it('a poll that works again: the call is answered and the next wait starts again at 1 s', async () => {
    vi.useFakeTimers()
    const relay = routedFetch([
      empty(),
      serverError(),
      serverError(),
      Response.json(REQUEST),
      empty(),
      serverError(),
    ])
    const bridge = createRelayBridge({
      token: TOKEN,
      onMessage: () => RESPONSE,
      fetchImpl: relay.fetchImpl,
    })
    const statuses: Array<string> = []
    bridge.subscribe((status) => statuses.push(status))

    bridge.connect()
    await vi.advanceTimersByTimeAsync(10_000)

    expect(gapsOf(relay.pollTimes)).toEqual([0, 1000, 2000, 0, 0, 1000])
    expect(relay.replies).toEqual([RESPONSE])
    expect(statuses).toContain('connected')
    expect(bridge.getStatus()).toBe('connecting')
    bridge.disconnect()
  })

  it('disconnect while it waits to poll again: no poll and no timer after it', async () => {
    vi.useFakeTimers()
    const relay = routedFetch([empty(), serverError()])
    const bridge = createRelayBridge({
      token: TOKEN,
      onMessage: () => RESPONSE,
      fetchImpl: relay.fetchImpl,
    })
    bridge.connect()
    await vi.advanceTimersByTimeAsync(500)

    bridge.disconnect()
    await vi.advanceTimersByTimeAsync(60_000)

    expect(relay.pollTimes).toHaveLength(2)
    expect(vi.getTimerCount()).toBe(0)
    expect(bridge.getStatus()).toBe('disconnected')
  })

  it('a reply that waits for the user across failed polls: is posted on the same session', async () => {
    vi.useFakeTimers()
    const relay = routedFetch([Response.json(REQUEST), serverError(), serverError()])
    const reply = deferred()
    const bridge = createRelayBridge({
      token: TOKEN,
      onMessage: () => reply.promise,
      fetchImpl: relay.fetchImpl,
    })
    bridge.connect()
    await vi.advanceTimersByTimeAsync(5000)

    reply.resolve(RESPONSE)
    await vi.advanceTimersByTimeAsync(0)

    expect(relay.replies).toEqual([RESPONSE])
    expect(relay.replySignals.map((signal) => signal?.aborted)).toEqual([false])
    expect(bridge.getStatus()).toBe('connected')
    bridge.disconnect()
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

  it.each([1, 2, 3])(
    'a reply post that fails %i times: is retried after 1, 2, 4 s, arrives and goes connected',
    async (failedReplies) => {
      vi.useFakeTimers()
      const relay = routedFetch([Response.json(REQUEST)], failedReplies)
      const bridge = createRelayBridge({
        token: TOKEN,
        onMessage: () => RESPONSE,
        fetchImpl: relay.fetchImpl,
      })
      const statuses: Array<string> = []
      bridge.subscribe((status) => statuses.push(status))

      bridge.connect()
      await vi.advanceTimersByTimeAsync(60_000)

      expect(gapsOf(relay.replyTimes)).toEqual([1000, 2000, 4000].slice(0, failedReplies))
      expect(relay.replies).toEqual([RESPONSE])
      expect(statuses).toEqual(['connecting', 'connected'])
      expect(relay.openPolls()).toBe(1)
      bridge.disconnect()
    },
  )

  it('a reply post that fails 4 times: is dropped, polling goes on and the status is never error', async () => {
    vi.useFakeTimers()
    const relay = routedFetch([Response.json(REQUEST)], 4)
    const bridge = createRelayBridge({
      token: TOKEN,
      onMessage: () => RESPONSE,
      fetchImpl: relay.fetchImpl,
    })
    const statuses: Array<string> = []
    bridge.subscribe((status) => statuses.push(status))

    bridge.connect()
    await vi.advanceTimersByTimeAsync(60_000)

    expect(gapsOf(relay.replyTimes)).toEqual([1000, 2000, 4000])
    expect(relay.replies).toEqual([])
    expect(statuses).toEqual(['connecting'])
    expect(relay.openPolls()).toBe(1)
    expect(vi.getTimerCount()).toBe(0)
    bridge.disconnect()
  })

  it('a reply post refused with 400: is posted once, dropped, and polling goes on', async () => {
    vi.useFakeTimers()
    const relay = routedFetch([Response.json(REQUEST)], 1, 400)
    const bridge = createRelayBridge({
      token: TOKEN,
      onMessage: () => RESPONSE,
      fetchImpl: relay.fetchImpl,
    })
    const statuses: Array<string> = []
    bridge.subscribe((status) => statuses.push(status))

    bridge.connect()
    await vi.advanceTimersByTimeAsync(60_000)

    expect(relay.replyTimes).toHaveLength(1)
    expect(relay.replies).toEqual([])
    expect(statuses).toEqual(['connecting'])
    expect(relay.openPolls()).toBe(1)
    bridge.disconnect()
  })

  it('disconnect while a reply waits to be retried: no reply and no timer after it', async () => {
    vi.useFakeTimers()
    const relay = routedFetch([Response.json(REQUEST)], 4)
    const bridge = createRelayBridge({
      token: TOKEN,
      onMessage: () => RESPONSE,
      fetchImpl: relay.fetchImpl,
    })
    bridge.connect()
    await vi.advanceTimersByTimeAsync(500)

    bridge.disconnect()
    await vi.advanceTimersByTimeAsync(60_000)

    expect(relay.replyTimes).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(0)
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
