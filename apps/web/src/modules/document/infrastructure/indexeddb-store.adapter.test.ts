import 'fake-indexeddb/auto'
import { IDBDatabase as FakeDatabase, forceCloseDatabase } from 'fake-indexeddb'
import { describe, expect, it, vi } from 'vitest'
import { type EditorDocument, fromDense } from '../../editor/editor.public.ts'
import { createIndexedDbStore } from './indexeddb-store.adapter.ts'

const gate = vi.hoisted(() => ({
  parse: Promise.resolve(),
  toV2: Promise.resolve(),
  failNext: false,
}))

vi.mock('../application/document.mapper.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../application/document.mapper.ts')>()
  return {
    ...real,
    parseDocumentText: async (text: string) => {
      await gate.parse
      return real.parseDocumentText(text)
    },
    toDocumentV2: async (d: Parameters<typeof real.toDocumentV2>[0]) => {
      if (gate.failNext) {
        gate.failNext = false
        throw new Error('boom')
      }
      const wait = gate.toV2
      gate.toV2 = Promise.resolve()
      await wait
      return real.toDocumentV2(d)
    },
  }
})

const doc: EditorDocument = {
  width: 16,
  height: 16,
  modifiedAt: '2026-11-28T10:00:00.000Z',
  palette: ['#ff0000ff', '#00ff0080'],
  fps: 12,
  layers: ['a', 'b'].map((id, i) => ({
    id,
    name: `Layer ${id}`,
    visible: true,
    cels: [0, 1].map((f) =>
      fromDense(
        Uint8Array.from({ length: 1024 }, (_, k) => (k * 7 + i * 31 + f * 13) % 256),
        16,
        16,
      ),
    ),
  })),
}

const rawStore = (name: string) =>
  new Promise<IDBObjectStore>((resolve, reject) => {
    const req = indexedDB.open(name)
    req.onsuccess = () =>
      resolve(req.result.transaction('documents', 'readwrite').objectStore('documents'))
    req.onerror = () => reject(req.error)
  })

// fake-indexeddb types forceCloseDatabase's argument as the class, not an instance
const isForceClosable = (db: unknown): db is typeof IDBDatabase => db instanceof FakeDatabase

const call = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })

describe('indexeddb store', () => {
  it('returns empty on a fresh db', async () => {
    expect(await createIndexedDbStore('t-empty').load()).toEqual({ status: 'empty' })
  })

  it('round trips a document', async () => {
    const store = createIndexedDbStore('t-round')
    await store.save(doc)
    const res = await store.load()
    if (res.status !== 'ok') throw new Error(res.status)
    expect(res.document.width).toBe(16)
    expect(res.document.height).toBe(16)
    expect(res.document.palette).toEqual(doc.palette)
    expect(res.document.fps).toBe(12)
    expect(res.document.layers.map((l) => l.name)).toEqual(['Layer a', 'Layer b'])
    res.document.layers.forEach((l, i) => {
      expect(l.cels).toEqual(doc.layers[i]?.cels)
    })
  })

  it.each(['{nope', 42])('treats %j as corrupt and keeps a backup', async (bad) => {
    const name = `t-corrupt-${typeof bad}`
    const store = createIndexedDbStore(name)
    await store.save(doc)
    const raw = await rawStore(name)
    raw.put(bad, 'autosave')
    const res = await store.load()
    expect(res.status).toBe('corrupt')
    if (res.status === 'corrupt') expect(res.message.length).toBeGreaterThan(0)
    const check = await rawStore(name)
    const keys = await call(check.getAllKeys())
    expect(keys).not.toContain('autosave')
    const backup = keys.find((k) => String(k).startsWith('autosave-backup-'))
    if (backup === undefined) throw new Error('no backup')
    expect(await call(check.get(backup))).toBe(bad)
  })

  it('keeps a save that lands while a corrupt load is parsing', async () => {
    const name = 't-race'
    const store = createIndexedDbStore(name)
    await store.save(doc)
    const raw = await rawStore(name)
    raw.put('{nope', 'autosave')
    let release = () => {}
    gate.parse = new Promise<void>((resolve) => {
      release = resolve
    })
    const loading = store.load()
    await store.save(doc)
    release()
    await loading
    gate.parse = Promise.resolve()
    expect((await createIndexedDbStore(name).load()).status).toBe('ok')
  })

  it('retries after a failed open', async () => {
    const name = 't-flaky'
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open(name, 2)
      req.onupgradeneeded = () => req.result.createObjectStore('documents')
      req.onsuccess = () => {
        req.result.close()
        resolve()
      }
      req.onerror = () => reject(req.error)
    })
    const store = createIndexedDbStore(name)
    await expect(store.load()).rejects.toBeDefined()
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.deleteDatabase(name)
      req.onsuccess = () => resolve()
      req.onerror = () => reject(req.error)
    })
    expect(await store.load()).toEqual({ status: 'empty' })
  })

  it('finishes saves in call order', async () => {
    const store = createIndexedDbStore('t-order')
    const newer = { ...doc, palette: ['#0000ffff'] }
    let release = () => {}
    gate.toV2 = new Promise<void>((resolve) => {
      release = resolve
    })
    const first = store.save(doc)
    const second = store.save(newer)
    await new Promise((resolve) => setTimeout(resolve, 30))
    release()
    await Promise.all([first, second])
    const res = await store.load()
    if (res.status !== 'ok') throw new Error(res.status)
    expect(res.document.palette).toEqual(['#0000ffff'])
  })

  it('rejects a failed save and still runs the next one', async () => {
    const store = createIndexedDbStore('t-fail')
    gate.failNext = true
    await expect(store.save(doc)).rejects.toThrow('boom')
    await store.save(doc)
    expect((await store.load()).status).toBe('ok')
  })

  it('reopens after the connection closes', async () => {
    const opened: IDBDatabase[] = []
    const realOpen = indexedDB.open.bind(indexedDB)
    const spy = vi.spyOn(indexedDB, 'open').mockImplementation((name, version) => {
      const req = realOpen(name, version)
      req.addEventListener('success', () => opened.push(req.result))
      return req
    })
    const store = createIndexedDbStore('t-close')
    await store.load()
    const first = opened[0]
    if (!isForceClosable(first)) throw new Error('no connection')
    forceCloseDatabase(first)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(await store.load()).toEqual({ status: 'empty' })
    expect(opened).toHaveLength(2)
    spy.mockRestore()
  })
})
