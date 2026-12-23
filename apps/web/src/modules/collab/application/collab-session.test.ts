import { LIMITS } from '@dotto/contract'
import { describe, expect, it, vi } from 'vitest'
import { err, ok, type Result } from '../../../shared/result.ts'
import { createEditorService, type EditorService } from '../../editor/editor.public.ts'
import { celKey, type LogChange } from '../domain/op-log.ts'
import type { OpLogDeps } from './collab.ports.ts'
import {
  type CollabSession,
  type CollabState,
  createCollabSession,
  DIRECT_LINK_FAILED_MESSAGE,
  HOST_LEFT_MESSAGE,
  OUT_OF_SYNC_MESSAGE,
} from './collab-session.ts'
import type { OpLog } from './op-log.port.ts'
import type { LinkMessage, LinkStatus, PeerConnector, PeerLink } from './peer-link.port.ts'

const RED = '#ff0000ff'
const BLUE = '#0000ffff'
const GREEN = '#00ff00ff'
const FULL_CANVAS_OP_BYTES = 8 * LIMITS.maxSide ** 2

// -- Clock: manual time and intervals --

type Clock = {
  now(): number
  setInterval(fn: () => void, ms: number): unknown
  clearInterval(handle: unknown): void
  advance(ms: number): void
}

const createClock = (): Clock => {
  let time = 0
  let lastHandle = 0
  const intervals = new Map<unknown, { fn: () => void; ms: number; due: number }>()
  const nextDue = (): number => Math.min(...[...intervals.values()].map((timer) => timer.due))
  return {
    now: () => time,
    setInterval(fn, ms) {
      lastHandle += 1
      intervals.set(lastHandle, { fn, ms, due: time + ms })
      return lastHandle
    },
    clearInterval(handle) {
      intervals.delete(handle)
    },
    advance(ms) {
      const end = time + ms
      for (let due = nextDue(); due <= end; due = nextDue()) {
        time = due
        for (const [handle, timer] of [...intervals]) {
          if (timer.due !== due || !intervals.has(handle)) continue
          timer.due += timer.ms
          timer.fn()
        }
      }
      time = end
    },
  }
}

// -- Links: a pair delivers synchronously, like one ordered channel --

type FakeLink = PeerLink & {
  readonly sent: LinkMessage[]
  /** send() returns err for this message type, as the real link does over the byte cap. */
  refuse: LinkMessage['type'] | null
  receive(message: LinkMessage): void
  setStatus(status: LinkStatus): void
}

const createFakeLink = (deliver: (message: LinkMessage) => void, onClose: () => void): FakeLink => {
  let status: LinkStatus = 'connecting'
  const messageListeners = new Set<(message: LinkMessage) => void>()
  const statusListeners = new Set<(status: LinkStatus) => void>()
  const link: FakeLink = {
    sent: [],
    refuse: null,
    send(message) {
      if (status !== 'open') return err('The link is not open')
      if (link.refuse === message.type) return err('The message is too large')
      link.sent.push(message)
      deliver(message)
      return ok(undefined)
    },
    onMessage(listener) {
      messageListeners.add(listener)
      return () => messageListeners.delete(listener)
    },
    onStatus(listener) {
      statusListeners.add(listener)
      return () => statusListeners.delete(listener)
    },
    getStatus: () => status,
    close() {
      link.setStatus('closed')
      onClose()
    },
    receive(message) {
      if (status !== 'open') return
      for (const listener of [...messageListeners]) listener(message)
    },
    setStatus(next) {
      if (status === 'closed' || status === 'failed' || status === next) return
      status = next
      for (const listener of [...statusListeners]) listener(next)
    },
  }
  return link
}

type Pair = {
  host: FakeLink
  guest: FakeLink
  open(): void
  drop(status: 'closed' | 'failed'): void
}

const createPair = (): Pair => {
  const host: FakeLink = createFakeLink(
    (message) => guest.receive(message),
    () => guest.setStatus('closed'),
  )
  const guest: FakeLink = createFakeLink(
    (message) => host.receive(message),
    () => host.setStatus('closed'),
  )
  return {
    host,
    guest,
    open() {
      host.setStatus('open')
      guest.setStatus('open')
    },
    drop(status) {
      host.setStatus(status)
      guest.setStatus(status)
    },
  }
}

type Network = { connector: PeerConnector; pairs: Map<string, Pair> }

const createNetwork = (): Network => {
  const pairs = new Map<string, Pair>()
  const connector: PeerConnector = {
    async createOffer() {
      const id = pairs.size + 1
      const pair = createPair()
      pairs.set(`offer-${id}`, pair)
      return ok({
        link: pair.host,
        offerCode: `offer-${id}`,
        acceptAnswer: async (code) =>
          code === `answer-${id}` ? ok(undefined) : err('This code is not valid'),
      })
    },
    async acceptOffer(code) {
      const pair = pairs.get(code)
      if (!pair) return err('This code is not valid')
      return ok({ link: pair.guest, answerCode: code.replace('offer', 'answer') })
    },
  }
  return { connector, pairs }
}

// -- Op log: an ordered list of entries; an update is the JSON of the entries it adds --

type FakeEntry = { id: string; layerId: string; frame: number; indices: number[]; colors: number[] }

type FakeOpLog = OpLog & {
  readonly deps: OpLogDeps
  readonly pushes: LogChange[]
  readonly compactedAt: number[]
  refusal: string | null
  loadError: string | null
  isDestroyed: boolean
}

