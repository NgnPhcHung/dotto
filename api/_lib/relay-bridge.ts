import { randomUUID } from 'node:crypto'
import {
  type BridgeRequest,
  BridgeRequestSchema,
  type BridgeResponse,
  BridgeResponseSchema,
  type ToolName,
} from '@pixel-drawer/contract'
import { openRedis, replyKey, requestKey } from './redis.ts'

const REPLY_WAIT_SECONDS = 20
// Server wait a call still needs when the tab picks it up, so the tab never acts after the AI got a failure.
const MIN_LEFT_MS = 3_000
// The tab's confirm dialog waits 15 s, plus 1 s margin.
const NEW_DOCUMENT_MIN_LEFT_MS = 16_000
const QUEUE_TTL_SECONDS = 60
const NOT_CONNECTED_MESSAGE =
  'The editor tab is not connected. Open Pixel Drawer, click "Connect AI" and keep the tab open.'
export const STALE_CALL_MESSAGE =
  'The call reached the editor tab too late. Nothing changed. Try again.'
const INVALID_REPLY_MESSAGE = 'The editor tab sent an invalid reply.'

type RelayBridge = {
  call(tool: ToolName, args: unknown): Promise<BridgeResponse>
}

export const failure = (id: string, message: string): BridgeResponse => ({
  id,
  ok: false,
  errors: [{ path: '', message }],
})

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    // Not JSON: the schema check below turns it into a failure.
    return undefined
  }
}

const parseReply = (id: string, text: string): BridgeResponse => {
  const parsed = BridgeResponseSchema.safeParse(parseJson(text))

  return parsed.success ? parsed.data : failure(id, INVALID_REPLY_MESSAGE)
}

// -- Queued call: { queuedAt, request } in Redis, only the request goes to the tab --

const hasQueuedAt = (value: unknown): value is { queuedAt: number; request: unknown } =>
  typeof value === 'object' &&
  value !== null &&
  'queuedAt' in value &&
  typeof value.queuedAt === 'number' &&
  'request' in value

const hasEnoughWaitLeft = (request: BridgeRequest, queuedAt: number, now: number): boolean => {
  const leftMs = queuedAt + REPLY_WAIT_SECONDS * 1_000 - now
  const minLeftMs = request.tool === 'new_document' ? NEW_DOCUMENT_MIN_LEFT_MS : MIN_LEFT_MS

  return leftMs >= minLeftMs
}

type Deliverable =
  | { status: 'deliver'; request: BridgeRequest }
  | { status: 'stale'; request: BridgeRequest }
  | { status: 'invalid' }

/** Tells a call to hand to the tab from one that waited too long (stale) or is not a valid call (invalid). */
export const readDeliverableRequest = (payload: string, now: number): Deliverable => {
  const queued = parseJson(payload)

  if (!hasQueuedAt(queued)) return { status: 'invalid' }

  const parsed = BridgeRequestSchema.safeParse(queued.request)

  if (!parsed.success) return { status: 'invalid' }

  const request = parsed.data

  return { status: hasEnoughWaitLeft(request, queued.queuedAt, now) ? 'deliver' : 'stale', request }
}

/** Sends each tool call to the tab through Redis: push to `req:<token>`, wait on the reply slot. */
export const createRelayBridge = (token: string): RelayBridge => ({
  async call(tool, args) {
    const id = randomUUID()
    const request: BridgeRequest = { id, tool, args }
    const payload = JSON.stringify({ queuedAt: Date.now(), request })
    const queue = requestKey(token)
    const redis = openRedis()

    try {
      await Promise.all([redis.rpush(queue, payload), redis.expire(queue, QUEUE_TTL_SECONDS)])
      const popped = await redis.blpop(replyKey(token, id), REPLY_WAIT_SECONDS)

      if (popped !== null) return parseReply(id, popped[1])

      // Not picked up yet: remove it, so a tab that connects later does not run a stale call.
      await redis.lrem(queue, 1, payload)

      return failure(id, NOT_CONNECTED_MESSAGE)
    } finally {
      redis.disconnect()
    }
  },
})
