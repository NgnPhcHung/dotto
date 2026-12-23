import type { RoomRedis } from '../_lib/room.ts'

type Waiter = (value: string) => void

/**
 * Redis for the room, in memory, for `pnpm dev` only: never imported by api/_lib.
 * Same rules as Redis: BLPOP waits in line per key, an empty list is no key, TTLs end keys.
 */
export const createMemoryRoomStore = (): RoomRedis => {
  const strings = new Map<string, string>()
  const lists = new Map<string, Array<string>>()
  const sets = new Map<string, Set<string>>()
  const expiresAt = new Map<string, number>()
  const waiters = new Map<string, Array<Waiter>>()

  const remove = (key: string): boolean => {
    const didExist = strings.delete(key) || lists.delete(key) || sets.delete(key)
    expiresAt.delete(key)

    return didExist
  }

  // TTLs are checked on read, like Redis does for a key nobody touches.
  const has = (key: string): boolean => {
    const deadline = expiresAt.get(key)
    if (deadline !== undefined && deadline <= Date.now()) remove(key)

    return strings.has(key) || lists.has(key) || sets.has(key)
  }

  const shift = (key: string): string | undefined => {
    if (!has(key)) return undefined
    const list = lists.get(key)
    const value = list?.shift()
    if (list?.length === 0) remove(key)

    return value
  }

  const wait = (key: string, timeoutSeconds: number): Promise<[string, string] | null> =>
    new Promise((resolve) => {
      const line = waiters.get(key) ?? []
      waiters.set(key, line)
      const waiter: Waiter = (value) => {
        clearTimeout(timer)
        resolve([key, value])
      }
      const timer = setTimeout(() => {
        line.splice(line.indexOf(waiter), 1)
        if (line.length === 0) waiters.delete(key)
        resolve(null)
      }, timeoutSeconds * 1000)
      line.push(waiter)
    })

  return {
    async set(key, value, _ex, seconds, _nx) {
      if (has(key)) return null
      strings.set(key, value)
      expiresAt.set(key, Date.now() + seconds * 1000)

      return 'OK'
    },
    get: async (key) => (has(key) ? (strings.get(key) ?? null) : null),
    exists: async (...keys) => keys.filter(has).length,
    del: async (...keys) => keys.filter((key) => has(key) && remove(key)).length,
    async expire(key, seconds) {
      if (!has(key)) return 0
      expiresAt.set(key, Date.now() + seconds * 1000)

      return 1
    },
    async incr(key) {
      const next = Number((has(key) && strings.get(key)) || 0) + 1
      strings.set(key, String(next))

      return next
    },
    async sadd(key, member) {
      const set = (has(key) && sets.get(key)) || new Set<string>()
      sets.set(key, set)
      if (set.has(member)) return 0
      set.add(member)

      return 1
    },
    sismember: async (key, member) => (has(key) && sets.get(key)?.has(member) ? 1 : 0),
    async rpush(key, value) {
      const waiter = waiters.get(key)?.shift()
      if (waiter) {
        if (waiters.get(key)?.length === 0) waiters.delete(key)
        waiter(value)

        return 1
      }
      const list = (has(key) && lists.get(key)) || []
      lists.set(key, list)
      list.push(value)

      return list.length
    },
    async blpop(key, timeoutSeconds) {
      const value = shift(key)

      return value === undefined ? wait(key, timeoutSeconds) : [key, value]
    },
    // One store serves every request, so there is no connection to close.
    disconnect: () => undefined,
  }
}