const encodeEntries = (entries: readonly FakeEntry[]): Uint8Array =>
  new TextEncoder().encode(JSON.stringify(entries))

// Bytes that are not entry JSON stand for an update that adds no entry.
const decodeEntries = (bytes: Uint8Array): FakeEntry[] => {
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes))
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

const toLogChange = (entry: FakeEntry): LogChange => ({
  layerId: entry.layerId,
  frame: entry.frame,
  indices: Uint32Array.from(entry.indices),
  colors: Uint32Array.from(entry.colors),
})

let logCount = 0

const createFakeOpLog = (deps: OpLogDeps): FakeOpLog => {
  logCount += 1
  const prefix = `log${logCount}`
  let pushed = 0
  let entries: FakeEntry[] = []
  const updateListeners = new Set<(update: Uint8Array, from: number | null) => void>()
  const remoteListeners = new Set<(changes: LogChange[]) => void>()
  const emitUpdate = (update: Uint8Array, from: number | null): void => {
    for (const listener of [...updateListeners]) listener(update, from)
  }
  const log: FakeOpLog = {
    deps,
    pushes: [],
    compactedAt: [],
    refusal: null,
    loadError: null,
    isDestroyed: false,
    push(change) {
      log.pushes.push(change)
      pushed += 1
      const entry = {
        id: `${prefix}:${pushed}`,
        layerId: change.layerId,
        frame: change.frame,
        indices: [...change.indices],
        colors: [...change.colors],
      }
      entries = [...entries, entry]
      emitUpdate(encodeEntries([entry]), null)
    },
    applyUpdate(update, from) {
      if (log.refusal) return err(log.refusal)
      const known = new Set(entries.map((entry) => entry.id))
      const fresh = decodeEntries(update).filter((entry) => !known.has(entry.id))
      entries = [...entries, ...fresh]
      emitUpdate(update, from)
      const changes = fresh.map(toLogChange)
      if (changes.length > 0) for (const listener of [...remoteListeners]) listener(changes)
      return ok(undefined)
    },
    onUpdate(listener) {
      updateListeners.add(listener)
      return () => updateListeners.delete(listener)
    },
    onRemoteChanges(listener) {
      remoteListeners.add(listener)
      return () => remoteListeners.delete(listener)
    },
    encodeState: () => encodeEntries(entries),
    loadState(state) {
      if (log.loadError) return err(log.loadError)
      entries = decodeEntries(state)
      return ok(undefined)
    },
    compact(now) {
      log.compactedAt.push(now)
      emitUpdate(encodeEntries([]), null)
    },
    destroy() {
      log.isDestroyed = true
      updateListeners.clear()
      remoteListeners.clear()
    },
  }
  return log
}

// -- Tabs --

type World = { clock: Clock; network: Network }

type Tab = {
  session: CollabSession
  editor: EditorService
  logs: FakeOpLog[]
  errors: string[]
}

const createWorld = (): World => ({ clock: createClock(), network: createNetwork() })

const openTab = (world: World, idPrefix: string, size = 8): Tab => {
  let ids = 0
  const editor = createEditorService(
    {
      now: () => new Date(0),
      newId: () => `${idPrefix}${++ids}`,
      setTimer: () => undefined,
      clearTimer: () => undefined,
    },
    { width: size, height: size },
  )
  const logs: FakeOpLog[] = []
  const errors: string[] = []
  const session = createCollabSession({
    editor,
    connector: world.network.connector,
    createOpLog: (deps) => {
      const log = createFakeOpLog(deps)
      logs.push(log)
      return log
    },
    now: () => world.clock.now(),
    setInterval: (fn, ms) => world.clock.setInterval(fn, ms),
    clearInterval: (handle) => world.clock.clearInterval(handle),
    logError: (message) => errors.push(message),
  })
  return { session, editor, logs, errors }
}

const unwrap = <TValue>(result: Result<TValue>): TValue => {
  if (!result.ok) throw new Error(result.error)
  return result.value
}

const logOf = (tab: Tab): FakeOpLog => {
  const log = tab.logs.at(-1)
  if (!log) throw new Error('no op log yet')
  return log
}

const pairOf = (world: World, offerCode: string): Pair => {
  const pair = world.network.pairs.get(offerCode)
  if (!pair) throw new Error(`no pair for ${offerCode}`)
  return pair
}

// Invite, join and paste the reply; the link stays connecting.
const handshake = async (world: World, host: Tab, guest: Tab): Promise<Pair> => {
  const offerCode = unwrap(await host.session.invite())
  const answerCode = unwrap(await guest.session.join(offerCode))
  unwrap(await host.session.acceptAnswer(answerCode))
  return pairOf(world, offerCode)
}

const waitForJoined = async (tab: Tab): Promise<void> => {
  await vi.waitFor(() => expect(tab.session.getSnapshot().phase).toBe('joined'))
}

const connect = async (world: World, host: Tab, guest: Tab): Promise<Pair> => {
  const pair = await handshake(world, host, guest)
  pair.open()
  await waitForJoined(guest)
  return pair
}

const startHost = (world: World): Tab => {
  const host = openTab(world, 'h')
  unwrap(host.session.start())
  return host
}

const layerOf = (tab: Tab): string => tab.editor.getSnapshot().activeLayerId

const paint = (tab: Tab, color: string, x: number, y: number): void => {
  const result = tab.editor.applyOps(
    [{ op: 'pixels', layer: layerOf(tab), color, points: [{ x, y }] }],
    'ai',
  )
  if (!result.ok) throw new Error('paint failed')
}

