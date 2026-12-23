import { randomUUID } from 'node:crypto'
import { type BridgeResponse, BridgeResponseSchema } from '@dotto/contract'
import { createMcpServer } from '@dotto/mcp-server/tools'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { openRedis, pollerKey, replyKey, requestKey } from './redis.ts'
import {
  createRelayBridge,
  failure,
  QUEUE_TTL_SECONDS,
  readDeliverableRequest,
  STALE_CALL_MESSAGE,
} from './relay-bridge.ts'
import { isRelayToken, notFound } from './relay-token.ts'

const POLL_WAIT_SECONDS = 25
// Outlives every poll that is still waiting, so a live poll never loses its id.
const POLLER_TTL_SECONDS = POLL_WAIT_SECONDS * 2
const REPLY_TTL_SECONDS = 60
// Same cap as the local helper's WebSocket payload.
const MAX_REPLY_BYTES = 2 * 1024 * 1024

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    // Not JSON: the schema check turns it into a 400.
    return undefined
  }
}

const readQueryToken = (request: Request): string | null =>
  new URL(request.url).searchParams.get('token')

// The Vercel dynamic route adds ?token=; a plain request only has it in the path.
const readMcpToken = (request: Request): string | undefined => {
  const url = new URL(request.url)

  return url.searchParams.get('token') ?? url.pathname.split('/').at(-1)
}

// -- MCP endpoint: /api/mcp/<token> --

/** Stateless Streamable HTTP: a new server and transport per request, tools relayed to the tab. */
export const handleMcpPost = async (request: Request): Promise<Response> => {
  const token = readMcpToken(request)

  if (!isRelayToken(token)) return notFound()

  const server = createMcpServer(createRelayBridge(token))
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  })
  await server.connect(transport)

  try {
    return await transport.handleRequest(request)
  } finally {
    await server.close()
  }
}

// Stateless mode has no server-to-client stream and no session to delete.
export const handleMcpOtherMethod = (): Response =>
  Response.json(
    { jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null },
    { status: 405, headers: { Allow: 'POST' } },
  )

// -- Tab link: /api/relay/poll and /api/relay/reply --

const storeReply = async (
  redis: ReturnType<typeof openRedis>,
  token: string,
  reply: BridgeResponse,
): Promise<void> => {
  const key = replyKey(token, reply.id)

  await Promise.all([redis.rpush(key, JSON.stringify(reply)), redis.expire(key, REPLY_TTL_SECONDS)])
}

// A poll the browser ended (reload, StrictMode) still waits in BLPOP, as the server is not told.
// Each poll writes its own id; the tab runs one poll at a time, so only the newest one is live.
const startPoll = async (redis: ReturnType<typeof openRedis>, token: string): Promise<string> => {
  const pollId = randomUUID()
  await redis.set(pollerKey(token), pollId, 'EX', POLLER_TTL_SECONDS)

  return pollId
}

const isNewestPoll = async (
  redis: ReturnType<typeof openRedis>,
  token: string,
  pollId: string,
): Promise<boolean> => (await redis.get(pollerKey(token))) === pollId

// Back to the head keeps the call order; the live poll waits on the same list and takes it.
const requeueCall = async (
  redis: ReturnType<typeof openRedis>,
  token: string,
  payload: string,
): Promise<void> => {
  const queue = requestKey(token)

  // The caller removes its call when its wait ends; the TTL only covers a caller that died.
  await Promise.all([redis.lpush(queue, payload), redis.expire(queue, QUEUE_TTL_SECONDS)])
}

/** Long poll: waits for the next tool call of this tab. 204 when none came in time. */
export const handlePoll = async (request: Request): Promise<Response> => {
  const token = readQueryToken(request)

  if (!isRelayToken(token)) return notFound()

  const redis = openRedis()

  try {
    const pollId = await startPoll(redis, token)
    const popped = await redis.blpop(requestKey(token), POLL_WAIT_SECONDS)
    if (popped === null) return new Response(null, { status: 204 })

    if (!(await isNewestPoll(redis, token, pollId))) {
      await requeueCall(redis, token, popped[1])

      return new Response(null, { status: 204 })
    }

    const queued = readDeliverableRequest(popped[1], Date.now())

    // Invalid: no trustworthy id, dropped without a reply.
    if (queued.status === 'invalid') return new Response(null, { status: 204 })

    if (queued.status === 'deliver') return Response.json(queued.request)

    // Stale: tell the waiting call at once instead of letting it time out as "not connected".
    await storeReply(redis, token, failure(queued.request.id, STALE_CALL_MESSAGE))

    return new Response(null, { status: 204 })
  } finally {
    redis.disconnect()
  }
}

const isTooLarge = (request: Request): boolean =>
  Number(request.headers.get('content-length') ?? 0) > MAX_REPLY_BYTES

/** Stores the tab's answer in the reply slot the MCP call waits on. */
export const handleReply = async (request: Request): Promise<Response> => {
  const token = readQueryToken(request)

  if (!isRelayToken(token)) return notFound()

  if (isTooLarge(request)) return new Response('Reply too large', { status: 413 })

  const text = await request.text()

  if (text.length > MAX_REPLY_BYTES) return new Response('Reply too large', { status: 413 })

  const reply = BridgeResponseSchema.safeParse(parseJson(text))

  if (!reply.success) return new Response('Invalid reply', { status: 400 })

  const redis = openRedis()

  try {
    await storeReply(redis, token, reply.data)
  } finally {
    redis.disconnect()
  }

  return new Response(null, { status: 204 })
}

export { handleRoom } from './room.ts'
