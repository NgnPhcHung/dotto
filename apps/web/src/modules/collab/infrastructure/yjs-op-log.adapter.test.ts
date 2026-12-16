import { LIMITS } from '@dotto/contract'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import type { OpLog } from '../application/op-log.port.ts'
import { celKey, type LogChange } from '../domain/op-log.ts'
import { createYjsOpLog } from './yjs-op-log.adapter.ts'

const RED = 0xff0000ff
const BLUE = 0x0000ffff
const GREEN = 0x00ff00ff
const PIXEL_3_3 = 3 * 32 + 3
// Mirrors the adapter: one live op of maxLiveOpPixels (8 bytes per pixel) plus framing.
const LIVE_UPDATE_MAX_BYTES = 8 * LIMITS.maxLiveOpPixels + 1_024

// A tab: its op log, its pixels ("layer:frame/index" -> color) and its unflushed local pixels.
type Tab = {
  log: OpLog
  pixels: Map<string, number>
  pending: Map<string, Set<number>>
  outbox: Uint8Array[]
  remoteCalls: number
  clock: { time: number }
}

const tabs: Tab[] = []

const writePixels = (pixels: Map<string, number>, change: LogChange): void => {
  change.indices.forEach((index, n) => {
    pixels.set(`${celKey(change.layerId, change.frame)}/${index}`, change.colors[n] ?? 0)
  })
}

const openTab = (): Tab => {
  const pending = new Map<string, Set<number>>()
  const clock = { time: 0 }
  const log = createYjsOpLog({ pending: () => pending, now: () => clock.time })
  const tab: Tab = { log, pixels: new Map(), pending, outbox: [], remoteCalls: 0, clock }
  log.onUpdate((update, from) => {
    if (from === null) tab.outbox.push(update)
  })
  log.onRemoteChanges((changes) => {
    tab.remoteCalls++
    for (const change of changes) writePixels(tab.pixels, change)
  })
  tabs.push(tab)
  return tab
}

const change = (
  indices: readonly number[],
  colors: readonly number[],
  layerId = 'bg',
): LogChange => ({
  layerId,
  frame: 0,
  indices: Uint32Array.from(indices),
  colors: Uint32Array.from(colors),
})

const paint = (tab: Tab, painted: LogChange): void => {
  writePixels(tab.pixels, painted)
  tab.log.push(painted)
}

// Draws without flushing: the pixels stay in the pending buffer.
const paintPending = (tab: Tab, painted: LogChange): void => {
  writePixels(tab.pixels, painted)
  const key = celKey(painted.layerId, painted.frame)
  const cel = tab.pending.get(key) ?? new Set()
  for (const index of painted.indices) cel.add(index)
  tab.pending.set(key, cel)
}

const flush = (tab: Tab, painted: LogChange): void => {
  tab.pending.clear()
  tab.log.push(painted)
}

const deliver = (from: Tab, to: Tab, slot: number): void => {
  for (const update of from.outbox.splice(0)) expect(to.log.applyUpdate(update, slot).ok).toBe(true)
}

const pixelAt = (tab: Tab, index: number): number | undefined => tab.pixels.get(`bg:0/${index}`)

const storedEntries = (log: OpLog): unknown[] => {
  const doc = new Y.Doc()
  Y.applyUpdate(doc, log.encodeState())
  return doc.getArray('log').toArray()
}

const logLength = (log: OpLog): number => storedEntries(log).length

// Listener errors are rethrown in a microtask; keep them here so the test can check them.
const catchRethrows = (): Array<() => void> => {
  const rethrows: Array<() => void> = []
  vi.stubGlobal('queueMicrotask', (callback: () => void) => {
    rethrows.push(callback)
  })
  return rethrows
}

// Wire bytes as another client would write them, so the test can put any entry in the log.
const rawUpdate = (entries: readonly unknown[], clientId?: number): Uint8Array => {
  const doc = new Y.Doc()
  if (clientId !== undefined) doc.clientID = clientId
  doc.getArray<unknown>('log').push([...entries])
  return Y.encodeStateAsUpdate(doc)
}

