import type { BridgeRequest } from '@dotto/contract'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { handleMcpOtherMethod, handleMcpPost, handlePoll, handleReply } from './handlers.ts'
import type * as RedisModule from './redis.ts'
import { readRedisUrl } from './redis.ts'

const fakeRedis = vi.hoisted(() => ({
  blpop: vi.fn<(key: string, timeout: number) => Promise<[string, string] | null>>(),
  rpush: vi.fn(),
  lpush: vi.fn<(key: string, value: string) => Promise<number>>(),
  set: vi.fn<(key: string, value: string, ex: 'EX', seconds: number) => Promise<'OK'>>(),
  get: vi.fn<(key: string) => Promise<string | null>>(),
  expire: vi.fn(),
  disconnect: vi.fn(),
}))

vi.mock('./redis.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof RedisModule>()),
  openRedis: () => fakeRedis,
}))

const ORIGIN = 'https://dotto.example'
const TOKEN = '0123456789abcdef0123456789abcdef'

const post = (path: string, body: string): Request =>
  new Request(`${ORIGIN}${path}`, { method: 'POST', body })

// Every case here is rejected before Redis is touched, so no Redis is needed.
describe('relay api boundary', () => {
  it.each([
    ['too short', '0123abcd'],
    ['upper case', TOKEN.toUpperCase()],
    ['not hex', 'z'.repeat(32)],
  ])('a token that is %s: every endpoint answers 404', async (_case, token) => {
    const responses = await Promise.all([
      handleMcpPost(post(`/api/mcp/${token}`, '{}')),
      handlePoll(new Request(`${ORIGIN}/api/relay/poll?token=${token}`)),
      handleReply(post(`/api/relay/reply?token=${token}`, '{}')),
    ])

    expect(responses.map((response) => response.status)).toEqual([404, 404, 404])
  })

  it('a reply that does not match the contract: answers 400', async () => {
    const response = await handleReply(
      post(`/api/relay/reply?token=${TOKEN}`, JSON.stringify({ id: 'r1', ok: 'yes' })),
    )

    expect(response.status).toBe(400)
  })

  it('a reply over 2 MiB: answers 413', async () => {
    const response = await handleReply(
      post(`/api/relay/reply?token=${TOKEN}`, 'x'.repeat(2 * 1024 * 1024 + 1)),
    )

    expect(response.status).toBe(413)
  })

  it('GET on the MCP endpoint: answers 405, stateless mode has no stream', () => {
    expect(handleMcpOtherMethod().status).toBe(405)
  })

  it('readRedisUrl: prefers REDIS_URL, falls back to KV_URL, fails clearly when neither is set', () => {
    expect(readRedisUrl({ REDIS_URL: 'redis://a:6379', KV_URL: 'rediss://b:6379' })).toBe(
      'redis://a:6379',
    )
    expect(readRedisUrl({ KV_URL: 'rediss://b:6379' })).toBe('rediss://b:6379')
    expect(readRedisUrl({ DRAW_PIXEL_REDIS_URL: 'rediss://default:x@example.com:6380' })).toBe(
      'rediss://default:x@example.com:6380',
    )
    expect(() => readRedisUrl({})).toThrow(/REDIS_URL.*KV_URL.*DRAW_PIXEL_REDIS_URL/)
    expect(() => readRedisUrl({ REDIS_URL: 'https://b.upstash.io' })).toThrow(/REDIS_URL/)
  })
})