const colorAt = (tab: Tab, x: number, y: number): string | undefined =>
  unwrap(tab.editor.getRegion({ layer: layerOf(tab), x, y, w: 1, h: 1 }))[0]?.[0]

const control = (value: unknown): LinkMessage => ({ type: 'control', text: JSON.stringify(value) })

const typesOf = (messages: readonly LinkMessage[]): string[] =>
  messages.map((message) => (message.type === 'control' ? message.text : message.type))

const updatesIn = (messages: readonly LinkMessage[]): LinkMessage[] =>
  messages.filter((message) => message.type === 'update')

const cursorsOf = (state: CollabState): unknown =>
  state.phase === 'hosting' || state.phase === 'joined' ? state.cursors : null

const peersOf = (state: CollabState): unknown =>
  state.phase === 'hosting' || state.phase === 'joined' ? state.peers : null

// -- Host --

describe('collab session: host', () => {
  it('start: locks the editor; end: unlocks it, says bye and closes every guest link', async () => {
    const world = createWorld()
    const host = startHost(world)
    const guest = openTab(world, 'g')
    const pair = await connect(world, host, guest)

    expect(host.editor.getSnapshot().sessionLocked).toBe(true)

    host.session.end()

    expect(host.editor.getSnapshot().sessionLocked).toBe(false)
    expect(host.session.getSnapshot()).toEqual({ phase: 'idle', message: null })
    expect(typesOf(pair.host.sent).at(-1)).toBe('{"type":"bye"}')
    expect(pair.host.getStatus()).toBe('closed')
    expect(logOf(host).isDestroyed).toBe(true)
  })

  it('invite: refuses a 4th guest while 3 links are open or connecting', async () => {
    const world = createWorld()
    const host = startHost(world)
    await connect(world, host, openTab(world, 'g'))
    for (const prefix of ['a', 'b']) {
      await handshake(world, host, openTab(world, prefix))
    }

    const fourth = await host.session.invite()

    expect(fourth).toEqual({ ok: false, error: 'A session has at most 4 people' })
    expect(world.network.pairs.size).toBe(3)
  })

  it('invite: a new invite closes the one with no reply pasted, and reuses its slot', async () => {
    const world = createWorld()
    const host = startHost(world)
    const first = unwrap(await host.session.invite())

    unwrap(await host.session.invite())
    const guest = openTab(world, 'g')
    const answer = unwrap(await guest.session.join('offer-2'))
    unwrap(await host.session.acceptAnswer(answer))
    pairOf(world, 'offer-2').open()
    await waitForJoined(guest)

    expect(pairOf(world, first).host.getStatus()).toBe('closed')
    expect(peersOf(host.session.getSnapshot())).toEqual([
      { slot: 0, name: 'Host', color: '#e6194b' },
      { slot: 1, name: 'Guest 1', color: '#4363d8' },
    ])
  })

  it('connecting: a guest with an accepted reply is listed apart until its link opens', async () => {
    const world = createWorld()
    const host = startHost(world)
    const guest = openTab(world, 'g')
    const pair = await handshake(world, host, guest)
    const guest1 = { slot: 1, name: 'Guest 1', color: '#4363d8' }

    expect(host.session.getSnapshot()).toMatchObject({ connecting: [guest1] })
    expect(peersOf(host.session.getSnapshot())).toEqual([
      { slot: 0, name: 'Host', color: '#e6194b' },
    ])

    pair.open()
    await waitForJoined(guest)

    expect(host.session.getSnapshot()).toMatchObject({ connecting: [] })
    expect(peersOf(host.session.getSnapshot())).toContainEqual(guest1)
  })

  it('connecting: a link that fails before it opens leaves the list with the direct-link message', async () => {
    const world = createWorld()
    const host = startHost(world)
    const pair = await handshake(world, host, openTab(world, 'g'))

    pair.drop('failed')

    expect(host.session.getSnapshot()).toMatchObject({
      connecting: [],
      message: DIRECT_LINK_FAILED_MESSAGE,
    })
  })

  it('connecting: a live guest and a connecting guest each show in their own list, cursors kept', async () => {
    const world = createWorld()
    const host = startHost(world)
    const live = openTab(world, 'a')
    await connect(world, host, live)
    live.session.moveCursor({ x: 2, y: 3 })
    world.clock.advance(50)

    await handshake(world, host, openTab(world, 'b'))

    const state = host.session.getSnapshot()
    expect(state).toMatchObject({
      connecting: [{ slot: 2, name: 'Guest 2', color: '#3cb44b' }],
      cursors: [{ slot: 1, x: 2, y: 3 }],
    })
    expect(peersOf(state)).toEqual([
      { slot: 0, name: 'Host', color: '#e6194b' },
      { slot: 1, name: 'Guest 1', color: '#4363d8' },
    ])
  })

  it('roster: names Host and Guest n, one color per slot, and each guest learns its own slot', async () => {
    const world = createWorld()
    const host = startHost(world)
    const first = openTab(world, 'a')
    const second = openTab(world, 'b')
    await connect(world, host, first)
    await connect(world, host, second)

    const peers = [
      { slot: 0, name: 'Host', color: '#e6194b' },
      { slot: 1, name: 'Guest 1', color: '#4363d8' },
      { slot: 2, name: 'Guest 2', color: '#3cb44b' },
    ]
    expect(host.session.getSnapshot()).toMatchObject({ phase: 'hosting', you: 0, peers })
    expect(first.session.getSnapshot()).toMatchObject({ phase: 'joined', you: 1, peers })
    expect(second.session.getSnapshot()).toMatchObject({ phase: 'joined', you: 2, peers })
  })

  it('relay: a guest update reaches the other guests through the host, never back to its sender', async () => {
    const world = createWorld()
    const host = startHost(world)
    const first = openTab(world, 'a')
    const second = openTab(world, 'b')
    const firstPair = await connect(world, host, first)
    await connect(world, host, second)
    const sentBack = updatesIn(firstPair.host.sent).length

    paint(first, RED, 4, 4)
    world.clock.advance(50)

    expect(colorAt(host, 4, 4)).toBe(RED)
    expect(colorAt(second, 4, 4)).toBe(RED)
    expect(updatesIn(firstPair.host.sent)).toHaveLength(sentBack)
  })

  it('compact: runs every 10 s on the session clock, and the compaction update goes to every guest', async () => {
    const world = createWorld()
    const host = startHost(world)
    const pair = await connect(world, host, openTab(world, 'g'))
    const updatesBefore = updatesIn(pair.host.sent).length

    world.clock.advance(10_000)

    expect(logOf(host).compactedAt).toEqual([10_000])
    expect(logOf(host).deps.now()).toBe(10_000)
    expect(updatesIn(pair.host.sent)).toHaveLength(updatesBefore + 1)
  })

  it('snapshot too large to send: shows the error to the host and closes that guest link', async () => {
    const world = createWorld()
    const host = startHost(world)
    const guest = openTab(world, 'g')
    const pair = await handshake(world, host, guest)
    pair.host.refuse = 'snapshot'

    pair.open()

    await vi.waitFor(() =>
      expect(host.session.getSnapshot()).toMatchObject({
        message: 'Could not send the drawing to Guest 1: The message is too large',
        peers: [{ slot: 0, name: 'Host', color: '#e6194b' }],
      }),
    )
    expect(pair.host.getStatus()).toBe('closed')
  })

  it('cursor from a guest: the host uses the slot of the link and relays it to the others', async () => {
    const world = createWorld()
    const host = startHost(world)
    const first = openTab(world, 'a')
    const second = openTab(world, 'b')
    const firstPair = await connect(world, host, first)
    await connect(world, host, second)

    firstPair.guest.send(control({ type: 'cursor', slot: 2, x: 3, y: 5 }))

    expect(cursorsOf(host.session.getSnapshot())).toEqual([{ slot: 1, x: 3, y: 5 }])
    expect(cursorsOf(second.session.getSnapshot())).toEqual([{ slot: 1, x: 3, y: 5 }])
  })

  it('control message over the size cap: dropped before JSON.parse', async () => {
    const world = createWorld()
    const host = startHost(world)
    const pair = await connect(world, host, openTab(world, 'g'))
    const parse = vi.spyOn(JSON, 'parse')
    const padded = `${JSON.stringify({ type: 'cursor', slot: 1, x: 3, y: 5 })}${' '.repeat(4_096)}`

    pair.guest.send({ type: 'control', text: padded })

    expect(parse).not.toHaveBeenCalled()
    expect(cursorsOf(host.session.getSnapshot())).toEqual([])
    parse.mockRestore()
  })

  it('bad control messages: dropped, the session goes on', async () => {
    const world = createWorld()
    const host = startHost(world)
    const guest = openTab(world, 'g')
    const pair = await connect(world, host, guest)

    pair.guest.send({ type: 'control', text: '{"type":"cursor",' })
    pair.guest.send(control({ type: 'cursor', slot: 1, x: 3, y: 5, admin: true }))
    pair.guest.send(control({ type: 'cursor', slot: 1, x: -1, y: 5 }))
    pair.guest.send(control({ type: 'roster', you: 0, peers: [] }))
    paint(guest, RED, 1, 1)
    world.clock.advance(50)

    expect(host.session.getSnapshot()).toMatchObject({ phase: 'hosting', cursors: [] })
    expect(peersOf(host.session.getSnapshot())).toHaveLength(2)
    expect(colorAt(host, 1, 1)).toBe(RED)
  })

  it('refused guest update: closes that guest, who is out of sync from then on', async () => {
    const world = createWorld()
    const host = startHost(world)
    const guest = openTab(world, 'g')
    const pair = await connect(world, host, guest)
    logOf(host).refusal = 'Update has missing history'

    paint(guest, RED, 1, 1)
    world.clock.advance(50)

    expect(pair.host.getStatus()).toBe('closed')
    expect(peersOf(host.session.getSnapshot())).toEqual([
      { slot: 0, name: 'Host', color: '#e6194b' },
    ])
  })

  it('rate cap: 3 s of legit traffic (2 cels + 1 cursor per 50 ms) and a full-canvas op in chunks pass', async () => {
    const world = createWorld()
    const host = startHost(world)
    const pair = await connect(world, host, openTab(world, 'g'))
    const legitTick = (): void => {
      world.clock.advance(50)
      pair.guest.send({ type: 'update', update: new Uint8Array(4_000) })
      pair.guest.send({ type: 'update', update: new Uint8Array(4_000) })
      pair.guest.send(control({ type: 'cursor', slot: 1, x: 3, y: 5 }))
    }

    const chunk = new Uint8Array(8 * LIMITS.maxLiveOpPixels)
    for (let n = 0; n < Math.ceil(LIMITS.maxSide ** 2 / LIMITS.maxLiveOpPixels); n++) {
      pair.guest.send({ type: 'update', update: chunk })
    }
    for (let n = 0; n < 60; n++) legitTick()

    expect(pair.host.getStatus()).toBe('open')
    expect(cursorsOf(host.session.getSnapshot())).toEqual([{ slot: 1, x: 3, y: 5 }])
  })

  it('rate cap: a max-size fill and its undo (2 x the chunks of a full canvas) plus normal traffic in one window pass', async () => {
    const world = createWorld()
    const host = startHost(world)
    const pair = await connect(world, host, openTab(world, 'g'))
    const chunk = new Uint8Array(8 * LIMITS.maxLiveOpPixels)
    const fullFillAndUndoChunks = 2 * Math.ceil(LIMITS.maxSide ** 2 / LIMITS.maxLiveOpPixels)

    for (let n = 0; n < fullFillAndUndoChunks; n++)
      pair.guest.send({ type: 'update', update: chunk })
    for (let n = 0; n < 40; n++) pair.guest.send(control({ type: 'cursor', slot: 1, x: 3, y: 5 }))

    expect(pair.host.getStatus()).toBe('open')
  })

  it('rate cap: a guest past the message cap in one second is closed', async () => {
    const world = createWorld()
    const host = startHost(world)
    const pair = await connect(world, host, openTab(world, 'g'))
    const cursor = control({ type: 'cursor', slot: 1, x: 3, y: 5 })
    const messageCap = 200

    for (let n = 0; n < messageCap; n++) pair.guest.send(cursor)
    expect(pair.host.getStatus()).toBe('open')
    pair.guest.send(cursor)

    expect(pair.host.getStatus()).toBe('closed')
  })

  it('rate cap: a guest past the byte cap in one second is closed', async () => {
    const world = createWorld()
    const host = startHost(world)
    const pair = await connect(world, host, openTab(world, 'g'))
    const fullCanvas = new Uint8Array(FULL_CANVAS_OP_BYTES + 1_024)

    pair.guest.send({ type: 'update', update: fullCanvas })
    pair.guest.send({ type: 'update', update: fullCanvas })
    expect(pair.host.getStatus()).toBe('open')
    pair.guest.send({ type: 'update', update: fullCanvas })

    expect(pair.host.getStatus()).toBe('closed')
  })
})

