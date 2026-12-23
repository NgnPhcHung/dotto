import { LIMITS, type PeerControl, PeerControlSchema } from '@dotto/contract'
import { err, ok, type Result } from '../../../shared/result.ts'
import { parseDocumentText, toDocumentV2 } from '../../document/document.public.ts'
import type { PixelChange, Point } from '../../editor/editor.public.ts'
import { celKey, type LogChange } from '../domain/op-log.ts'
import type { CollabDeps } from './collab.ports.ts'
import type { OpLog } from './op-log.port.ts'
import type { GuestAnswer, HostOffer, LinkMessage, LinkStatus, PeerLink } from './peer-link.port.ts'

// -- Public types --

export type CollabPeer = { readonly slot: number; readonly name: string; readonly color: string }

export type CollabCursor = { readonly slot: number; readonly x: number; readonly y: number }

export type CollabState =
  | { readonly phase: 'idle'; readonly message: string | null }
  /** Guest: answerCode is null until the reply code is ready. */
  | { readonly phase: 'waiting'; readonly answerCode: string | null }
  | {
      readonly phase: 'hosting' | 'joined'
      /** Own slot; a guest knows it once the host's roster arrives. */
      readonly you: number | null
      /** Everyone with an open link, self included. */
      readonly peers: readonly CollabPeer[]
      /** Host: guests whose reply code was accepted but whose link is not open yet; guest: always []. */
      readonly connecting: readonly CollabPeer[]
      /** Other people's cursors. */
      readonly cursors: readonly CollabCursor[]
      readonly message: string | null
    }

export type CollabSession = {
  subscribe(listener: () => void): () => void
  getSnapshot(): CollabState
  /** Host: starts a session and locks the editor. */
  start(): Result<void>
  /** Host: a new invite code. An invite with no reply pasted yet is closed first. */
  invite(): Promise<Result<string>>
  /** Host: the reply code for the open invite. */
  acceptAnswer(code: string): Promise<Result<void>>
  /** Guest: returns the reply code for the host. Leaves any earlier guest session first. */
  join(code: string): Promise<Result<string>>
  /** Guest: stops waiting for the host. */
  cancel(): void
  end(): void
  /** Own cursor in document pixels; null when the pointer leaves the canvas. */
  moveCursor(point: Point | null): void
}

// -- Constants --

export const DIRECT_LINK_FAILED_MESSAGE =
  'Could not connect directly. One of your networks blocks peer-to-peer.'
export const HOST_LEFT_MESSAGE = 'The host left. You keep a copy of the drawing.'
export const OUT_OF_SYNC_MESSAGE = 'The shared drawing went out of sync. Join again.'
export const LINK_ENDED_MESSAGE = 'The connection ended before the drawing arrived. Join again.'
export const SESSION_FULL_MESSAGE = `A session has at most ${LIMITS.maxPeers} people`

const HOST_SLOT = 0
const FLUSH_MS = 50
const COMPACT_MS = 10_000
// A roster of 4 people is under 1,000 characters and a cursor under 100.
const MAX_CONTROL_CHARS = 2_048
const RATE_WINDOW_MS = 1_000
// 200 a second per guest is the owner's choice; normal traffic is about 40. Known limits: over
// 200 in one second (about 4 s of traffic queued by a stall (network or busy host tab)) closes
// the guest, and so does a full max-canvas fill + undo + redo (186 chunks, about 96 MB) because
// it is over the byte cap.
const RATE_MAX_MESSAGES = 200
// One full-canvas op is 8 bytes per pixel (index + color). Two fit (a big fill, then its undo),
// plus 8 MB of strokes. The byte count matters because a small update can make every tab walk the log.
const FULL_CANVAS_OP_BYTES = 8 * LIMITS.maxSide ** 2
const RATE_MAX_BYTES = 2 * FULL_CANVAS_OP_BYTES + 8_000_000
const PEER_COLORS = ['#e6194b', '#4363d8', '#3cb44b', '#f58231'] as const satisfies {
  length: typeof LIMITS.maxPeers
}

