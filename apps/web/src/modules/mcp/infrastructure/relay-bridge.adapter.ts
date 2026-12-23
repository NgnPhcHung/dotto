import type { BridgeResponse } from '@dotto/contract'
import type { BridgeStatus, WsBridge } from './ws-bridge.adapter.ts'

export type RelayFetch = (input: string, init: RequestInit) => Promise<Response>

export type RelayBridgeOptions = {
  token: string
  onMessage(raw: unknown): BridgeResponse | Promise<BridgeResponse>
  fetchImpl?: RelayFetch
}

const TOKEN_STORAGE_KEY = 'dotto.relay-token'
const TOKEN_PATTERN = /^[0-9a-f]{32}$/
const TOKEN_BYTES = 16
const NO_CONTENT = 204
const FIRST_RETRY_MS = 1000
const MAX_RETRY_MS = 30_000
const REPLY_RETRIES = 3

// -- Token --

const createRelayToken = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(TOKEN_BYTES)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')

/** One token per browser, so the user adds the claude.ai connector only once. */
export const loadRelayToken = (): string => {
  try {
    const saved = localStorage.getItem(TOKEN_STORAGE_KEY)

    if (saved !== null && TOKEN_PATTERN.test(saved)) return saved

    const token = createRelayToken()
    localStorage.setItem(TOKEN_STORAGE_KEY, token)

    return token
  } catch {
    // Storage is blocked by the browser: the link then works for this page load only.
    return createRelayToken()
  }
}

// -- Retry --

const nextRetryMs = (ms: number): number => Math.min(ms * 2, MAX_RETRY_MS)

// Resolves after `ms`, or at once when the session is aborted, so a disconnect leaves no timer.
const waitOrAbort = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) {
      resolve()
      return
    }
    const done = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal.addEventListener('abort', done)
  })

const tryPost = (post: () => Promise<Response>): Promise<boolean> =>
  post().then(
    (response) => response.ok,
    () => false,
  )

// -- Bridge --

/** Same contract as the ws bridge, over the hosted relay: long poll for a call, post the reply. */
export const createRelayBridge = ({
  token,
  onMessage,
  fetchImpl = (input, init) => fetch(input, init),
}: RelayBridgeOptions): WsBridge => {
  const listeners = new Set<(status: BridgeStatus) => void>()
  let status: BridgeStatus = 'disconnected'
  let session: AbortController | null = null

  const setStatus = (next: BridgeStatus): void => {
    if (next === status) return
    status = next
    for (const listener of listeners) listener(status)
  }

  // A disconnect aborts the fetch on purpose; only a live session turns a failure into 'error'.
  const fail = (current: AbortController): void => {
    if (session !== current) return
    session = null
    current.abort()
    setStatus('error')
  }

  // A lost reply is dropped after the retries: the server times the call out and tells the AI.
  const postReply = async (current: AbortController, body: string): Promise<void> => {
    const post = (): Promise<Response> =>
      fetchImpl(`/api/relay/reply?token=${token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        signal: current.signal,
      })
    let retryMs = FIRST_RETRY_MS

    for (let attempt = 0; attempt <= REPLY_RETRIES; attempt += 1) {
      if (attempt > 0) {
        await waitOrAbort(retryMs, current.signal)
        retryMs = nextRetryMs(retryMs)
      }
      if (session !== current) return

      if (await tryPost(post)) {
        if (session === current) setStatus('connected')
        return
      }
    }
  }

  const sendReply = async (current: AbortController, raw: unknown): Promise<void> => {
    const response = await onMessage(raw)

    // The session ended while the reply waited (new_document): the server already timed it out.
    if (session !== current) return

    await postReply(current, JSON.stringify(response))
  }

  const pollOnce = async (current: AbortController): Promise<void> => {
    const { signal } = current
    const poll = await fetchImpl(`/api/relay/poll?token=${token}`, { signal, cache: 'no-store' })

    if (poll.status === NO_CONTENT) return

    if (!poll.ok) throw new Error(`Relay poll failed with ${poll.status}`)

    const raw: unknown = await poll.json().catch(() => undefined)

    if (raw === undefined) return

    // Not awaited: while one reply waits for the user, the next call is polled and answered.
    sendReply(current, raw).catch(() => fail(current))
  }

  // Before the link has worked once, a failure keeps today's error; after that it retries without limit.
  const run = async (current: AbortController): Promise<void> => {
    let hasWorked = false
    let retryMs = FIRST_RETRY_MS

    while (!current.signal.aborted) {
      try {
        await pollOnce(current)
        hasWorked = true
        retryMs = FIRST_RETRY_MS
      } catch {
        if (current.signal.aborted) return
        if (!hasWorked) {
          fail(current)
          return
        }
        setStatus('connecting')
        await waitOrAbort(retryMs, current.signal)
        retryMs = nextRetryMs(retryMs)
      }
    }
  }

  // Stays 'connecting' until the first real call is answered: an empty poll proves no AI is attached.
  const connect = (): void => {
    if (session) return
    const current = new AbortController()
    session = current
    setStatus('connecting')
    void run(current)
  }

  const disconnect = (): void => {
    session?.abort()
    session = null
    setStatus('disconnected')
  }

  return {
    connect,
    disconnect,
    getStatus: () => status,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