// -- Guest --

describe('collab session: guest', () => {
  it('join: parses the snapshot, opens it, then locks the editor (open does nothing while locked)', async () => {
    const world = createWorld()
    const host = startHost(world)
    paint(host, RED, 2, 2)
    world.clock.advance(50)
    const guest = openTab(world, 'g')
    const openDocument = vi.spyOn(guest.editor, 'openDocument')
    const setSessionLock = vi.spyOn(guest.editor, 'setSessionLock')

    await connect(world, host, guest)

    expect(openDocument.mock.invocationCallOrder[0]).toBeLessThan(
      setSessionLock.mock.invocationCallOrder[0] ?? 0,
    )
    expect(setSessionLock).toHaveBeenCalledWith(true)
    expect(layerOf(guest)).toBe(layerOf(host))
    expect(colorAt(guest, 2, 2)).toBe(RED)
    expect(guest.editor.getSnapshot().sessionLocked).toBe(true)
  })

  it('cancel while waiting: closes the link and returns to idle', async () => {
    const world = createWorld()
    const host = startHost(world)
    const guest = openTab(world, 'g')
    const pair = await handshake(world, host, guest)

    guest.session.cancel()

    expect(pair.guest.getStatus()).toBe('closed')
    expect(guest.session.getSnapshot()).toEqual({ phase: 'idle', message: null })
  })

  it('second join while waiting: closes the first link', async () => {
    const world = createWorld()
    const host = startHost(world)
    const guest = openTab(world, 'g')
    const first = await handshake(world, host, guest)
    const secondOffer = unwrap(await host.session.invite())

    const answer = await guest.session.join(secondOffer)

    expect(answer).toEqual({ ok: true, value: 'answer-2' })
    expect(first.guest.getStatus()).toBe('closed')
    expect(guest.session.getSnapshot()).toEqual({ phase: 'waiting', answerCode: 'answer-2' })
  })

  it('end while waiting: closes the link', async () => {
    const world = createWorld()
    const host = startHost(world)
    const guest = openTab(world, 'g')
    const pair = await handshake(world, host, guest)

    guest.session.end()

    expect(pair.guest.getStatus()).toBe('closed')
    expect(guest.session.getSnapshot().phase).toBe('idle')
  })

  it('C-7: a link that fails before it opens ends the wait on both sides with the direct-link message', async () => {
    const world = createWorld()
    const host = startHost(world)
    const guest = openTab(world, 'g')
    const pair = await handshake(world, host, guest)

    pair.drop('failed')

    expect(guest.session.getSnapshot()).toEqual({
      phase: 'idle',
      message: DIRECT_LINK_FAILED_MESSAGE,
    })
    expect(host.session.getSnapshot()).toMatchObject({
      phase: 'hosting',
      message: DIRECT_LINK_FAILED_MESSAGE,
    })
    expect(guest.editor.getSnapshot().sessionLocked).toBe(false)
  })

  it('refused host update: ends the session with a join-again message and unlocks', async () => {
    const world = createWorld()
    const host = startHost(world)
    const guest = openTab(world, 'g')
    const pair = await connect(world, host, guest)
    logOf(guest).refusal = 'Update has missing history'

    paint(host, RED, 1, 1)
    world.clock.advance(50)

    expect(guest.session.getSnapshot()).toEqual({ phase: 'idle', message: OUT_OF_SYNC_MESSAGE })
    expect(guest.editor.getSnapshot().sessionLocked).toBe(false)
    expect(pair.guest.getStatus()).toBe('closed')
  })

  it('loadState error: ends the session and shows the error', async () => {
    const world = createWorld()
    const host = startHost(world)
    const guest = openTab(world, 'g')
    const pair = await handshake(world, host, guest)
    logOf(guest).loadError = 'Update is too large'

    pair.open()

    await vi.waitFor(() =>
      expect(guest.session.getSnapshot()).toEqual({
        phase: 'idle',
        message: 'Could not load the shared drawing (Update is too large). Join again.',
      }),
    )
    expect(guest.editor.getSnapshot().sessionLocked).toBe(false)
    expect(layerOf(guest)).toBe('g1')
  })

  it('C-8: when the host leaves, the guest unlocks, keeps the drawing and goes on solo', async () => {
    const world = createWorld()
    const host = startHost(world)
    paint(host, RED, 2, 2)
    const guest = openTab(world, 'g')
    await connect(world, host, guest)

    host.session.end()
    paint(guest, BLUE, 3, 3)

    expect(guest.session.getSnapshot()).toEqual({ phase: 'idle', message: HOST_LEFT_MESSAGE })
    expect(guest.editor.getSnapshot().sessionLocked).toBe(false)
    expect(colorAt(guest, 2, 2)).toBe(RED)
    expect(colorAt(guest, 3, 3)).toBe(BLUE)
    expect(unwrap(guest.editor.addLayer())).toBeTruthy()
  })

  it('bye from the host: ends the session before the link reports closed', async () => {
    const world = createWorld()
    const host = startHost(world)
    const guest = openTab(world, 'g')
    const pair = await connect(world, host, guest)

    pair.host.send(control({ type: 'bye' }))

    expect(guest.session.getSnapshot()).toEqual({ phase: 'idle', message: HOST_LEFT_MESSAGE })
    expect(pair.guest.getStatus()).toBe('closed')
  })

  it('end: the last stroke not flushed yet still reaches the host', async () => {
    const world = createWorld()
    const host = startHost(world)
    const guest = openTab(world, 'g')
    await connect(world, host, guest)

    paint(guest, RED, 5, 5)
    guest.session.end()

    expect(colorAt(host, 5, 5)).toBe(RED)
  })
})

