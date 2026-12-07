import type { BridgeResponse } from '@pixel-drawer/contract'
import type { BridgeStatus, WsBridge } from './ws-bridge.adapter.ts'

export type RelayFetch = (input: string, init: RequestInit) => Promise<Response>

export type RelayBridgeOptions = {
  token: string
  onMessage(raw: unknown): BridgeResponse | Promise<BridgeResponse>
  fetchImpl?: RelayFetch
}

const TOKEN_STORAGE_KEY = 'pixel-drawer.relay-token'
const TOKEN_PATTERN = /^[0-9a-f]{32}$/
const TOKEN_BYTES = 16
const NO_CONTENT = 204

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

  const sendReply = async (current: AbortController, raw: unknown): Promise<void> => {
    const response = await onMessage(raw)

    // The session ended while the reply waited (new_document): the server already timed it out.
    if (session !== current) return

    const reply = await fetchImpl(`/api/relay/reply?token=${token}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(response),
      signal: current.signal,
    })

    if (!reply.ok) throw new Error(`Relay reply failed with ${reply.status}`)

    if (session === current) setStatus('connected')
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

  const run = async (current: AbortController): Promise<void> => {
    try {
      while (!current.signal.aborted) await pollOnce(current)
    } catch {
      fail(current)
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