const bytes = (values: readonly number[]): Uint8Array =>
  new Uint8Array(Uint32Array.from(values).buffer)

afterEach(() => {
  vi.unstubAllGlobals()
  for (const tab of tabs.splice(0)) tab.log.destroy()
})

describe('createYjsOpLog', () => {
  it('C-1: two tabs paint different pixels, both tabs end with both strokes', () => {
    const a = openTab()
    const b = openTab()

    paint(a, change([1, 2], [RED, RED]))
    paint(b, change([7], [BLUE]))
    deliver(a, b, 0)
    deliver(b, a, 1)

    expect([pixelAt(a, 1), pixelAt(a, 2), pixelAt(a, 7)]).toEqual([RED, RED, BLUE])
    expect(b.pixels).toEqual(a.pixels)
  })

  it.each([
    ['A first', true],
    ['B first', false],
  ])(
    'C-2: concurrent red and blue on one pixel, delivered %s, both tabs end equal',
    (_, aFirst) => {
      const a = openTab()
      const b = openTab()

      paint(a, change([PIXEL_3_3], [RED]))
      paint(b, change([PIXEL_3_3], [BLUE]))
      if (aFirst) {
        deliver(a, b, 0)
        deliver(b, a, 1)
      } else {
        deliver(b, a, 1)
        deliver(a, b, 0)
      }

      expect(pixelAt(a, PIXEL_3_3)).toBe(pixelAt(b, PIXEL_3_3))
    },
  )

  it('C-2: a remote op on a pixel drawn locally but not flushed leaves it, then the flush wins on both tabs', () => {
    const a = openTab()
    const b = openTab()

    paint(a, change([PIXEL_3_3, 4], [RED, RED]))
    paintPending(b, change([PIXEL_3_3], [BLUE]))
    deliver(a, b, 0)
    flush(b, change([PIXEL_3_3], [BLUE]))
    deliver(b, a, 1)

    expect([pixelAt(b, PIXEL_3_3), pixelAt(b, 4)]).toEqual([BLUE, RED])
    expect(a.pixels).toEqual(b.pixels)
  })

  it('push: does not report a local change as remote and stores a copy of the arrays', () => {
    const a = openTab()
    const painted = change([5], [GREEN])

    a.log.push(painted)
    painted.colors[0] = RED

    expect(a.remoteCalls).toBe(0)
    expect(storedEntries(a.log)).toEqual([{ l: 'bg', f: 0, i: bytes([5]), c: bytes([GREEN]) }])
  })

  it('onUpdate: a listener that throws still gets the next push, a peer applies both, and the error is rethrown', () => {
    const a = openTab()
    const b = openTab()
    const rethrows = catchRethrows()
    const sendFailed = new Error('send failed')
    let sends = 0
    a.log.onUpdate(() => {
      sends++
      throw sendFailed
    })

    paint(a, change([1], [RED]))
    paint(a, change([2], [BLUE]))
    deliver(a, b, 0)

    expect(sends).toBe(2)
    expect([pixelAt(b, 1), pixelAt(b, 2)]).toEqual([RED, BLUE])
    expect(rethrows).toHaveLength(2)
    expect(rethrows[0]).toThrow(sendFailed)
  })

  it('onRemoteChanges: a listener that throws leaves applyUpdate ok and the next remote update is still emitted', () => {
    const a = openTab()
    const b = openTab()
    const rethrows = catchRethrows()
    const drawFailed = new Error('draw failed')
    b.log.onRemoteChanges(() => {
      throw drawFailed
    })

    paint(a, change([1], [RED]))
    deliver(a, b, 0)
    paint(a, change([2], [BLUE]))
    deliver(a, b, 0)

    expect(b.remoteCalls).toBe(2)
    expect([pixelAt(b, 1), pixelAt(b, 2)]).toEqual([RED, BLUE])
    expect(rethrows).toHaveLength(2)
    expect(rethrows[0]).toThrow(drawFailed)
  })

  it('onUpdate: reports a remote update with the slot it came from', () => {
    const a = openTab()
    const b = openTab()
    const seen: Array<number | null> = []
    b.log.onUpdate((_, from) => seen.push(from))

    paint(a, change([1], [RED]))
    deliver(a, b, 3)

    expect(seen).toEqual([3])
  })

  it.each([
    {
      method: 'applyUpdate',
      cap: LIVE_UPDATE_MAX_BYTES,
      apply: (log: OpLog, update: Uint8Array) => log.applyUpdate(update, 0),
    },
    {
      method: 'loadState',
      cap: LIMITS.maxPeerMessageBytes,
      apply: (log: OpLog, update: Uint8Array) => log.loadState(update),
    },
  ])(
    'C-4: $method accepts an empty update of exactly $cap bytes and rejects one byte more',
    ({ cap, apply }) => {
      const b = openTab()

      const atCap = apply(b.log, new Uint8Array(cap))
      const overCap = apply(b.log, new Uint8Array(cap + 1))

      expect(atCap.ok).toBe(true)
      expect(overCap).toEqual({ ok: false, error: 'Update is too large' })
      expect(logLength(b.log)).toBe(0)
    },
  )

  const bigEntry = (pixels: number) => ({
    l: 'bg',
    f: 0,
    i: new Uint8Array(4 * pixels),
    c: new Uint8Array(4 * pixels),
  })

  it('C-4: a live push of maxLiveOpPixels pixels with the longest layer id and last frame reaches a peer', () => {
    const a = openTab()
    const b = openTab()
    const layerId = 'x'.repeat(12)
    const frame = LIMITS.maxFrames - 1
    const pixels = LIMITS.maxLiveOpPixels
    const indices = Uint32Array.from({ length: pixels }, (_, n) => n)

    a.log.push({ layerId, frame, indices: indices.slice(0, 1), colors: Uint32Array.of(RED) })
    a.log.push({ layerId, frame, indices, colors: indices.map(() => RED) })
    deliver(a, b, 0)

    expect(b.pixels.size).toBe(pixels)
    expect(b.pixels.get(`${celKey(layerId, frame)}/${pixels - 1}`)).toBe(RED)
  })

  it('C-4: a live update over the byte cap is rejected and the log stays as it was', () => {
    const b = openTab()
    b.log.applyUpdate(rawUpdate([valid], 5), 0)

    const result = b.log.applyUpdate(rawUpdate([bigEntry(66_000)], 6), 0)

    expect(result).toEqual({ ok: false, error: 'Update is too large' })
    expect(logLength(b.log)).toBe(1)
    expect([...b.pixels]).toEqual([['bg:0/6', GREEN]])
  })

  it('C-4: a full-canvas op is too large live', () => {
    const b = openTab()

    const result = b.log.applyUpdate(rawUpdate([bigEntry(LIMITS.maxSide ** 2)]), 0)

    expect(result).toEqual({ ok: false, error: 'Update is too large' })
    expect(logLength(b.log)).toBe(0)
  })

  it('loadState: a snapshot of several maxLiveOpPixels entries loads', () => {
    const c = openTab()
    const entries = [1, 2, 3].map(() => bigEntry(LIMITS.maxLiveOpPixels))

    const loaded = c.log.loadState(rawUpdate(entries, 4))

    expect(loaded.ok).toBe(true)
    expect(logLength(c.log)).toBe(3)
  })

  it('C-4: applyUpdate accepts 64 entries, rejects 65 and leaves the log unchanged', () => {
    const b = openTab()

    const entry = { l: 'bg', f: 0, i: bytes([1]), c: bytes([RED]) }

    const atCap = b.log.applyUpdate(rawUpdate(new Array(64).fill(entry), 1), 0)
    const overCap = b.log.applyUpdate(rawUpdate(new Array(65).fill(entry), 2), 0)

    expect(atCap.ok).toBe(true)
    expect(overCap).toEqual({ ok: false, error: 'Update has too many entries' })
    expect(logLength(b.log)).toBe(64)
  })

  it('C-4: entries are summed over all clients of one update, so 33 + 32 is rejected', () => {
    const b = openTab()
    const entry = { l: 'bg', f: 0, i: bytes([1]), c: bytes([RED]) }
    const twoClients = Y.mergeUpdates([
      rawUpdate(new Array(33).fill(entry), 1),
      rawUpdate(new Array(32).fill(entry), 2),
    ])

    const result = b.log.applyUpdate(twoClients, 0)

    expect(result).toEqual({ ok: false, error: 'Update has too many entries' })
    expect(logLength(b.log)).toBe(0)
  })

  it.each([
    [
      '65 deleted entries in the log',
      (doc: Y.Doc) => {
        doc.getArray('log').push(new Array(65).fill(0))
        doc.getArray('log').delete(0, 65)
      },
    ],
    [
      '65 deleted items, each in its own root type',
      (doc: Y.Doc) => {
        for (let n = 0; n < 65; n++) {
          doc.getArray(`root${n}`).push([0])
          doc.getArray(`root${n}`).delete(0, 1)
        }
      },
    ],
  ])(
    'C-4: an update of %s counts every struct, is rejected, and a later update still applies',
    (_, write) => {
      const a = openTab()
      const b = openTab()
      const sender = new Y.Doc()
      write(sender)

      const result = b.log.applyUpdate(Y.encodeStateAsUpdate(sender), 1)
      paint(a, change([9], [RED]))
      deliver(a, b, 0)

      expect(result).toEqual({ ok: false, error: 'Update has too many entries' })
      expect(pixelAt(b, 9)).toBe(RED)
      expect(logLength(b.log)).toBe(1)
    },
  )

  // Yjs V1 layout: client sections (all for client 77, from clock 0) of GC structs, then an empty
  // delete set. Senders never build these, so the bytes are written by hand.
  const encodeGcUpdate = (sections: number, structs: number, length: number): Uint8Array => {
    const encoder = new Y.UpdateEncoderV1()
    encoder.writeLen(sections)
    for (let s = 0; s < sections; s++) {
      encoder.writeLen(structs)
      encoder.writeClient(77)
      encoder.writeLen(0)
      for (let n = 0; n < structs; n++) {
        encoder.writeInfo(0)
        encoder.writeLen(length)
      }
    }
    encoder.writeLen(0)
    return encoder.toUint8Array()
  }

  // Yjs V1 layout: one item for client 77 at the start of the log, with hand-written content.
  const encodeLogItem = (
    contentRef: number,
    writeContent: (encoder: Y.UpdateEncoderV1) => void,
  ): Uint8Array => {
    const encoder = new Y.UpdateEncoderV1()
    encoder.writeLen(1) // client sections
    encoder.writeLen(1) // structs
    encoder.writeClient(77)
    encoder.writeLen(0) // clock
    encoder.writeInfo(contentRef)
    encoder.writeParentInfo(true)
    encoder.writeString('log')
    writeContent(encoder)
    encoder.writeLen(0) // delete set
    return encoder.toUint8Array()
  }

  // One pushed item (ContentAny) that holds `count` valid entries.
  const encodeEntryFlood = (count: number): Uint8Array =>
    encodeLogItem(8, (encoder) => {
      const entry = { l: 'bg', f: 0, i: bytes([1]), c: bytes([RED]) }
      encoder.writeLen(count)
      for (let n = 0; n < count; n++) encoder.writeAny(entry)
    })

  it.each([
    ['65 zero-length GC structs', encodeGcUpdate(1, 65, 0)],
    ['65 sections of the same client', encodeGcUpdate(65, 1, 1)],
    ['65 empty client sections', encodeGcUpdate(65, 0, 0)],
  ])('C-4: an update of %s adds no entries but is rejected by its count', (_, flood) => {
    const a = openTab()
    const b = openTab()

    const result = b.log.applyUpdate(flood, 1)
    paint(a, change([9], [RED]))
    deliver(a, b, 0)

    expect(result).toEqual({ ok: false, error: 'Update has too many entries' })
    expect(pixelAt(b, 9)).toBe(RED)
  })

  it.each([
    ['250K GC structs', () => encodeGcUpdate(1, 250_000, 1)],
    ['one pushed item of 10K valid entries', () => encodeEntryFlood(10_000)],
  ])('C-4: a large update of %s is rejected by its count', (_, encode) => {
    const b = openTab()
    const flood = encode()

    const result = b.log.applyUpdate(flood, 1)

    expect(flood.byteLength).toBeLessThanOrEqual(LIVE_UPDATE_MAX_BYTES)
    expect(result).toEqual({ ok: false, error: 'Update has too many entries' })
  })

  it('C-4: an update with a clock gap is rejected as missing history, keeps its part before the gap and leaves nothing pending', () => {
    const b = openTab()
    const sender = new Y.Doc()
    const pushEntry = (index: number): Uint8Array => {
      const seen = Y.encodeStateVector(sender)
      sender.getArray<unknown>('log').push([{ l: 'bg', f: 0, i: bytes([index]), c: bytes([RED]) }])
      return Y.encodeStateAsUpdate(sender, seen)
    }
    const entry1 = pushEntry(1)
    const entry2 = pushEntry(2)
    const entry3 = pushEntry(3)

    const result = b.log.applyUpdate(Y.mergeUpdates([entry1, entry3]), 1)
    const filled = b.log.applyUpdate(entry2, 1)

    expect(result).toEqual({ ok: false, error: 'Update has missing history' })
    expect(filled.ok).toBe(true)
    expect([...b.pixels.keys()]).toEqual(['bg:0/1', 'bg:0/2'])
    expect(logLength(b.log)).toBe(2)
  })

  it('C-4: 65 entries sent before entry 0 are rejected, and every entry the host takes reaches a guest', () => {
    const peer = openTab()
    const host = openTab()
    const guest = openTab()
    for (let n = 0; n < 66; n++) peer.log.push(change([n], [RED]))
    const sent = peer.outbox.splice(0)
    const relays: Uint8Array[] = []
    host.log.onUpdate((update) => relays.push(update))

    const results = [...sent.slice(1), ...sent.slice(0, 1)].map((u) => host.log.applyUpdate(u, 1))
    paint(host, change([7], [BLUE]))
    const relayed = relays.map((update) => guest.log.applyUpdate(update, 0))

    expect(results.slice(0, 65)).toEqual(
      new Array(65).fill({ ok: false, error: 'Update has missing history' }),
    )
    expect(results[65]?.ok).toBe(true)
    expect(relayed.every((r) => r.ok)).toBe(true)
    expect([pixelAt(guest, 0), pixelAt(guest, 1), pixelAt(guest, 7)]).toEqual([
      RED,
      undefined,
      BLUE,
    ])
  })

  it('C-4: 65 entries cut by one byte before entry 0 leave nothing pending, and the host relays only what it takes', () => {
    const peer = openTab()
    const host = openTab()
    const guest = openTab()
    for (let n = 0; n < 66; n++) peer.log.push(change([n], [RED]))
    const sent = peer.outbox.splice(0)
    const relays: Uint8Array[] = []
    host.log.onUpdate((update) => relays.push(update))
    const emptyState = host.log.encodeState().byteLength

    // The cut byte is the delete set: Yjs has already parked the entry as pending when it throws.
    const results = sent.slice(1).map((u) => host.log.applyUpdate(u.slice(0, -1), 1))
    const stateAfterCuts = host.log.encodeState().byteLength
    const first = host.log.applyUpdate(sent[0] ?? new Uint8Array(), 1)
    paint(host, change([7], [BLUE]))
    const later = host.log.applyUpdate(
      rawUpdate([{ l: 'bg', f: 0, i: bytes([8]), c: bytes([GREEN]) }], 9),
      2,
    )
    const relayed = relays.map((update) => guest.log.applyUpdate(update, 0))

    expect(results).toEqual(new Array(65).fill({ ok: false, error: 'Update is not valid' }))
    expect(stateAfterCuts).toBe(emptyState)
    expect([first.ok, later.ok]).toEqual([true, true])
    expect(relayed.every((r) => r.ok)).toBe(true)
    expect([0, 1, 7, 8].map((index) => pixelAt(guest, index))).toEqual([
      RED,
      undefined,
      BLUE,
      GREEN,
    ])
  })

  it('C-4: a delete of entries this tab never got is rejected and does not wait for them', () => {
    const b = openTab()
    const sender = new Y.Doc()
    sender.getArray<unknown>('log').push([{ l: 'bg', f: 0, i: bytes([1]), c: bytes([RED]) }])
    const insert = Y.encodeStateAsUpdate(sender)
    const seen = Y.encodeStateVector(sender)
    sender.getArray('log').delete(0, 1)
    const deletion = Y.encodeStateAsUpdate(sender, seen)

    const refused = b.log.applyUpdate(deletion, 1)
    const inserted = b.log.applyUpdate(insert, 1)

    expect(refused).toEqual({ ok: false, error: 'Update has missing history' })
    expect(inserted.ok).toBe(true)
    expect(logLength(b.log)).toBe(1)
  })

  it('C-4: garbage bytes are rejected, and later valid updates still apply', () => {
    const a = openTab()
    const b = openTab()

    const result = b.log.applyUpdate(Uint8Array.from([0xff, 0xff, 0xff, 0xff, 0x01, 0x02]), 0)
    paint(a, change([9], [RED]))
    deliver(a, b, 0)

    expect(result).toEqual({ ok: false, error: 'Update is not valid' })
    expect(pixelAt(b, 9)).toBe(RED)
  })

  const valid = { l: 'bg', f: 0, i: bytes([6]), c: bytes([GREEN]) }
  const prototypeTrick: unknown = JSON.parse('{"__proto__": {"l": "bg", "f": 0}}')

  it.each([
    ['an unknown key', { ...valid, i: bytes([1]), role: 'admin' }],
    ['a prototype trick', prototypeTrick],
    ['a bad layer id', { ...valid, i: bytes([2]), l: 'Not A Layer' }],
    ['unaligned bytes', { ...valid, i: new Uint8Array(3), c: new Uint8Array(3) }],
    ['an array of empty objects', new Array(1_000).fill({})],
  ])(
    'C-4: an update with an entry of %s after a valid one is rejected, stored nowhere and not relayed',
    (_, invalid) => {
      const b = openTab()
      const relays: Uint8Array[] = []
      b.log.onUpdate((update) => relays.push(update))

      const result = b.log.applyUpdate(rawUpdate([valid, invalid], 5), 0)
      const later = b.log.applyUpdate(rawUpdate([valid], 6), 0)

      expect(result).toEqual({ ok: false, error: 'Update is not valid' })
      expect(later.ok).toBe(true)
      expect(relays).toHaveLength(1)
      expect(logLength(b.log)).toBe(1)
      expect([...b.pixels]).toEqual([['bg:0/6', GREEN]])
    },
  )

  it.each([
    ['a text character', (doc: Y.Doc) => doc.getText('text').insert(0, 'a')],
    ['a binary entry', (doc: Y.Doc) => doc.getArray('log').push([bytes([1])])],
    [
      'format marks around one character',
      (doc: Y.Doc) => {
        doc.getText('text').insert(0, 'a')
        doc.getText('text').format(0, 1, { bold: true })
      },
    ],
  ])('C-4: an update with %s, content a peer never sends, is rejected', (_, write) => {
    const b = openTab()
    const sender = new Y.Doc()
    write(sender)

    const result = b.log.applyUpdate(Y.encodeStateAsUpdate(sender), 1)
    const later = b.log.applyUpdate(rawUpdate([valid], 6), 0)

    expect(result).toEqual({ ok: false, error: 'Update is not valid' })
    expect(later.ok).toBe(true)
    expect(logLength(b.log)).toBe(1)
  })

  // Pins the allowlist: widening it to any of these content refs must fail its own case.
  it.each([
    [
      2,
      'JSON',
      (encoder: Y.UpdateEncoderV1) => {
        encoder.writeLen(1)
        encoder.writeString(JSON.stringify({ l: 'bg', f: 0, i: {}, c: {} }))
      },
    ],
    [3, 'Binary', (encoder: Y.UpdateEncoderV1) => encoder.writeBuf(bytes([1]))],
    [4, 'String', (encoder: Y.UpdateEncoderV1) => encoder.writeString('a')],
    [5, 'Embed', (encoder: Y.UpdateEncoderV1) => encoder.writeJSON({ image: 'x' })],
    [
      6,
      'Format',
      (encoder: Y.UpdateEncoderV1) => {
        encoder.writeKey('bold')
        encoder.writeJSON(true)
      },
    ],
    [7, 'Type', (encoder: Y.UpdateEncoderV1) => encoder.writeTypeRef(0)],
    [
      9,
      'Doc',
      (encoder: Y.UpdateEncoderV1) => {
        encoder.writeString('guid')
        encoder.writeAny({ l: 'bg', f: 0, i: bytes([1]), c: bytes([RED]) })
      },
    ],
  ])('C-4: content ref %i (%s) is rejected before it is parsed', (ref, _, writeContent) => {
    const b = openTab()

    expect(b.log.applyUpdate(encodeLogItem(ref, writeContent), 1)).toEqual({
      ok: false,
      error: 'Update is not valid',
    })
    expect(logLength(b.log)).toBe(0)
  })

  it('C-4: an invalid entry from a join snapshot is skipped before positions are counted', () => {
    const b = openTab()
    b.log.loadState(rawUpdate([{ ...valid, i: bytes([7]), extra: true }], 5))
    const before = { l: 'bg', f: 0, i: bytes([5]), c: bytes([RED]) }

    // Clients sort by id, so the log becomes [before (0), invalid (5), valid (9)].
    const result = b.log.applyUpdate(
      Y.mergeUpdates([rawUpdate([before], 0), rawUpdate([valid], 9)]),
      0,
    )

    expect(result.ok).toBe(true)
    expect([...b.pixels]).toEqual([
      ['bg:0/5', RED],
      ['bg:0/6', GREEN],
    ])
  })

  it('late joiner: loadState emits no remote changes and no update, then live pushes reach the joiner', () => {
    const a = openTab()
    const c = openTab()
    paint(a, change([1, 2], [RED, RED]))
    a.outbox.length = 0

    const loaded = c.log.loadState(a.log.encodeState())
    paint(a, change([3], [BLUE]))
    deliver(a, c, 0)

    expect(loaded.ok).toBe(true)
    expect(c.outbox).toEqual([])
    expect([...c.pixels]).toEqual([['bg:0/3', BLUE]])
    expect(logLength(c.log)).toBe(2)
  })

  it('loadState: a join snapshot over the live entry cap loads in full', () => {
    const a = openTab()
    const c = openTab()
    for (let n = 0; n < 65; n++) a.log.push(change([n], [RED]))

    const loaded = c.log.loadState(a.log.encodeState())

    expect(loaded.ok).toBe(true)
    expect(logLength(c.log)).toBe(65)
  })

  it('loadState: rejects garbage bytes', () => {
    const c = openTab()

    expect(c.log.loadState(Uint8Array.from([0xff, 0xff, 0xff, 0xff, 0x01]))).toEqual({
      ok: false,
      error: 'Update is not valid',
    })
  })

  it('loadState: a snapshot with a clock gap is rejected and leaves nothing pending for live updates', () => {
    const c = openTab()
    const sender = new Y.Doc()
    const pushEntry = (index: number): Uint8Array => {
      const seen = Y.encodeStateVector(sender)
      sender.getArray<unknown>('log').push([{ l: 'bg', f: 0, i: bytes([index]), c: bytes([RED]) }])
      return Y.encodeStateAsUpdate(sender, seen)
    }
    const entry1 = pushEntry(1)
    pushEntry(2)
    const entry3 = pushEntry(3)

    const loaded = c.log.loadState(Y.mergeUpdates([entry1, entry3]))
    const live = c.log.applyUpdate(rawUpdate([valid], 9), 0)

    expect(loaded).toEqual({ ok: false, error: 'Update has missing history' })
    expect(live.ok).toBe(true)
    expect(logLength(c.log)).toBe(2)
  })

  it('compact: keeps a log of 2,000 entries even when they are all old', () => {
    const a = openTab()
    for (let n = 0; n < 2_000; n++) a.log.push(change([n], [RED]))

    a.log.compact(60_000)

    expect(logLength(a.log)).toBe(2_000)
  })

  it('compact: over 2,000 entries, deletes only entries older than 30 s, and a guest keeps its pixels', () => {
    const host = openTab()
    const guest = openTab()
    for (let n = 0; n < 1_500; n++) host.log.push(change([n], [RED]))
    host.clock.time = 40_000
    for (let n = 0; n < 600; n++) host.log.push(change([n], [BLUE], 'fg'))
    deliver(host, guest, 0)
    const callsBefore = guest.remoteCalls
    const pixelsBefore = new Map(guest.pixels)

    host.log.compact(50_000)
    deliver(host, guest, 0)

    expect(logLength(host.log)).toBe(600)
    expect(logLength(guest.log)).toBe(600)
    expect(guest.remoteCalls).toBe(callsBefore)
    expect(guest.pixels).toEqual(pixelsBefore)
    expect(pixelAt(guest, 0)).toBe(RED)
  })

  it('compact: an entry exactly 30 s old and one just inside 30 s survive', () => {
    const host = openTab()
    for (let n = 0; n < 2_000; n++) host.log.push(change([n], [RED]))
    host.clock.time = 1
    host.log.push(change([1], [BLUE]))
    host.clock.time = 2
    host.log.push(change([2], [BLUE]))

    host.log.compact(30_001)

    expect(storedEntries(host.log)).toEqual([
      { l: 'bg', f: 0, i: bytes([1]), c: bytes([BLUE]) },
      { l: 'bg', f: 0, i: bytes([2]), c: bytes([BLUE]) },
    ])
  })

  it('compact: a second compaction keeps the entries added after the first', () => {
    const host = openTab()
    for (let n = 0; n < 2_100; n++) host.log.push(change([n], [RED]))
    host.log.compact(40_000)
    host.clock.time = 40_000
    for (let n = 0; n < 2_100; n++) host.log.push(change([n], [BLUE]))

    host.log.compact(50_000)

    expect(logLength(host.log)).toBe(2_100)
  })

  it('compact: a fresh entry inserted in the middle survives, old entries on both sides go', () => {
    const host = openTab()
    for (let n = 0; n < 1_000; n++) host.log.push(change([n], [RED]))
    // client 0 sorts first, so its entry lands after the first 1,000 and before the next 1,001
    const guest = new Y.Doc()
    guest.clientID = 0
    Y.applyUpdate(guest, host.log.encodeState())
    const seen = Y.encodeStateVector(guest)
    for (let n = 0; n < 1_001; n++) host.log.push(change([n], [RED]))
    host.clock.time = 40_000
    const fresh = { l: 'fg', f: 0, i: bytes([7]), c: bytes([BLUE]) }
    guest.getArray<unknown>('log').push([fresh])
    host.log.applyUpdate(Y.encodeStateAsUpdate(guest, seen), 0)

    host.log.compact(50_000)

    expect(storedEntries(host.log)).toEqual([fresh])
  })

  it('destroy: later updates reach no listener and never call pending() or now()', () => {
    const pending = vi.fn(() => new Map<string, Set<number>>())
    const now = vi.fn(() => 0)
    const log = createYjsOpLog({ pending, now })
    const onRemote = vi.fn()
    log.onRemoteChanges(onRemote)

    log.destroy()
    log.applyUpdate(rawUpdate([{ l: 'bg', f: 0, i: bytes([1]), c: bytes([RED]) }]), 0)

    expect(onRemote).not.toHaveBeenCalled()
    expect(pending).not.toHaveBeenCalled()
    expect(now).not.toHaveBeenCalled()
  })
})
