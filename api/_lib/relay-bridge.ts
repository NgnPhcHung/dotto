import { randomUUID } from 'node:crypto'
import {
  type BridgeRequest,
  BridgeRequestSchema,
  type BridgeResponse,
  BridgeResponseSchema,
  CONFIRM_TOOLS,
  LIMITS,
  type ToolName,
} from '@dotto/contract'
import { openRedis, replyKey, requestKey } from './redis.ts'

const REPLY_WAIT_SECONDS = 20
// Server wait a call still needs when the tab picks it up, so the tab never acts after the AI got a failure.
const MIN_LEFT_MS = 3_000
// 45 s dialog + 3 s HOST_WAIT_MS of start_session or join_session + 2 s for the reply POST = 50 s.
const CONFIRM_MIN_LEFT_MS = LIMITS.confirmTimeoutMs + 5_000
// 55 s: CONFIRM_MIN_LEFT_MS plus 5 s, so the tab may pick a confirm call up to 5 s late.
export const CONFIRM_REPLY_WAIT_SECONDS = (CONFIRM_MIN_LEFT_MS + 5_000) / 1_000
// Longer than the longest reply wait, so a call never expires while its caller still waits.
export const QUEUE_TTL_SECONDS = CONFIRM_REPLY_WAIT_SECONDS + 5
const NOT_CONNECTED_MESSAGE =
  'The editor tab is not connected. Open Dotto, click "Connect AI" and keep the tab open.'
const LATE_REPLY_MESSAGE =
  'The editor tab took the call but did not answer in time. Check the tab before you try again.'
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

const replyWaitSecondsOf = (tool: ToolName): number =>
  CONFIRM_TOOLS.has(tool) ? CONFIRM_REPLY_WAIT_SECONDS : REPLY_WAIT_SECONDS

const hasEnoughWaitLeft = (request: BridgeRequest, queuedAt: number, now: number): boolean => {
  const leftMs = queuedAt + replyWaitSecondsOf(request.tool) * 1_000 - now
  const minLeftMs = CONFIRM_TOOLS.has(request.tool) ? CONFIRM_MIN_LEFT_MS : MIN_LEFT_MS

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
      const popped = await redis.blpop(replyKey(token, id), replyWaitSecondsOf(tool))

      if (popped !== null) return parseReply(id, popped[1])

      // Not picked up yet: remove it, so a tab that connects later does not run a stale call.
      const removed = await redis.lrem(queue, 1, payload)

      return failure(id, removed === 0 ? LATE_REPLY_MESSAGE : NOT_CONNECTED_MESSAGE)
    } finally {
      redis.disconnect()
    }
  },
})
