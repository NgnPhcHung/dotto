import { randomUUID } from 'node:crypto'
import {
  type BridgeRequest,
  type BridgeResponse,
  BridgeResponseSchema,
  type ToolName,
} from '@pixel-drawer/contract'
import { openRedis, replyKey, requestKey } from './redis.ts'

const REPLY_WAIT_SECONDS = 20
const QUEUE_TTL_SECONDS = 60
const NOT_CONNECTED_MESSAGE =
  'The editor tab is not connected. Open Pixel Drawer, click "Connect AI" and keep the tab open.'
const INVALID_REPLY_MESSAGE = 'The editor tab sent an invalid reply.'

type RelayBridge = {
  call(tool: ToolName, args: unknown): Promise<BridgeResponse>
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
    // Not JSON: the schema check below turns it into a failure.
    return undefined
  }
}

const parseReply = (id: string, text: string): BridgeResponse => {
  const parsed = BridgeResponseSchema.safeParse(parseJson(text))

  return parsed.success ? parsed.data : failure(id, INVALID_REPLY_MESSAGE)
}

/** Sends each tool call to the tab through Redis: push to `req:<token>`, wait on the reply slot. */
export const createRelayBridge = (token: string): RelayBridge => ({
  async call(tool, args) {
    const id = randomUUID()
    const request: BridgeRequest = { id, tool, args }
    const payload = JSON.stringify(request)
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