// -- Internal types --

type CelBuffer = { layerId: string; frame: number; colors: Map<number, number> }

type Shared = {
  log: OpLog
  /** Cel key -> pixel index -> color, so a pixel drawn twice before a flush is sent once. */
  buffer: Map<string, CelBuffer>
  /** Op-log pending map, rebuilt only after the buffer changes; a copy of a 4M-pixel fill is slow. */
  pending: { cache: Map<string, Set<number>> | undefined }
  cursors: Map<number, Point>
  /** Newest own cursor not sent yet. */
  cursorOut: { point: Point | null } | undefined
  stops: Array<() => void>
}

type RateWindow = { start: number; messages: number; bytes: number }

type Guest = {
  slot: number
  link: PeerLink
  offer: HostOffer
  stage: 'invited' | 'connecting' | 'syncing' | 'live'
  /** Messages held back while the join snapshot is built. */
  outbox: LinkMessage[]
  rate: RateWindow
  stopListening: () => void
}

type HostSession = Shared & { role: 'host'; guests: Map<number, Guest>; isInviting: boolean }

type GuestSession = Shared & {
  role: 'guest'
  link: PeerLink
  answerCode: string
  stage: 'waiting' | 'loading' | 'joined'
  hasOpened: boolean
  /** Messages that arrive before the snapshot is loaded. */
  inbox: LinkMessage[]
  you: number | null
  peers: readonly CollabPeer[]
}

type Session = HostSession | GuestSession | { role: 'joining' }

// -- Pure helpers --

const peerOf = (slot: number): CollabPeer => ({
  slot,
  name: slot === HOST_SLOT ? 'Host' : `Guest ${slot}`,
  color: PEER_COLORS[slot] ?? PEER_COLORS[0],
})

const isOpenGuest = (guest: Guest): boolean => guest.stage === 'syncing' || guest.stage === 'live'

const isWaiting = (current: Session | null): boolean =>
  current?.role === 'joining' || (current?.role === 'guest' && current.stage !== 'joined')

const loadFailedMessage = (error: string): string =>
  `Could not load the shared drawing (${error}). Join again.`

const freeSlot = (guests: ReadonlyMap<number, Guest>): number | undefined =>
  Array.from({ length: LIMITS.maxPeers - 1 }, (_, n) => n + 1).find((slot) => !guests.has(slot))

const controlMessage = (control: PeerControl): LinkMessage => ({
  type: 'control',
  text: JSON.stringify(control),
})