// -- Both --

describe('collab session: both roles', () => {
  it('C-1: two people draw different pixels at once and each sees both strokes', async () => {
    const world = createWorld()
    const host = startHost(world)
    const guest = openTab(world, 'g')
    await connect(world, host, guest)

    paint(host, RED, 1, 1)
    paint(guest, BLUE, 6, 6)
    world.clock.advance(50)

    expect([colorAt(host, 1, 1), colorAt(host, 6, 6)]).toEqual([RED, BLUE])
    expect([colorAt(guest, 1, 1), colorAt(guest, 6, 6)]).toEqual([RED, BLUE])
  })

  it('C-3: a late joiner gets the drawing, then the changes made while its snapshot was built', async () => {
    const world = createWorld()
    const host = startHost(world)
    paint(host, RED, 1, 1)
    world.clock.advance(50)
    const guest = openTab(world, 'g')
    const pair = await handshake(world, host, guest)
    const stateAtOpen = logOf(host).encodeState()

    pair.open()
    paint(host, BLUE, 2, 2)
    world.clock.advance(50)
    await waitForJoined(guest)

    expect(pair.host.sent[0]).toEqual({
      type: 'snapshot',
      documentText: expect.any(String),
      state: stateAtOpen,
    })
    expect(updatesIn(pair.host.sent)).toHaveLength(1)
    expect([colorAt(guest, 1, 1), colorAt(guest, 2, 2)]).toEqual([RED, BLUE])
  })

  it('C-5: a dropped guest leaves the roster; the host and the others keep drawing; it goes on solo', async () => {
    const world = createWorld()
    const host = startHost(world)
    const first = openTab(world, 'a')
    const second = openTab(world, 'b')
    await connect(world, host, first)
    const secondPair = await connect(world, host, second)
    second.session.moveCursor({ x: 3, y: 3 })
    world.clock.advance(50)

    secondPair.drop('closed')
    paint(host, RED, 1, 1)
    paint(second, BLUE, 6, 6)
    world.clock.advance(50)

    const peers = [
      { slot: 0, name: 'Host', color: '#e6194b' },
      { slot: 1, name: 'Guest 1', color: '#4363d8' },
    ]
    expect(host.session.getSnapshot()).toMatchObject({ peers, cursors: [] })
    expect(first.session.getSnapshot()).toMatchObject({ peers, cursors: [] })
    expect(colorAt(first, 1, 1)).toBe(RED)
    expect(second.session.getSnapshot().phase).toBe('idle')
    expect(colorAt(second, 6, 6)).toBe(BLUE)
  })

  it('flush: every 50 ms, one push per cel, a pixel drawn twice is sent once with its last color', async () => {
    const world = createWorld()
    const host = startHost(world)
    const log = logOf(host)
    const key = celKey(layerOf(host), 0)

    paint(host, RED, 1, 1)
    paint(host, GREEN, 2, 1)
    paint(host, BLUE, 1, 1)
    world.clock.advance(49)

    expect(log.pushes).toHaveLength(0)
    expect(log.deps.pending()).toEqual(new Map([[key, new Set([9, 10])]]))

    world.clock.advance(1)

    expect(log.pushes.map((p) => [p.layerId, p.frame, [...p.indices], [...p.colors]])).toEqual([
      [layerOf(host), 0, [9, 10], [0x0000ffff, 0x00ff00ff]],
    ])
    expect(log.deps.pending()).toEqual(new Map())
  })

  it('remote batch: one applyRemotePixels call; its error is logged, not shown', async () => {
    const world = createWorld()
    const host = startHost(world)
    const guest = openTab(world, 'g')
    const pair = await connect(world, host, guest)
    const applyRemotePixels = vi.spyOn(guest.editor, 'applyRemotePixels')
    const entry = (layerId: string, index: number): FakeEntry => ({
      id: `remote:${layerId}`,
      layerId,
      frame: 0,
      indices: [index],
      colors: [0xff0000ff],
    })

    pair.host.send({
      type: 'update',
      update: encodeEntries([entry(layerOf(host), 1), entry('nolayer', 2)]),
    })

    expect(applyRemotePixels).toHaveBeenCalledTimes(1)
    expect(guest.errors).toEqual([
      'Remote pixels skipped: 1 of 2 changes skipped: unknown layer: nolayer',
    ])
    expect(guest.session.getSnapshot()).toMatchObject({ phase: 'joined', message: null })
  })

  it('own cursor: sent at most every 50 ms with the newest point; null sends cursor-gone', async () => {
    const world = createWorld()
    const host = startHost(world)
    const pair = await connect(world, host, openTab(world, 'g'))
    const cursorsSent = (): string[] =>
      typesOf(pair.host.sent).filter((text) => text.includes('cursor'))

    world.clock.advance(50)
    host.session.moveCursor({ x: 1, y: 1 })
    host.session.moveCursor({ x: 2, y: 2 })
    world.clock.advance(49)

    expect(cursorsSent()).toEqual([])

    world.clock.advance(1)
    host.session.moveCursor(null)
    world.clock.advance(50)

    expect(cursorsSent()).toEqual([
      '{"type":"cursor","slot":0,"x":2,"y":2}',
      '{"type":"cursor-gone","slot":0}',
    ])
  })
})

