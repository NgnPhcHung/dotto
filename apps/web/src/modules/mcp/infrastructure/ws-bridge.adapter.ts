import { BRIDGE_CLOSE_REPLACED, type BridgeResponse } from '@dotto/contract'

export type BridgeStatus = 'disconnected' | 'connecting' | 'connected' | 'replaced' | 'error'

/** The part of the browser `WebSocket` the bridge uses; the real `WebSocket` class fits it. */
export type BridgeSocket = {
  onopen: ((event: Event) => void) | null
  onclose: ((event: CloseEvent) => void) | null
  onerror: ((event: Event) => void) | null
  onmessage: ((event: MessageEvent) => void) | null
  send(data: string): void
  close(code?: number): void
}

export type BridgeSocketConstructor = new (url: string) => BridgeSocket

export type WsBridgeOptions = {
  url: string
  onMessage(raw: unknown): BridgeResponse | Promise<BridgeResponse>
  WebSocketImpl?: BridgeSocketConstructor
}

export type WsBridge = {
  connect(): void
  disconnect(): void
  getStatus(): BridgeStatus
  subscribe(listener: (status: BridgeStatus) => void): () => void
}

// Same cap as the companion server's maxPayload. Counted in UTF-16 units, so it is a loose upper bound.
const MAX_MESSAGE_LENGTH = 2 * 1024 * 1024
const NORMAL_CLOSE = 1000
export const FIRST_RETRY_MS = 1000
const MAX_RETRY_MS = 30_000

/** Backoff shared by both bridges: doubles each time, up to 30 s. */
export const nextRetryMs = (ms: number): number => Math.min(ms * 2, MAX_RETRY_MS)

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    // Not JSON: the caller ignores the message.
    return undefined
  }
}

const readMessage = (data: unknown): unknown => {
  const isAcceptedText = typeof data === 'string' && data.length <= MAX_MESSAGE_LENGTH

  return isAcceptedText ? parseJson(data) : undefined
}

// Reconnects by itself only after the socket opened once, and never once replaced, so a replaced tab
// does not steal the link back.
export const createWsBridge = ({
  url,
  onMessage,
  WebSocketImpl = WebSocket,
}: WsBridgeOptions): WsBridge => {
  const listeners = new Set<(status: BridgeStatus) => void>()
  let status: BridgeStatus = 'disconnected'
  let socket: BridgeSocket | null = null
  let hadError = false
  let hasOpened = false
  let retryMs = FIRST_RETRY_MS
  let retryTimer: ReturnType<typeof setTimeout> | null = null

  const setStatus = (next: BridgeStatus): void => {
    if (next === status) return
    status = next
    for (const listener of listeners) listener(status)
  }

  // Detach first, so late events from an old socket cannot change the status.
  const release = (): void => {
    if (!socket) return
    socket.onopen = null
    socket.onclose = null
    socket.onerror = null
    socket.onmessage = null
    socket = null
  }

  // A reply can wait for the user (new_document); it goes out only on the socket that is still open.
  const handleMessage = async (current: BridgeSocket, event: MessageEvent): Promise<void> => {
    const raw = readMessage(event.data)
    if (raw === undefined) return
    const response = await onMessage(raw)
    if (socket === current) current.send(JSON.stringify(response))
  }

  const scheduleRetry = (): void => {
    retryTimer = setTimeout(() => {
      retryTimer = null
      if (!attachSocket()) scheduleRetry()
    }, retryMs)
    retryMs = nextRetryMs(retryMs)
  }

  const handleClose = (event: CloseEvent): void => {
    release()
    if (event.code === BRIDGE_CLOSE_REPLACED) {
      setStatus('replaced')
      return
    }
    if (hasOpened) {
      setStatus('connecting')
      scheduleRetry()
      return
    }
    setStatus(hadError ? 'error' : 'disconnected')
  }

  const openSocket = (): BridgeSocket | null => {
    try {
      return new WebSocketImpl(url)
    } catch {
      // The browser can refuse the URL (bad syntax, blocked by policy); the UI shows the error state.
      return null
    }
  }

  // Returns false when the browser refuses to create the socket.
  const attachSocket = (): boolean => {
    const next = openSocket()
    if (!next) return false
    hadError = false
    socket = next
    next.onopen = () => {
      hasOpened = true
      retryMs = FIRST_RETRY_MS
      setStatus('connected')
    }
    next.onerror = () => {
      hadError = true
    }
    next.onclose = handleClose
    next.onmessage = (event) => {
      handleMessage(next, event).catch(() => {
        // No reply can be sent: the server times the call out and tells the AI.
      })
    }
    return true
  }

  const connect = (): void => {
    if (status === 'connecting' || status === 'connected') return
    hasOpened = false
    retryMs = FIRST_RETRY_MS
    if (!attachSocket()) {
      setStatus('error')
      return
    }
    setStatus('connecting')
  }

  const disconnect = (): void => {
    if (retryTimer) clearTimeout(retryTimer)
    retryTimer = null
    const current = socket
    release()
    current?.close(NORMAL_CLOSE)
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
