import { describe, expect, it } from 'vitest'
import { handleMcpOtherMethod, handleMcpPost, handlePoll, handleReply } from './handlers.ts'
import { readRedisUrl } from './redis.ts'

const ORIGIN = 'https://pixeldrawer.example'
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