// -- Session exits, cleanup and edge rules --

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

const entryIdsOf = (tab: Tab): string[] =>
  decodeEntries(logOf(tab).encodeState()).map((entry) => entry.id)

const entryUpdate = (id: string): LinkMessage => ({
  type: 'update',
  update: encodeEntries([{ id, layerId: 'h1', frame: 0, indices: [0], colors: [0] }]),
})

describe('collab session: exits and cleanup', () => {
  it('host link closed with no bye while joined: C-8 message and the editor unlocks', async () => {
    const world = createWorld()
    const host = startHost(world)
    const guest = openTab(world, 'g')
    const pair = await connect(world, host, guest)

    pair.guest.setStatus('closed')

    expect(guest.session.getSnapshot()).toEqual({ phase: 'idle', message: HOST_LEFT_MESSAGE })
    expect(guest.editor.getSnapshot().sessionLocked).toBe(false)
  })

  it('guest link failed after it opened: leaves the host roster', async () => {
    const world = createWorld()
    const host = startHost(world)
    const pair = await connect(world, host, openTab(world, 'g'))

    pair.host.setStatus('failed')

    expect(peersOf(host.session.getSnapshot())).toHaveLength(1)
  })

  it('end: every interval is cleared and the pixel listener is gone', async () => {
    const world = createWorld()
    const set = vi.spyOn(world.clock, 'setInterval')
    const clear = vi.spyOn(world.clock, 'clearInterval')
    const host = startHost(world)
    const guest = openTab(world, 'g')
    await connect(world, host, guest)

    guest.session.end()
    host.session.end()
    paint(host, RED, 1, 1)

    const cleared = new Set(clear.mock.calls.map((call) => call[0]))
    expect(set.mock.results.every((result) => cleared.has(result.value))).toBe(true)
    expect(logOf(host).deps.pending().size).toBe(0)
  })

  it('end during the invite await: the new link is closed', async () => {
    const world = createWorld()
    const host = startHost(world)
    const pending = host.session.invite()

    host.session.end()
    const result = await pending

    expect(result.ok).toBe(false)
    expect(pairOf(world, 'offer-1').host.getStatus()).toBe('closed')
  })

  it('cancel during the join await: the new link is closed and the guest is idle', async () => {
    const world = createWorld()
    const host = startHost(world)
    const offer = unwrap(await host.session.invite())
    const guest = openTab(world, 'g')
    const pending = guest.session.join(offer)

    guest.session.cancel()
    const result = await pending

    expect(result.ok).toBe(false)
    expect(pairOf(world, offer).guest.getStatus()).toBe('closed')
    expect(guest.session.getSnapshot()).toEqual({ phase: 'idle', message: null })
  })

  it('rate cap: 10 s of legit traffic (600 messages) keeps the link open', async () => {
    const world = createWorld()
    const host = startHost(world)
    const pair = await connect(world, host, openTab(world, 'g'))

    for (let n = 0; n < 200; n++) {
      world.clock.advance(50)
      pair.guest.send({ type: 'update', update: new Uint8Array(4_000) })
      pair.guest.send({ type: 'update', update: new Uint8Array(4_000) })
      pair.guest.send(control({ type: 'cursor', slot: 1, x: 3, y: 5 }))
    }

    expect(pair.host.getStatus()).toBe('open')
  })

  it('end while the snapshot is built: idle, no send error shown', async () => {
    const world = createWorld()
    const host = startHost(world)
    const pair = await handshake(world, host, openTab(world, 'g'))
    pair.open()

    host.session.end()
    await sleep(100)

    expect(host.session.getSnapshot()).toEqual({ phase: 'idle', message: null })
  })

  it('guest drops while the snapshot is built: no send error shown', async () => {
    const world = createWorld()
    const host = startHost(world)
    const pair = await handshake(world, host, openTab(world, 'g'))
    pair.open()

    pair.drop('closed')
    await sleep(100)

    expect(host.session.getSnapshot()).toMatchObject({ phase: 'hosting', message: null })
  })

  it('acceptAnswer: a bad code can be retried', async () => {
    const world = createWorld()
    const host = startHost(world)
    const guest = openTab(world, 'g')
    const offerCode = unwrap(await host.session.invite())
    const answerCode = unwrap(await guest.session.join(offerCode))

    expect((await host.session.acceptAnswer('bad-code')).ok).toBe(false)
    unwrap(await host.session.acceptAnswer(answerCode))
    pairOf(world, offerCode).open()

    await waitForJoined(guest)
  })

  it('own cursor: a tick with no cursor move sends no cursor message', async () => {
    const world = createWorld()
    const host = startHost(world)
    const pair = await connect(world, host, openTab(world, 'g'))
    const cursorsSent = (): number =>
      typesOf(pair.host.sent).filter((text) => text.includes('cursor')).length

    host.session.moveCursor({ x: 1, y: 1 })
    world.clock.advance(50)
    world.clock.advance(100)

    expect(cursorsSent()).toBe(1)
  })

  it('invite: clears the old host notice, so a later good join shows no error', async () => {
    const world = createWorld()
    const host = startHost(world)
    const bad = await handshake(world, host, openTab(world, 'x'))
    bad.drop('failed')
    expect(host.session.getSnapshot()).toMatchObject({ message: DIRECT_LINK_FAILED_MESSAGE })

    unwrap(await host.session.invite())
    expect(host.session.getSnapshot()).toMatchObject({ message: null })

    await connect(world, host, openTab(world, 'g'))

    expect(host.session.getSnapshot()).toMatchObject({ phase: 'hosting', message: null })
  })

  it('guest before the snapshot: a stray message is dropped, one after it is applied', async () => {
    const world = createWorld()
    const host = startHost(world)
    const guest = openTab(world, 'g')
    const pair = await handshake(world, host, guest)

    pair.guest.setStatus('open')
    pair.guest.receive(entryUpdate('stray'))
    pair.host.setStatus('open')
    await waitForJoined(guest)
    pair.host.send(entryUpdate('late'))

    expect(entryIdsOf(guest)).toEqual(['late'])
  })

  it('flush: a 300 x 300 fill is pushed as 2 chunks with every pixel sent once', () => {
    const world = createWorld()
    const host = openTab(world, 'h', 300)
    unwrap(host.session.start())

    const filled = host.editor.applyOps(
      [
        { op: 'pixels', layer: layerOf(host), color: BLUE, points: [{ x: 299, y: 299 }] },
        { op: 'fill', layer: layerOf(host), color: RED, at: { x: 0, y: 0 } },
      ],
      'ai',
    )
    expect(filled.ok).toBe(true)
    world.clock.advance(50)

    const { pushes } = logOf(host)
    expect(pushes).toHaveLength(2)
    expect(pushes.every((push) => push.indices.length <= LIMITS.maxLiveOpPixels)).toBe(true)
    expect(pushes.every((push) => push.colors.length === push.indices.length)).toBe(true)
    expect(pushes.flatMap((push) => [...push.indices]).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 300 * 300 }, (_, n) => n),
    )
    const blueAt = pushes.flatMap((push) =>
      [...push.indices].filter((_, n) => push.colors[n] === 0x0000ffff),
    )
    expect(blueAt).toEqual([300 * 300 - 1])
  })

  it('flush: one size-32 stroke segment over the cap is pushed in chunks, each pixel once', () => {
    const world = createWorld()
    const host = openTab(world, 'h', 2000)
    unwrap(host.session.start())

    host.editor.setBrushSize(32)
    host.editor.beginStroke({ x: 0, y: 0 })
    host.editor.strokeTo({ x: 1999, y: 1999 })
    host.editor.endStroke()
    world.clock.advance(50)

    const { pushes } = logOf(host)
    const sent = pushes.flatMap((push) => [...push.indices])
    expect(sent.length).toBeGreaterThan(LIMITS.maxLiveOpPixels)
    expect(pushes.length).toBeGreaterThan(1)
    expect(pushes.every((push) => push.indices.length <= LIMITS.maxLiveOpPixels)).toBe(true)
    expect(new Set(sent).size).toBe(sent.length)
  })

  it('pending pixels: the op log gets the same map until a local change rebuilds it', () => {
    const world = createWorld()
    const host = startHost(world)
    paint(host, RED, 1, 1)

    const first = logOf(host).deps.pending()
    const second = logOf(host).deps.pending()
    paint(host, RED, 2, 2)
    const third = logOf(host).deps.pending()

    expect(second).toBe(first)
    expect(third).not.toBe(first)
    expect([...third.values()].map((indices) => indices.size)).toEqual([2])
  })
})
