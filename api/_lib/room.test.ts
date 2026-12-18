import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as RedisModule from './redis.ts'
import { handleRoom } from './room.ts'

/** Enough of Redis for the room: strings, lists, sets and counters. TTLs are kept, not run. */
const store = vi.hoisted(() => {
  const strings = new Map<string, string>()
  const lists = new Map<string, string[]>()
  const sets = new Map<string, Set<string>>()
  const ttls = new Map<string, number>()
  const has = (key: string): boolean => strings.has(key) || lists.has(key) || sets.has(key)

  const redis = {
    async set(key: string, value: string, _ex: 'EX', ttl: number, _nx: 'NX') {
      if (has(key)) return null
      strings.set(key, value)
      ttls.set(key, ttl)
      return 'OK'
    },
    get: async (key: string) => strings.get(key) ?? null,
    exists: async (key: string) => (has(key) ? 1 : 0),
    async del(...keys: string[]) {
      for (const key of keys) {
        strings.delete(key)
        lists.delete(key)
        sets.delete(key)
      }
      return keys.length
    },
    async expire(key: string, ttl: number) {
      if (!has(key)) return 0
      ttls.set(key, ttl)
      return 1
    },
    async incr(key: string) {
      const next = Number(strings.get(key) ?? 0) + 1
      strings.set(key, String(next))
      return next
    },
    async sadd(key: string, member: string) {
      const set = sets.get(key) ?? new Set()
      sets.set(key, set)
      set.add(member)
      return 1
    },
    sismember: async (key: string, member: string) => (sets.get(key)?.has(member) ? 1 : 0),
    async rpush(key: string, value: string) {
      const list = lists.get(key) ?? []
      lists.set(key, list)
      list.push(value)
      return list.length
    },
    // No waiting: an empty list answers like a BLPOP that timed out.
    async blpop(key: string, _timeout: number) {
      const list = lists.get(key)
      const value = list?.shift()
      if (list?.length === 0) lists.delete(key)
      return value === undefined ? null : [key, value]
    },
    disconnect: vi.fn(),
  }

  return {
    redis,
    ttls,
    reset() {
      strings.clear()
      lists.clear()
      sets.clear()
      ttls.clear()
    },
  }
})

vi.mock('./redis.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof RedisModule>()),
  openRedis: () => store.redis,
}))

const ORIGIN = 'https://dotto.example'
const SECRET = '0123456789abcdef0123456789abcdef'

const call = (action: string, body?: unknown, ip = '203.0.113.7'): Promise<Response> =>
  handleRoom(
    new Request(`${ORIGIN}/api/room/${action}`, {
      method: 'POST',
      headers: { 'x-forwarded-for': `${ip}, 10.0.0.1` },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  )

const openRoom = async (): Promise<{ room: string; hostKey: string }> =>
  (await call('open')).json() as Promise<{ room: string; hostKey: string }>

const knock = async (room: string): Promise<string> =>
  ((await (await call('knock', { room })).json()) as { guestId: string }).guestId

beforeEach(() => store.reset())

describe('room mailbox: the whole handshake', () => {
  it('open, knock, offer, answer: each side reads only what was sent to it', async () => {
    const host = await openRoom()
    expect(host.room).toMatch(/^[0-9A-HJKMNP-TV-Z]{6}$/)
    expect(host.hostKey).toMatch(/^[0-9a-f]{32}$/)

    const guestId = await knock(host.room)
    expect(await (await call('poll', host)).json()).toEqual({ type: 'knock', guestId })

    const offer = { type: 'offer', code: 'pd1.offer' }
    expect((await call('host-send', { ...host, guestId, message: offer })).status).toBe(204)
    expect(await (await call('poll', { room: host.room, guestId })).json()).toEqual(offer)

    const answer = { room: host.room, guestId, answer: 'pd1.answer' }
    expect((await call('guest-send', answer)).status).toBe(204)
    expect(await (await call('poll', host)).json()).toEqual({
      type: 'answer',
      guestId,
      code: 'pd1.answer',
    })
  })

  it('poll with nothing waiting: 204', async () => {
    const host = await openRoom()

    expect((await call('poll', host)).status).toBe(204)
  })

  it('the host poll refreshes the room TTL', async () => {
    const host = await openRoom()
    store.ttls.set(`room:${host.room}`, 1)

    await call('poll', host)

    expect(store.ttls.get(`room:${host.room}`)).toBe(30 * 60)
  })

  it('after close: knocks, polls and sends all answer 404', async () => {
    const host = await openRoom()
    const guestId = await knock(host.room)

    expect((await call('close', host)).status).toBe(204)

    const statuses = await Promise.all([
      call('knock', { room: host.room }),
      call('poll', host),
      call('poll', { room: host.room, guestId }),
      call('guest-send', { room: host.room, guestId, answer: 'pd1.x' }),
    ])
    expect(statuses.map((response) => response.status)).toEqual([404, 404, 404, 404])
  })
})

describe('room mailbox: who may do what', () => {
  it('knock on a room that does not exist: 404', async () => {
    expect((await call('knock', { room: 'K7Q4PX' })).status).toBe(404)
  })

  it('a wrong host key cannot poll, send or close', async () => {
    const host = await openRoom()
    const guestId = await knock(host.room)
    const wrong = { room: host.room, hostKey: SECRET }

    const statuses = await Promise.all([
      call('poll', wrong),
      call('host-send', { ...wrong, guestId, message: { type: 'full' } }),
      call('close', wrong),
    ])
    expect(statuses.map((response) => response.status)).toEqual([404, 404, 404])
  })

  it('a guest id that never knocked cannot poll or answer', async () => {
    const host = await openRoom()
    const stranger = { room: host.room, guestId: SECRET }

    expect((await call('poll', stranger)).status).toBe(404)
    expect((await call('guest-send', { ...stranger, answer: 'pd1.x' })).status).toBe(404)
  })

  it('the host cannot send to a guest id that never knocked', async () => {
    const host = await openRoom()

    const response = await call('host-send', {
      ...host,
      guestId: SECRET,
      message: { type: 'full' },
    })

    expect(response.status).toBe(404)
  })

  it('an unknown action: 404', async () => {
    expect((await call('constructor')).status).toBe(404)
    expect((await call('nope')).status).toBe(404)
  })
})

describe('room mailbox: bad input and limits', () => {
  it('a body that is not JSON or fails the schema: 400', async () => {
    const bad = await handleRoom(
      new Request(`${ORIGIN}/api/room/knock`, { method: 'POST', body: '{nope' }),
    )

    expect(bad.status).toBe(400)
    expect((await call('knock', { room: 'k7q4px' })).status).toBe(400)
    expect((await call('poll', { room: 'K7Q4PX' })).status).toBe(400)
  })

  it('a body over 32 KiB: 413', async () => {
    const host = await openRoom()
    const guestId = await knock(host.room)

    const response = await call('guest-send', {
      room: host.room,
      guestId,
      answer: 'x'.repeat(33 * 1024),
    })

    expect(response.status).toBe(413)
  })

  it('more than 20 knocks a minute from one address: 429, another address still gets in', async () => {
    const host = await openRoom()
    for (let n = 0; n < 20; n += 1) await call('knock', { room: host.room })

    expect((await call('knock', { room: host.room })).status).toBe(429)
    expect((await call('knock', { room: host.room }, '198.51.100.2')).status).toBe(200)
  })

  it('more than 10 rooms a minute from one address: 429', async () => {
    for (let n = 0; n < 10; n += 1) await call('open')

    expect((await call('open')).status).toBe(429)
  })
})
