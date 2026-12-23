import type { IncomingMessage, ServerResponse } from 'node:http'
import { text } from 'node:stream/consumers'
import { openRedis, readRedisUrl } from '../_lib/redis.ts'
import { handleRoomWith, type RoomRedis } from '../_lib/room.ts'
import { createMemoryRoomStore } from './memory-room-store.ts'

type RoomStore = { kind: 'redis' | 'memory'; open: () => RoomRedis }

/** A Connect middleware, as Vite's dev server takes it. */
type DevMiddleware = (
  req: IncomingMessage,
  res: ServerResponse,
  next: (error?: unknown) => void,
) => void

const pickRoomStore = (env: NodeJS.ProcessEnv): RoomStore => {
  const hasRedisUrl = Boolean(env.REDIS_URL || env.KV_URL || env.DRAW_PIXEL_REDIS_URL)
  if (!hasRedisUrl) {
    const store = createMemoryRoomStore()

    return { kind: 'memory', open: () => store }
  }
  // Throws on a URL that is not redis:// or rediss://, so a typo fails at start.
  readRedisUrl(env)

  return { kind: 'redis', open: openRedis }
}

// Connect strips the mount path, so req.url is `/<action>`; handleRoom reads the last segment.
const toRequest = async (req: IncomingMessage): Promise<Request> =>
  new Request(new URL(`/api/room${req.url ?? ''}`, 'http://localhost'), {
    method: 'POST',
    body: await text(req),
  })

const sendResponse = async (res: ServerResponse, response: Response): Promise<void> => {
  res.statusCode = response.status
  response.headers.forEach((value, name) => {
    res.setHeader(name, value)
  })
  res.end(Buffer.from(await response.arrayBuffer()))
}

/** Serves /api/room on `pnpm dev`: Redis when a Redis URL is set, else one in-memory store. */
export const createRoomDevMiddleware = (): DevMiddleware => {
  const store = pickRoomStore(process.env)
  console.info(`[dev-room] room store: ${store.kind}`)

  return (req, res, next) => {
    if (req.method !== 'POST') {
      res.statusCode = 405
      res.setHeader('Allow', 'POST')
      res.end()

      return
    }
    toRequest(req)
      .then((request) => handleRoomWith(store.open, request))
      .then((response) => sendResponse(res, response))
      .catch(next)
  }
}
