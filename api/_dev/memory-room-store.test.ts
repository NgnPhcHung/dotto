import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryRoomStore } from './memory-room-store.ts'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('memory room store: blocking pop', () => {
  it('a value pushed while the pop waits: the pop returns it', async () => {
    const store = createMemoryRoomStore()

    const popped = store.blpop('room:K7Q4PX:host', 25)
    await store.rpush('room:K7Q4PX:host', '{"type":"knock"}')

    expect(await popped).toEqual(['room:K7Q4PX:host', '{"type":"knock"}'])
  })

  it('a value pushed before the pop: the pop returns it at once and the list is gone', async () => {
    const store = createMemoryRoomStore()
    await store.rpush('room:K7Q4PX:host', 'first')

    expect(await store.blpop('room:K7Q4PX:host', 25)).toEqual(['room:K7Q4PX:host', 'first'])
    expect(await store.exists('room:K7Q4PX:host')).toBe(0)
  })

  it('nothing pushed: the pop returns null after its timeout, not before', async () => {
    const store = createMemoryRoomStore()
    const onPopped = vi.fn()

    void store.blpop('room:K7Q4PX:host', 25).then(onPopped)
    await vi.advanceTimersByTimeAsync(24_999)
    expect(onPopped).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)

    expect(onPopped).toHaveBeenCalledWith(null)
  })

  it('a pop that timed out does not take a later value', async () => {
    const store = createMemoryRoomStore()
    void store.blpop('room:K7Q4PX:host', 1)
    await vi.advanceTimersByTimeAsync(1_000)

    await store.rpush('room:K7Q4PX:host', 'later')

    expect(await store.blpop('room:K7Q4PX:host', 1)).toEqual(['room:K7Q4PX:host', 'later'])
  })

  it('two waiting pops: the oldest gets the first value', async () => {
    const store = createMemoryRoomStore()

    const first = store.blpop('room:K7Q4PX:host', 25)
    const second = store.blpop('room:K7Q4PX:host', 25)
    await store.rpush('room:K7Q4PX:host', 'a')
    await store.rpush('room:K7Q4PX:host', 'b')

    expect([await first, await second]).toEqual([
      ['room:K7Q4PX:host', 'a'],
      ['room:K7Q4PX:host', 'b'],
    ])
  })
})

describe('memory room store: keys and TTLs', () => {
  it('set NX: OK for a new key, null when the key exists', async () => {
    const store = createMemoryRoomStore()

    expect(await store.set('room:K7Q4PX', 'host-key', 'EX', 1800, 'NX')).toBe('OK')
    expect(await store.set('room:K7Q4PX', 'other', 'EX', 1800, 'NX')).toBeNull()
    expect(await store.get('room:K7Q4PX')).toBe('host-key')
  })

  it('a key is gone after its TTL', async () => {
    const store = createMemoryRoomStore()
    await store.set('room:K7Q4PX', 'host-key', 'EX', 60, 'NX')

    vi.advanceTimersByTime(60_000)

    expect(await store.get('room:K7Q4PX')).toBeNull()
    expect(await store.exists('room:K7Q4PX')).toBe(0)
  })

  it('expire: 1 and a new TTL for a key that exists, 0 for a missing key', async () => {
    const store = createMemoryRoomStore()
    await store.set('room:K7Q4PX', 'host-key', 'EX', 60, 'NX')

    expect(await store.expire('room:K7Q4PX', 120)).toBe(1)
    expect(await store.expire('room:NOPE00', 120)).toBe(0)
    vi.advanceTimersByTime(90_000)
    expect(await store.get('room:K7Q4PX')).toBe('host-key')
  })

  it('incr counts up from 1 and keeps the TTL', async () => {
    const store = createMemoryRoomStore()

    expect(await store.incr('rate:room-open:unknown')).toBe(1)
    await store.expire('rate:room-open:unknown', 60)
    expect(await store.incr('rate:room-open:unknown')).toBe(2)
    vi.advanceTimersByTime(60_000)

    expect(await store.incr('rate:room-open:unknown')).toBe(1)
  })

  it('sets: sadd adds once, sismember answers 1 or 0', async () => {
    const store = createMemoryRoomStore()

    expect(await store.sadd('room:K7Q4PX:guests', 'guest-a')).toBe(1)
    expect(await store.sadd('room:K7Q4PX:guests', 'guest-a')).toBe(0)
    expect(await store.sismember('room:K7Q4PX:guests', 'guest-a')).toBe(1)
    expect(await store.sismember('room:K7Q4PX:guests', 'guest-b')).toBe(0)
  })

  it('del removes every kind of key and counts only the keys that existed', async () => {
    const store = createMemoryRoomStore()
    await store.set('room:K7Q4PX', 'host-key', 'EX', 60, 'NX')
    await store.rpush('room:K7Q4PX:host', 'message')
    await store.sadd('room:K7Q4PX:guests', 'guest-a')

    const deleted = await store.del('room:K7Q4PX', 'room:K7Q4PX:host', 'room:K7Q4PX:guests', 'x')

    expect(deleted).toBe(3)
    expect(await store.exists('room:K7Q4PX', 'room:K7Q4PX:host', 'room:K7Q4PX:guests')).toBe(0)
  })
})
