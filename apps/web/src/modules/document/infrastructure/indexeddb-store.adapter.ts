import type { DocumentStore } from '../../editor/editor.public.ts'
import { parseDocumentText, toDocumentV1 } from '../application/document.mapper.ts'

const STORE = 'documents'
const KEY = 'autosave'

const request = <T>(req: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })

const done = (tx: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
  })

const openDb = (name: string): Promise<IDBDatabase> => {
  const req = indexedDB.open(name, 1)
  req.onupgradeneeded = () => req.result.createObjectStore(STORE)
  return request(req)
}

export const createIndexedDbStore = (dbName = 'pixel-drawer'): DocumentStore => {
  let db: Promise<IDBDatabase> | undefined
  const open = () => {
    db ??= openDb(dbName).then(
      (d) => {
        d.onclose = () => {
          db = undefined
        }
        return d
      },
      (e: unknown) => {
        db = undefined
        throw e
      },
    )
    return db
  }

  let chain: Promise<unknown> = Promise.resolve()
  const write = async (doc: Parameters<DocumentStore['save']>[0]) => {
    const text = JSON.stringify(await toDocumentV1(doc))
    const tx = (await open()).transaction(STORE, 'readwrite')
    tx.objectStore(STORE).put(text, KEY)
    await done(tx)
  }

  return {
    save(doc) {
      const run = chain.then(() => write(doc))
      chain = run.catch(() => undefined)
      return run
    },
    async load() {
      const raw: unknown = await request(
        (await open()).transaction(STORE, 'readonly').objectStore(STORE).get(KEY),
      )
      if (raw === undefined) return { status: 'empty' }
      const parsed =
        typeof raw === 'string'
          ? await parseDocumentText(raw)
          : { ok: false as const, error: 'The saved document is not text.' }
      if (parsed.ok) return { status: 'ok', document: parsed.value }
      const tx = (await open()).transaction(STORE, 'readwrite')
      const store = tx.objectStore(STORE)
      store.put(raw, `autosave-backup-${new Date().toISOString()}`)
      const current = store.get(KEY)
      // only drop the value we read; a save may have replaced it while we parsed
      current.onsuccess = () => {
        if (
          current.result === raw ||
          (typeof raw !== 'string' && typeof current.result !== 'string')
        )
          store.delete(KEY)
      }
      await done(tx)
      return { status: 'corrupt', message: parsed.error }
    },
  }
}
