import { randomUUID } from 'node:crypto'
import {
  BRIDGE_CLOSE_REPLACED,
  type BridgeRequest,
  type BridgeResponse,
  BridgeResponseSchema,
  CONFIRM_TOOLS,
  LIMITS,
  type ToolName,
} from '@dotto/contract'
import { type RawData, WebSocket, WebSocketServer } from 'ws'

export type Bridge = {
  readonly port: number
  call(tool: ToolName, args: unknown): Promise<BridgeResponse>
  close(): Promise<void>
}

export type BridgeOptions = {
  port: number
  allowedOrigins: ReadonlyArray<string>
  timeoutMs?: number
  maxPayload?: number
}

type PendingCall = {
  socket: WebSocket
  resolve: (response: BridgeResponse) => void
  timer: NodeJS.Timeout
}

const HOST = '127.0.0.1'
const DEFAULT_TIMEOUT_MS = 20_000
// The tab gets the call at once over the socket: the dialog + 3 s HOST_WAIT_MS + 2 s for the reply.
const CONFIRM_TIMEOUT_MS = LIMITS.confirmTimeoutMs + 5_000
const DEFAULT_MAX_PAYLOAD = 2 * 1024 * 1024
const NOT_CONNECTED_MESSAGE = 'No editor tab is connected. Open Dotto and click "Connect AI".'

export const log = (message: string): void => {
  console.error(`[dotto] ${message}`)
}

const failure = (id: string, message: string): BridgeResponse => ({
  id,
  ok: false,
  errors: [{ path: '', message }],
})

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

export async function createBridge(opts: BridgeOptions): Promise<Bridge> {
  const pending = new Map<string, PendingCall>()
  let tab: WebSocket | null = null
  let listeningPort = opts.port

  // Origin blocks other web pages; Host blocks DNS rebinding. Both run before the socket is accepted.
  const isAllowedUpgrade = (origin: string, host: string | undefined): boolean =>
    opts.allowedOrigins.includes(origin) &&
    (host === `${HOST}:${listeningPort}` || host === `localhost:${listeningPort}`)

  const wss = new WebSocketServer({
    host: HOST,
    port: opts.port,
    maxPayload: opts.maxPayload ?? DEFAULT_MAX_PAYLOAD,
    verifyClient: (info, done) => done(isAllowedUpgrade(info.origin, info.req.headers.host), 403),
  })

  // -- Pending calls --

  const settle = (id: string, response: BridgeResponse): void => {
    const entry = pending.get(id)

    if (!entry) return

    clearTimeout(entry.timer)
    pending.delete(id)
    entry.resolve(response)
  }

  const failCallsOf = (socket: WebSocket | null, message: string): void => {
    for (const [id, entry] of pending) {
      if (socket === null || entry.socket === socket) settle(id, failure(id, message))
    }
  }

  const handleMessage = (socket: WebSocket, data: RawData, isBinary: boolean): void => {
    const parsed = BridgeResponseSchema.safeParse(isBinary ? undefined : parseJson(data.toString()))

    if (!parsed.success) {
      log('Ignored an invalid message from the editor tab.')
      return
    }

    const entry = pending.get(parsed.data.id)

    if (!entry || entry.socket !== socket) {
      log('Ignored a response with an unknown id.')
      return
    }

    settle(parsed.data.id, parsed.data)
  }

  // -- Connections --

  wss.on('connection', (socket) => {
    if (tab) {
      failCallsOf(tab, 'The editor tab was replaced by a newer tab. Try again.')
      tab.close(BRIDGE_CLOSE_REPLACED, 'Replaced by a newer tab')
    }

    tab = socket
    log('Editor tab connected.')
    socket.on('message', (data, isBinary) => handleMessage(socket, data, isBinary))
    socket.on('error', (error) => log(`Editor tab socket error: ${error.message}`))
    socket.on('close', () => {
      if (tab === socket) tab = null
      failCallsOf(socket, 'The editor tab disconnected.')
    })
  })

  await new Promise<void>((resolve, reject) => {
    wss.once('listening', resolve)
    wss.once('error', reject)
  })
  wss.on('error', (error) => log(`Bridge server error: ${error.message}`))

  const address = wss.address()
  listeningPort = typeof address === 'object' && address !== null ? address.port : opts.port

  // -- Public API --

  const call = (tool: ToolName, args: unknown): Promise<BridgeResponse> => {
    const id = randomUUID()
    const socket = tab

    if (!socket || socket.readyState !== WebSocket.OPEN) {
      return Promise.resolve(failure(id, NOT_CONNECTED_MESSAGE))
    }

    const timeoutMs =
      opts.timeoutMs ?? (CONFIRM_TOOLS.has(tool) ? CONFIRM_TIMEOUT_MS : DEFAULT_TIMEOUT_MS)

    return new Promise((resolve) => {
      const timer = setTimeout(
        () => settle(id, failure(id, `The editor tab did not answer within ${timeoutMs} ms.`)),
        timeoutMs,
      )
      pending.set(id, { socket, resolve, timer })
      const request: BridgeRequest = { id, tool, args }
      socket.send(JSON.stringify(request), (error) => {
        if (error) settle(id, failure(id, 'Could not send the request to the editor tab.'))
      })
    })
  }

  const close = (): Promise<void> => {
    failCallsOf(null, 'The companion server is shutting down.')

    return new Promise((resolve) => {
      wss.close(() => resolve())
      for (const client of wss.clients) client.terminate()
    })
  }

  return { port: listeningPort, call, close }
}
