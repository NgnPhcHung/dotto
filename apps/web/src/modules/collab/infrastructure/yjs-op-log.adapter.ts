import { LIMITS, PixelOpSchema } from '@dotto/contract'
import * as Y from 'yjs'
import { err, ok, type Result } from '../../../shared/result.ts'
import type { OpLog } from '../application/op-log.port.ts'
import { type LogChange, resolveTail } from '../domain/op-log.ts'

export type YjsOpLogDeps = {
  pending: () => ReadonlyMap<string, ReadonlySet<number>>
  now: () => number
}

type ArrayDelta = Y.YArrayEvent<unknown>['changes']['delta']
type StaleRun = { start: number; count: number }

const LOG_NAME = 'log'
const LOAD_ORIGIN = Symbol('load')
const COMPACT_ABOVE_ENTRIES = 2_000
const COMPACT_AFTER_MS = 30_000
// Live updates only, for client sections, structs and entries alike; a join snapshot (loadState)
// has no entry cap and keeps LIMITS.maxPeerMessageBytes.
const LIVE_MAX_ENTRIES = 64
// One live op of maxLiveOpPixels: 4-byte index + 4-byte color per pixel, plus the entry framing.
const LIVE_MAX_BYTES = 8 * LIMITS.maxLiveOpPixels + 1_024

// -- Byte conversion --

// shortcut: Uint32Array bytes use the platform byte order (little-endian on every browser we target); switch to DataView if a big-endian peer appears.
const toBytes = (values: Uint32Array): Uint8Array => new Uint8Array(values.slice().buffer)

// lib0 can return a view at any byte offset; slice() gives an aligned copy at offset 0.
const toUint32 = (bytes: Uint8Array): Uint32Array => new Uint32Array(bytes.slice().buffer)

const decodeOp = (entry: unknown): LogChange | null => {
  const parsed = PixelOpSchema.safeParse(entry)
  if (!parsed.success) return null

  const { l, f, i, c } = parsed.data
  return { layerId: l, frame: f, indices: toUint32(i), colors: toUint32(c) }
}

// -- Update checks --

const ENTRY_CAP_REACHED = Symbol('entry cap reached')
// Yjs V1 info byte: the low 5 bits name the struct content, 0 is a GC struct and exactly 10 is a Skip.
const CONTENT_BITS = 0b11111
const SKIP_INFO = 10
// A peer only sends GC structs and items that hold pushed entries (8, ContentAny) or deleted ones
// (1, ContentDeleted). Text, JSON, binary, embeds, format marks, types and subdocs never come
// from the app, and some of them parse a whole JSON string before any count could stop them.
const PEER_CONTENT = new Set([0, 1, 8])

// parseUpdateMeta reads the structs one at a time and keeps none. Its decoder calls readClient once
// per client section, readInfo once per struct (even a zero-length one) and readLen for every GC,
// deleted and pushed length before the content is built, so the counts below stop the read at the
// cap. Every entry also has to pass PixelOpSchema here, so a bad one is never applied or relayed.
// Throws on content a peer never sends; the caller reports that as an invalid update.
const isOverEntryCap = (bytes: Uint8Array): boolean => {
  let sections = 0
  let structs = 0
  let entries = 0
  class LiveUpdateDecoder extends Y.UpdateDecoderV1 {
    readClient(): number {
      sections += 1
      if (sections > LIVE_MAX_ENTRIES) throw ENTRY_CAP_REACHED
      return super.readClient()
    }
    readInfo(): number {
      structs += 1
      if (structs > LIVE_MAX_ENTRIES) throw ENTRY_CAP_REACHED
      const info = super.readInfo()
      if (info !== SKIP_INFO && !PEER_CONTENT.has(info & CONTENT_BITS))
        throw new Error('Content a peer never sends')
      return info
    }
    readLen(): number {
      const length = super.readLen()
      entries += length
      if (entries > LIVE_MAX_ENTRIES) throw ENTRY_CAP_REACHED
      return length
    }
    readAny(): unknown {
      const entry: unknown = super.readAny()
      if (!PixelOpSchema.safeParse(entry).success) throw new Error('Entry fails PixelOpSchema')
      return entry
    }
  }

  try {
    Y.parseUpdateMetaV2(bytes, LiveUpdateDecoder)
    return false
  } catch (error) {
    if (error === ENTRY_CAP_REACHED) return true
    throw error
  }
}

// A throw inside a Yjs observer or update handler skips Yjs's transaction cleanup, and the doc
// then stops emitting for good. Rethrow outside Yjs so the error is still reported.
const callIsolated = (call: () => void): void => {
  try {
    call()
  } catch (error) {
    queueMicrotask(() => {
      throw error
    })
  }
}

// -- Delta walking --

const insertedPositions = (delta: ArrayDelta): number[] => {
  const positions: number[] = []
  let cursor = 0
  for (const step of delta) {
    if (step.retain !== undefined) cursor += step.retain
    if (Array.isArray(step.insert)) {
      for (let n = 0; n < step.insert.length; n++) positions.push(cursor + n)
      cursor += step.insert.length
    }
  }
  return positions
}

