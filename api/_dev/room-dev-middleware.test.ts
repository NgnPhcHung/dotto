import { createServer, type Server } from 'node:http'
import { KnockedSchema, RoomOpenedSchema } from '@dotto/contract'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as RedisModule from '../_lib/redis.ts'
import { createMemoryRoomStore } from './memory-room-store.ts'
import { createRoomDevMiddleware } from './room-dev-middleware.ts'

const redis = vi.hoisted(() => ({ open: vi.fn() }))

vi.mock('../_lib/redis.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof RedisModule>()),
  openRedis: redis.open,
}))

const MOUNT = '/api/room'
let server: Server
let baseUrl: string
let onError = vi.fn<(error: unknown) => void>()

// Mounted like Connect does: the middleware sees the path after /api/room.
const serve = async (): Promise<void> => {
  const middleware = createRoomDevMiddleware()
  onError = vi.fn<(error: unknown) => void>()
  server = createServer((req, res) => {
    req.url = req.url?.slice(MOUNT.length)
    middleware(req, res, (error) => {
      onError(error)
      res.statusCode = 500
      res.end()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('No TCP port')
  baseUrl = `http://127.0.0.1:${address.port}${MOUNT}`
}

const post = (action: string, body?: unknown): Promise<Response> =>
  fetch(`${baseUrl}/${action}`, {
    method: 'POST',
    body: body === undefined ? undefined : JSON.stringify(body),
  })

beforeEach(() => {
  vi.spyOn(console, 'info').mockImplementation(() => undefined)
  redis.open.mockReset()
})

afterEach(async () => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  await new Promise((resolve) => server?.close(resolve))
})

describe('room dev middleware: no Redis URL', () => {
  beforeEach(() => {
    vi.stubEnv('REDIS_URL', '')
    vi.stubEnv('KV_URL', '')
    vi.stubEnv('DRAW_PIXEL_REDIS_URL', '')
  })

  it('logs the memory store and never opens Redis', async () => {
    await serve()

    expect((await post('open')).status).toBe(200)
    expect(console.info).toHaveBeenCalledWith('[dev-room] room store: memory')
    expect(redis.open).not.toHaveBeenCalled()
  })

  it('a knock on an unknown code: 404, like the live site', async () => {
    await serve()

    const response = await post('knock', { room: 'K7Q4PX' })

    expect(response.status).toBe(404)
  })

  it('the guest poll waits, then gets the offer the host sends', async () => {
    await serve()
    const host = RoomOpenedSchema.parse(await (await post('open')).json())
    const { guestId } = KnockedSchema.parse(await (await post('knock', { room: host.room })).json())
    expect(await (await post('poll', host)).json()).toEqual({ type: 'knock', guestId })
    let isPolled = false

    const guestPoll = post('poll', { room: host.room, guestId }).finally(() => {
      isPolled = true
    })
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(isPolled).toBe(false)
    const offer = { type: 'offer', code: 'pd1.offer' }
    expect((await post('host-send', { ...host, guestId, message: offer })).status).toBe(204)

    const response = await guestPoll
    expect(response.headers.get('content-type')).toBe('application/json')
    expect(await response.json()).toEqual(offer)
  })

  it('a GET: 405, as the live route answers only POST', async () => {
    await serve()

    expect((await fetch(`${baseUrl}/open`)).status).toBe(405)
  })
})

describe('room dev middleware: Redis URL set', () => {
  it('opens Redis for each request and logs only the store kind', async () => {
    vi.stubEnv('REDIS_URL', 'redis://user:secret@localhost:6379')
    redis.open.mockImplementation(createMemoryRoomStore)
    await serve()

    expect((await post('open')).status).toBe(200)
    expect(redis.open).toHaveBeenCalledTimes(1)
    expect(console.info).toHaveBeenCalledWith('[dev-room] room store: redis')
    expect(JSON.stringify(vi.mocked(console.info).mock.calls)).not.toContain('secret')
  })

  it('a URL that is not redis:// fails at start', () => {
    vi.stubEnv('REDIS_URL', 'https://localhost:6379')

    expect(() => createRoomDevMiddleware()).toThrow(/redis:\/\//)
  })

  it('a store error goes to next()', async () => {
    vi.stubEnv('REDIS_URL', 'redis://localhost:6379')
    redis.open.mockImplementation(() => {
      throw new Error('connection refused')
    })
    await serve()

    expect((await post('open')).status).toBe(500)
    expect(onError).toHaveBeenCalledWith(new Error('connection refused'))
  })
})