// The cap runs before JSON.parse: a control frame can be as large as a snapshot.
const parseControl = (text: string): PeerControl | null => {
  if (text.length > MAX_CONTROL_CHARS) return null

  try {
    const parsed = PeerControlSchema.safeParse(JSON.parse(text))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

const messageBytes = (message: LinkMessage): number => {
  switch (message.type) {
    case 'update':
      return message.update.byteLength
    case 'control':
      return message.text.length
    case 'snapshot':
      return message.documentText.length + message.state.byteLength
  }
}

const countWithinRate = (rate: RateWindow, bytes: number, now: number): boolean => {
  if (now - rate.start >= RATE_WINDOW_MS) {
    rate.start = now
    rate.messages = 0
    rate.bytes = 0
  }
  rate.messages += 1
  rate.bytes += bytes

  return rate.messages <= RATE_MAX_MESSAGES && rate.bytes <= RATE_MAX_BYTES
}

const bufferPixels = (shared: Shared, change: PixelChange): void => {
  const { buffer } = shared
  shared.pending.cache = undefined
  const key = celKey(change.layerId, change.frame)
  const cel = buffer.get(key) ?? { layerId: change.layerId, frame: change.frame, colors: new Map() }
  buffer.set(key, cel)
  change.indices.forEach((index, n) => {
    cel.colors.set(index, change.colors[n] ?? 0)
  })
}

const pendingPixels = (buffer: ReadonlyMap<string, CelBuffer>): Map<string, Set<number>> =>
  new Map([...buffer].map(([key, cel]) => [key, new Set(cel.colors.keys())]))

const flushPixels = (shared: Shared): void => {
  const { buffer, log } = shared
  const cels = [...buffer.values()]
  buffer.clear()
  shared.pending.cache = undefined
  // Chunks keep each live update under the adapter's byte cap.
  for (const { layerId, frame, colors } of cels) {
    const indices = Uint32Array.from(colors.keys())
    const values = Uint32Array.from(colors.values())
    for (let from = 0; from < indices.length; from += LIMITS.maxLiveOpPixels) {
      const to = from + LIMITS.maxLiveOpPixels
      log.push({
        layerId,
        frame,
        indices: indices.subarray(from, to),
        colors: values.subarray(from, to),
      })
    }
  }
}

// -- Session --

export const createCollabSession = (deps: CollabDeps): CollabSession => {
  const listeners = new Set<() => void>()
  let session: Session | null = null
  let notice: string | null = null
  let snapshot: CollabState = { phase: 'idle', message: null }

  // -- State --

  const hostRoster = (host: HostSession): CollabPeer[] => [
    peerOf(HOST_SLOT),
    ...[...host.guests.values()]
      .filter(isOpenGuest)
      .map((guest) => peerOf(guest.slot))
      .sort((a, b) => a.slot - b.slot),
  ]

  const hostConnecting = (host: HostSession): CollabPeer[] =>
    [...host.guests.values()]
      .filter((guest) => guest.stage === 'connecting')
      .map((guest) => peerOf(guest.slot))
      .sort((a, b) => a.slot - b.slot)

  const buildState = (): CollabState => {
    if (!session) return { phase: 'idle', message: notice }
    if (session.role === 'joining') return { phase: 'waiting', answerCode: null }
    if (session.role === 'guest' && session.stage !== 'joined') {
      return { phase: 'waiting', answerCode: session.answerCode }
    }

    const cursors = [...session.cursors].map(([slot, { x, y }]) => ({ slot, x, y }))
    if (session.role === 'host') {
      return {
        phase: 'hosting',
        you: HOST_SLOT,
        peers: hostRoster(session),
        connecting: hostConnecting(session),
        cursors,
        message: notice,
      }
    }
    return {
      phase: 'joined',
      you: session.you,
      peers: session.peers,
      connecting: [],
      cursors,
      message: notice,
    }
  }

  const publish = (): void => {
    snapshot = buildState()
    for (const listener of listeners) listener()
  }

  // -- Shared traffic --

  const every = (fn: () => void, ms: number): (() => void) => {
    const handle = deps.setInterval(fn, ms)
    return () => deps.clearInterval(handle)
  }

  // One editor call per remote batch, so the batch is one revision.
  const applyRemoteChanges = (changes: LogChange[]): void => {
    const applied = deps.editor.applyRemotePixels(changes)
    if (!applied.ok) deps.logError(`Remote pixels skipped: ${applied.error}`)
  }

  const createShared = (): Shared => {
    const buffer = new Map<string, CelBuffer>()
    // A box: the host and guest sessions spread this object, so the copy must share the cache.
    const pending: Shared['pending'] = { cache: undefined }
    const shared: Shared = {
      log: deps.createOpLog({
        pending: () => {
          pending.cache ??= pendingPixels(buffer)
          return pending.cache
        },
        now: () => deps.now(),
      }),
      buffer,
      pending,
      cursors: new Map(),
      cursorOut: undefined,
      stops: [],
    }
    shared.stops.push(shared.log.onRemoteChanges(applyRemoteChanges))

    return shared
  }

  const sendOwnCursor = (current: HostSession | GuestSession): void => {
    const out = current.cursorOut
    if (!out) return

    current.cursorOut = undefined
    const slot = current.role === 'host' ? HOST_SLOT : (current.you ?? HOST_SLOT)
    const control: PeerControl = out.point
      ? { type: 'cursor', slot, x: out.point.x, y: out.point.y }
      : { type: 'cursor-gone', slot }
    if (current.role === 'host') broadcastControl(current, control, null)
    else current.link.send(controlMessage(control))
  }

  const startLocalTraffic = (current: HostSession | GuestSession): void => {
    current.stops.push(
      deps.editor.subscribePixels((change) => bufferPixels(current, change)),
      every(() => {
        flushPixels(current)
        sendOwnCursor(current)
      }, FLUSH_MS),
    )
  }

  const closeGuests = (host: HostSession): void => {
    for (const guest of host.guests.values()) {
      guest.stopListening()
      guest.link.send(controlMessage({ type: 'bye' }))
      guest.link.close()
    }
    host.guests.clear()
  }

  const closeSession = (nextNotice: string | null): void => {
    const current = session
    session = null
    notice = nextNotice
    if (current && current.role !== 'joining') {
      for (const stop of current.stops) stop()
      if (current.role === 'host') closeGuests(current)
      else current.link.close()
      current.log.destroy()
      deps.editor.setSessionLock(false)
    }
    publish()
  }

  // -- Host --

  // A failed send means the link is ending; its status listener removes the guest.
  const sendToGuest = (guest: Guest, message: LinkMessage): void => {
    if (guest.stage === 'syncing') guest.outbox.push(message)
    else if (guest.stage === 'live') guest.link.send(message)
  }

  const broadcastControl = (
    host: HostSession,
    control: PeerControl,
    except: number | null,
  ): void => {
    const message = controlMessage(control)
    for (const guest of host.guests.values()) {
      if (guest.slot !== except) sendToGuest(guest, message)
    }
  }

  const broadcastRoster = (host: HostSession): void => {
    const peers = hostRoster(host)
    for (const guest of host.guests.values()) {
      sendToGuest(guest, controlMessage({ type: 'roster', you: guest.slot, peers }))
    }
  }

  // Relays in the host's own apply order; `from` already has its own update.
  const relayUpdate = (host: HostSession, update: Uint8Array, from: number | null): void => {
    for (const guest of host.guests.values()) {
      if (guest.slot !== from) sendToGuest(guest, { type: 'update', update })
    }
  }

  const removeGuest = (host: HostSession, guest: Guest): void => {
    guest.stopListening()
    guest.link.close()
    host.guests.delete(guest.slot)
    host.cursors.delete(guest.slot)
    if (isOpenGuest(guest)) broadcastRoster(host)
    publish()
  }

  const sendJoinSnapshot = async (host: HostSession, guest: Guest): Promise<void> => {
    flushPixels(host)
    guest.stage = 'syncing'
    // Same tick: toDocumentV2 copies the tiles before its first await, so drawing and state match.
    const state = host.log.encodeState()
    const pendingDocument = toDocumentV2(deps.editor.getSnapshot().document)
    broadcastRoster(host)
    publish()
    const documentText = JSON.stringify(await pendingDocument)
    if (session !== host || host.guests.get(guest.slot) !== guest) return

    const sent = guest.link.send({ type: 'snapshot', documentText, state })
    if (!sent.ok) {
      notice = `Could not send the drawing to ${peerOf(guest.slot).name}: ${sent.error}`
      removeGuest(host, guest)
      return
    }
    for (const queued of guest.outbox) guest.link.send(queued)
    guest.outbox = []
    guest.stage = 'live'
  }

  const onGuestStatus = (host: HostSession, guest: Guest, status: LinkStatus): void => {
    if (status === 'connecting') return
    if (status === 'open') {
      void sendJoinSnapshot(host, guest)
      return
    }

    const hasNeverOpened = guest.stage === 'invited' || guest.stage === 'connecting'
    if (hasNeverOpened && status === 'failed') notice = DIRECT_LINK_FAILED_MESSAGE
    removeGuest(host, guest)
  }

  const onGuestControl = (host: HostSession, guest: Guest, text: string): void => {
    const control = parseControl(text)
    if (!control) return

    // The link decides the slot, so a guest cannot move another person's cursor.
    const { slot } = guest
    switch (control.type) {
      case 'cursor':
        host.cursors.set(slot, { x: control.x, y: control.y })
        broadcastControl(host, { ...control, slot }, slot)
        publish()
        return
      case 'cursor-gone':
        host.cursors.delete(slot)
        broadcastControl(host, { type: 'cursor-gone', slot }, slot)
        publish()
        return
      case 'bye':
        removeGuest(host, guest)
        return
      case 'roster':
        return
    }
  }

  const onGuestMessage = (host: HostSession, guest: Guest, message: LinkMessage): void => {
    if (!countWithinRate(guest.rate, messageBytes(message), deps.now())) {
      removeGuest(host, guest)
      return
    }
    if (message.type === 'update') {
      // After one refusal every later update from this guest misses history: it is out of sync.
      if (!host.log.applyUpdate(message.update, guest.slot).ok) removeGuest(host, guest)
      return
    }
    if (message.type === 'control') onGuestControl(host, guest, message.text)
  }

  const addGuest = (host: HostSession, offer: HostOffer, slot: number): void => {
    const stops: Array<() => void> = []
    const guest: Guest = {
      slot,
      link: offer.link,
      offer,
      stage: 'invited',
      outbox: [],
      rate: { start: deps.now(), messages: 0, bytes: 0 },
      stopListening: () => {
        for (const stop of stops) stop()
      },
    }
    stops.push(
      offer.link.onStatus((status) => onGuestStatus(host, guest, status)),
      offer.link.onMessage((message) => onGuestMessage(host, guest, message)),
    )
    host.guests.set(slot, guest)
  }

  const start = (): Result<void> => {
    if (session) return err('A session is already running')

    const host: HostSession = {
      ...createShared(),
      role: 'host',
      guests: new Map(),
      isInviting: false,
    }
    host.stops.push(
      host.log.onUpdate((update, from) => relayUpdate(host, update, from)),
      every(() => host.log.compact(deps.now()), COMPACT_MS),
    )
    startLocalTraffic(host)
    session = host
    notice = null
    deps.editor.setSessionLock(true)
    publish()

    return ok(undefined)
  }

  const invite = async (): Promise<Result<string>> => {
    const host = session
    if (host?.role !== 'host') return err('Start a session first')
    if (host.isInviting) return err('An invite is already being made')

    const unanswered = [...host.guests.values()].find((guest) => guest.stage === 'invited')
    if (unanswered) removeGuest(host, unanswered)
    if (freeSlot(host.guests) === undefined) {
      return err(SESSION_FULL_MESSAGE)
    }
    // An old error (a failed join) must not show beside a new, good invite.
    notice = null
    publish()

    host.isInviting = true
    const offer = await deps.connector.createOffer()
    host.isInviting = false
    if (!offer.ok) return err(offer.error)

    const slot = freeSlot(host.guests)
    if (session !== host || slot === undefined) {
      offer.value.link.close()
      return err('The session ended before the invite was ready')
    }
    addGuest(host, offer.value, slot)

    return ok(offer.value.offerCode)
  }

  const acceptAnswer = async (code: string): Promise<Result<void>> => {
    const host = session
    if (host?.role !== 'host') return err('Start a session first')

    const guest = [...host.guests.values()].find((g) => g.stage === 'invited')
    if (!guest) return err('Make an invite first')

    const accepted = await guest.offer.acceptAnswer(code)
    if (accepted.ok && guest.stage === 'invited') {
      guest.stage = 'connecting'
      publish()
    }

    return accepted
  }

  // -- Guest --

  const onHostControl = (guest: GuestSession, text: string): void => {
    const control = parseControl(text)
    if (!control) return

    switch (control.type) {
      case 'roster': {
        const { you, peers } = control
        guest.you = you
        guest.peers = peers
        for (const slot of guest.cursors.keys()) {
          if (!peers.some((peer) => peer.slot === slot)) guest.cursors.delete(slot)
        }
        publish()
        return
      }
      case 'cursor':
        if (control.slot !== guest.you)
          guest.cursors.set(control.slot, { x: control.x, y: control.y })
        publish()
        return
      case 'cursor-gone':
        guest.cursors.delete(control.slot)
        publish()
        return
      case 'bye':
        closeSession(HOST_LEFT_MESSAGE)
        return
    }
  }

  const onJoinedMessage = (guest: GuestSession, message: LinkMessage): void => {
    if (message.type === 'update') {
      // No automatic resync: a refused update leaves this copy without part of the history.
      if (!guest.log.applyUpdate(message.update, HOST_SLOT).ok) closeSession(OUT_OF_SYNC_MESSAGE)
      return
    }
    if (message.type === 'control') onHostControl(guest, message.text)
  }

  const loadSnapshot = async (
    guest: GuestSession,
    { documentText, state }: { documentText: string; state: Uint8Array },
  ): Promise<void> => {
    const parsed = await parseDocumentText(documentText)
    if (session !== guest) return
    if (!parsed.ok) {
      closeSession(loadFailedMessage(parsed.error))
      return
    }
    const loaded = guest.log.loadState(state)
    if (!loaded.ok) {
      closeSession(loadFailedMessage(loaded.error))
      return
    }
    // openDocument does nothing while the editor is locked, so it comes first.
    deps.editor.openDocument(parsed.value)
    deps.editor.setSessionLock(true)
    guest.stage = 'joined'
    startLocalTraffic(guest)
    publish()
    const inbox = guest.inbox
    guest.inbox = []
    for (const message of inbox) {
      if (session === guest) onJoinedMessage(guest, message)
    }
  }

  const onHostMessage = (guest: GuestSession, message: LinkMessage): void => {
    if (guest.stage === 'joined') {
      onJoinedMessage(guest, message)
      return
    }
    if (message.type === 'snapshot' && guest.stage === 'waiting') {
      guest.stage = 'loading'
      void loadSnapshot(guest, message)
      return
    }
    // The host sends nothing before the snapshot, so anything else here is stray.
    if (guest.stage === 'loading') guest.inbox.push(message)
  }

  const onHostStatus = (guest: GuestSession, status: LinkStatus): void => {
    if (status === 'connecting') return
    if (status === 'open') {
      guest.hasOpened = true
      return
    }
    if (guest.stage === 'joined') closeSession(HOST_LEFT_MESSAGE)
    else closeSession(guest.hasOpened ? LINK_ENDED_MESSAGE : DIRECT_LINK_FAILED_MESSAGE)
  }

  const createGuestSession = ({ link, answerCode }: GuestAnswer): GuestSession => {
    const guest: GuestSession = {
      ...createShared(),
      role: 'guest',
      link,
      answerCode,
      stage: 'waiting',
      hasOpened: false,
      inbox: [],
      you: null,
      peers: [],
    }
    guest.stops.push(
      guest.log.onUpdate((update, from) => {
        if (from === null) link.send({ type: 'update', update })
      }),
      link.onStatus((status) => onHostStatus(guest, status)),
      link.onMessage((message) => onHostMessage(guest, message)),
    )
    return guest
  }

  const join = async (code: string): Promise<Result<string>> => {
    if (session?.role === 'host') return err('End your session before you join another one')

    closeSession(null)
    const joining: Session = { role: 'joining' }
    session = joining
    publish()
    const answer = await deps.connector.acceptOffer(code)
    if (session !== joining) {
      if (answer.ok) answer.value.link.close()
      return err('Joining was cancelled')
    }
    if (!answer.ok) {
      closeSession(null)
      return err(answer.error)
    }

    session = createGuestSession(answer.value)
    publish()

    return ok(answer.value.answerCode)
  }

  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getSnapshot: () => snapshot,
    start,
    invite,
    acceptAnswer,
    join,
    cancel() {
      if (isWaiting(session)) closeSession(null)
    },
    end() {
      // The last strokes are flushed before the links close; the link may still drop its send queue on close().
      if (session && session.role !== 'joining') flushPixels(session)
      closeSession(null)
    },
    moveCursor(point) {
      if (session && session.role !== 'joining') session.cursorOut = { point }
    },
  }
}