// Positions in `arrivals` follow the log before the change; the result follows it after.
const trackArrivals = (arrivals: readonly number[], delta: ArrayDelta, time: number): number[] => {
  let next: number[] = []
  let cursor = 0
  for (const step of delta) {
    if (step.retain !== undefined) {
      next = next.concat(arrivals.slice(cursor, cursor + step.retain))
      cursor += step.retain
    }
    if (step.delete !== undefined) cursor += step.delete
    if (Array.isArray(step.insert))
      next = next.concat(new Array<number>(step.insert.length).fill(time))
  }
  return next.concat(arrivals.slice(cursor))
}

// A join snapshot is not checked entry by entry, so invalid entries can still be in the log. They
// are dropped before positions are counted, so every tab builds the same tail.
const buildTail = (
  entries: readonly unknown[],
  first: number,
  inserted: ReadonlySet<number>,
): { tail: LogChange[]; insertedInTail: Set<number> } => {
  const tail: LogChange[] = []
  const insertedInTail = new Set<number>()
  entries.forEach((entry, offset) => {
    const op = decodeOp(entry)
    if (!op) return

    if (inserted.has(first + offset)) insertedInTail.add(tail.length)
    tail.push(op)
  })
  return { tail, insertedInTail }
}

// Consecutive positions of entries that arrived before `cutoff`, in log order.
const staleRuns = (arrivals: readonly number[], cutoff: number): StaleRun[] => {
  const runs: StaleRun[] = []
  arrivals.forEach((arrival, position) => {
    if (arrival >= cutoff) return

    const last = runs.at(-1)
    if (last && last.start + last.count === position) last.count++
    else runs.push({ start: position, count: 1 })
  })
  return runs
}

// -- Adapter --

export const createYjsOpLog = ({ pending, now }: YjsOpLogDeps): OpLog => {
  const doc = new Y.Doc()
  const log = doc.getArray<unknown>(LOG_NAME)
  // Clock time each entry reached this tab, parallel to the log positions.
  let arrivals: readonly number[] = []
  const remoteListeners = new Set<(changes: LogChange[]) => void>()

  const emitRemoteChanges = (delta: ArrayDelta): void => {
    const positions = insertedPositions(delta)
    const first = positions[0]
    if (first === undefined) return

    const { tail, insertedInTail } = buildTail(log.slice(first), first, new Set(positions))
    const changes = resolveTail(tail, insertedInTail, pending())
    if (changes.length === 0) return

    for (const listener of remoteListeners) callIsolated(() => listener(changes))
  }

  const observer = (event: Y.YArrayEvent<unknown>): void => {
    const { delta } = event.changes
    arrivals = trackArrivals(arrivals, delta, now())
    if (typeof event.transaction.origin === 'number') emitRemoteChanges(delta)
  }
  log.observe(observer)

  const applyCapped = (bytes: Uint8Array, origin: number | symbol): Result<void> => {
    const isLive = origin !== LOAD_ORIGIN
    const maxBytes = isLive ? LIVE_MAX_BYTES : LIMITS.maxPeerMessageBytes
    if (bytes.byteLength > maxBytes) return err('Update is too large')

    try {
      if (isLive && isOverEntryCap(bytes)) return err('Update has too many entries')

      Y.applyUpdate(doc, bytes, origin)
      // Peers send in order and a snapshot is complete, so an update that needs history this doc
      // lacks is hostile or broken. The complete part before the gap is already applied.
      if (doc.store.pendingStructs || doc.store.pendingDs) return err('Update has missing history')
    } catch {
      return err('Update is not valid')
    } finally {
      // Yjs keeps the pending part (even when it throws later in the update), retries it on every
      // update and copies it into encodeState; drop it on every path.
      doc.store.pendingStructs = null
      doc.store.pendingDs = null
    }
    return ok(undefined)
  }

  return {
    push({ layerId, frame, indices, colors }) {
      log.push([{ l: layerId, f: frame, i: toBytes(indices), c: toBytes(colors) }])
    },
    applyUpdate: applyCapped,
    onUpdate(listener) {
      const handler = (update: Uint8Array, origin: unknown): void => {
        if (origin === LOAD_ORIGIN) return

        callIsolated(() => listener(update, typeof origin === 'number' ? origin : null))
      }
      doc.on('update', handler)
      return () => doc.off('update', handler)
    },
    onRemoteChanges(listener) {
      remoteListeners.add(listener)
      return () => remoteListeners.delete(listener)
    },
    encodeState: () => Y.encodeStateAsUpdate(doc),
    loadState: (state) => applyCapped(state, LOAD_ORIGIN),
    compact(time) {
      if (log.length <= COMPACT_ABOVE_ENTRIES) return

      // shortcut: assumes no guest lags 30 s behind the host; switch to per-guest acks if tabs drift apart.
      // Last run first, so deleting it does not shift the positions of the runs before it.
      const runs = staleRuns(arrivals, time - COMPACT_AFTER_MS).reverse()
      doc.transact(() => {
        for (const { start, count } of runs) log.delete(start, count)
      })
    },
    destroy() {
      log.unobserve(observer)
      remoteListeners.clear()
      doc.destroy()
    },
  }
}
