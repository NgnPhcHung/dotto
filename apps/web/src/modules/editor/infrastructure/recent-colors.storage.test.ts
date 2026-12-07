import { describe, expect, it } from 'vitest'
import { createLocalRecentColorsStore } from './recent-colors.storage.ts'

const KEY = 'pixel-drawer.recent-colors'

const memoryStorage = (initial?: string): Storage => {
  const data = new Map<string, string>()
  if (initial !== undefined) data.set(KEY, initial)
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    },
  } as Storage
}

const blockedStorage = (): Storage =>
  ({
    getItem: () => {
      throw new Error('blocked')
    },
    setItem: () => {
      throw new Error('quota')
    },
  }) as unknown as Storage

describe('createLocalRecentColorsStore', () => {
  it('round trips colors', () => {
    const store = createLocalRecentColorsStore(memoryStorage())
    store.save(['#ff0000', '#00ff00'])
    expect(store.load()).toEqual(['#ff0000', '#00ff00'])
  })

  it('writes a JSON array under the key', () => {
    const storage = memoryStorage()
    createLocalRecentColorsStore(storage).save(['#ff0000'])
    expect(storage.getItem(KEY)).toBe('["#ff0000"]')
  })

  it('returns an empty list when the key is missing', () => {
    expect(createLocalRecentColorsStore(memoryStorage()).load()).toEqual([])
  })

  it('returns an empty list for bad JSON', () => {
    expect(createLocalRecentColorsStore(memoryStorage('{oops')).load()).toEqual([])
  })

  it('returns an empty list when the value is not an array', () => {
    expect(createLocalRecentColorsStore(memoryStorage('{"a":1}')).load()).toEqual([])
  })

  it('drops items that are not strings', () => {
    const store = createLocalRecentColorsStore(memoryStorage('["#ff0000",1,null,"#00ff00"]'))
    expect(store.load()).toEqual(['#ff0000', '#00ff00'])
  })

  it('returns an empty list when getItem throws', () => {
    expect(createLocalRecentColorsStore(blockedStorage()).load()).toEqual([])
  })

  it('does not throw when setItem throws', () => {
    expect(() => createLocalRecentColorsStore(blockedStorage()).save(['#ff0000'])).not.toThrow()
  })
})