describe('handlePoll: a queued call reaches the tab only while the server still waits for it', () => {
  const NEW_DOCUMENT: BridgeRequest = {
    id: '6f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f',
    tool: 'new_document',
    args: { width: 32, height: 32 },
  }
  const SET_FPS: BridgeRequest = {
    id: '0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d',
    tool: 'set_fps',
    args: { fps: 12 },
  }

  const pollWithQueued = (request: BridgeRequest, queuedSecondsAgo: number): Promise<Response> => {
    const payload = JSON.stringify({ queuedAt: Date.now() - queuedSecondsAgo * 1_000, request })
    fakeRedis.blpop.mockResolvedValueOnce([`req:${TOKEN}`, payload])

    return handlePoll(new Request(`${ORIGIN}/api/relay/poll?token=${TOKEN}`))
  }

  beforeEach(() => {
    fakeRedis.blpop.mockReset()
    fakeRedis.rpush.mockReset()
    fakeRedis.expire.mockReset()
    fakeRedis.lpush.mockReset()
    // GET returns the id of the last poll that started, so a lone poll is always the newest.
    let newestPollId: string | null = null
    fakeRedis.set.mockReset().mockImplementation(async (_key, pollId) => {
      newestPollId = pollId

      return 'OK'
    })
    fakeRedis.get.mockReset().mockImplementation(async () => newestPollId)
  })

  it('new_document with 55 s of server wait left: the tab gets the plain BridgeRequest', async () => {
    const response = await pollWithQueued(NEW_DOCUMENT, 0)

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('application/json')
    expect(await response.json()).toStrictEqual(NEW_DOCUMENT)
  })

  it('new_document with 49 s left, less than the 50 s its dialog needs: dropped, answers 204', async () => {
    const response = await pollWithQueued(NEW_DOCUMENT, 6)

    expect(response.status).toBe(204)
  })

  it('another tool with 5 s left: the tab gets the plain BridgeRequest', async () => {
    const response = await pollWithQueued(SET_FPS, 15)

    expect(await response.json()).toStrictEqual(SET_FPS)
  })

  it('another tool with 2 s left, less than 3 s: dropped, answers 204', async () => {
    const response = await pollWithQueued(SET_FPS, 18)

    expect(response.status).toBe(204)
  })

  it('a stale call: writes the failure reply to its reply key and answers 204', async () => {
    const response = await pollWithQueued(SET_FPS, 18)

    expect(response.status).toBe(204)
    expect(fakeRedis.rpush).toHaveBeenCalledWith(
      `res:${TOKEN}:${SET_FPS.id}`,
      JSON.stringify({
        id: SET_FPS.id,
        ok: false,
        errors: [
          {
            path: '',
            message: 'The call reached the editor tab too late. Nothing changed. Try again.',
          },
        ],
      }),
    )
    expect(fakeRedis.expire).toHaveBeenCalledWith(`res:${TOKEN}:${SET_FPS.id}`, 60)
  })

  it('an invalid item: dropped with no reply', async () => {
    fakeRedis.blpop.mockResolvedValueOnce([`req:${TOKEN}`, JSON.stringify(SET_FPS)])
    const response = await handlePoll(new Request(`${ORIGIN}/api/relay/poll?token=${TOKEN}`))

    expect(response.status).toBe(204)
    expect(fakeRedis.rpush).not.toHaveBeenCalled()
  })

  it('a call taken by an ended poll (reload, StrictMode): goes back to the queue head and the newer poll answers it', async () => {
    // Redis wakes the longest waiting BLPOP first, also for an item pushed back to the head.
    const waiting: Array<(popped: [string, string]) => void> = []
    fakeRedis.blpop.mockImplementation(() => new Promise((resolve) => waiting.push(resolve)))
    fakeRedis.lpush.mockImplementation(async (key, value) => {
      waiting.shift()?.([key, value])

      return 1
    })
    const pollUrl = `${ORIGIN}/api/relay/poll?token=${TOKEN}`
    const endedPoll = handlePoll(new Request(pollUrl))
    await vi.waitFor(() => expect(waiting).toHaveLength(1))
    const livePoll = handlePoll(new Request(pollUrl))
    await vi.waitFor(() => expect(waiting).toHaveLength(2))
    const payload = JSON.stringify({ queuedAt: Date.now(), request: SET_FPS })

    waiting.shift()?.([`req:${TOKEN}`, payload])
    const [endedResponse, liveResponse] = await Promise.all([endedPoll, livePoll])

    expect(endedResponse.status).toBe(204)
    expect(fakeRedis.lpush).toHaveBeenCalledWith(`req:${TOKEN}`, payload)
    expect(await liveResponse.json()).toStrictEqual(SET_FPS)
  })
})
