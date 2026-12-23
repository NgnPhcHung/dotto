import type {
  GuestAuth,
  HostAuth,
  RoomOpened,
  ToGuestMessage,
  ToHostMessage,
} from '@dotto/contract'
import { describe, expect, it, vi } from 'vitest'
import { err, ok, type Result } from '../../../shared/result.ts'
import { type CollabSession, type CollabState, SESSION_FULL_MESSAGE } from './collab-session.ts'
import {
  createRoomController,
  HOST_NO_ANSWER_MESSAGE,
  INVALID_ROOM_CODE_MESSAGE,
  ROOM_CLOSED_MESSAGE,
  ROOM_FULL_MESSAGE,
  ROOM_NOT_FOUND_MESSAGE,
  ROOM_UNAVAILABLE_MESSAGE,
} from './room-controller.ts'
import type { RoomSignaling, SignalResult } from './room-signaling.port.ts'

const HOST_KEY = 'a'.repeat(32)
const GUEST_A = 'b'.repeat(32)
const GUEST_B = 'c'.repeat(32)
const ROOM: RoomOpened = { room: 'K7Q4PX', hostKey: HOST_KEY }
const GUEST: GuestAuth = { room: 'K7Q4PX', guestId: GUEST_A }

const flush = async (): Promise<void> => {
  for (let n = 0; n < 20; n += 1) await Promise.resolve()
}

// -- Fake session --

const fakeSession = () => {
  const listeners = new Set<() => void>()
  let state: CollabState = { phase: 'idle', message: null }
  let offerCount = 0
  const setPhase = (phase: 'idle' | 'waiting' | 'hosting' | 'joined'): void => {
    if (phase === 'idle') state = { phase, message: null }
    else if (phase === 'waiting') state = { phase, answerCode: 'pd1.answer' }
    else state = { phase, you: 0, peers: [], connecting: [], cursors: [], message: null }
    for (const listener of listeners) listener()
  }
  const session = {
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getSnapshot: () => state,
    start: vi.fn((): Result<void> => {
      setPhase('hosting')
      return ok(undefined)
    }),
    invite: vi.fn(async (): Promise<Result<string>> => {
      offerCount += 1
      return ok(`pd1.offer${offerCount}`)
    }),
    acceptAnswer: vi.fn(async (_code: string): Promise<Result<void>> => ok(undefined)),
    join: vi.fn(async (_code: string): Promise<Result<string>> => {
      setPhase('waiting')
      return ok('pd1.answer')
    }),
    cancel: vi.fn(() => setPhase('idle')),
    end: vi.fn(() => setPhase('idle')),
    moveCursor: vi.fn(),
  } satisfies CollabSession

  return { session, setPhase }
}

// -- Fake mailbox --

type Box<T> = { items: T[]; waiters: Array<(item: T | null) => void> }

const newBox = <T>(): Box<T> => ({ items: [], waiters: [] })

const deliver = <T>(box: Box<T>, item: T): void => {
  const waiter = box.waiters.shift()
  if (waiter) waiter(item)
  else box.items.push(item)
}

/** Answers a poll with the next item, or waits until one is delivered or the poll times out. */
const take = <T>(box: Box<T>, signal: AbortSignal): Promise<SignalResult<T | null>> => {
  const item = box.items.shift()
  if (item !== undefined) return Promise.resolve({ ok: true, value: item })

  return new Promise((resolve) => {
    const waiter = (next: T | null): void => resolve({ ok: true, value: next })
    box.waiters.push(waiter)
    signal.addEventListener('abort', () => resolve({ ok: false, error: 'offline' }))
  })
}

const fakeSignaling = () => {
  const hostBox = newBox<ToHostMessage>()
  const guestBox = newBox<ToGuestMessage>()
  const sentToGuests: Array<{ guestId: string; message: ToGuestMessage }> = []
  const signaling = {
    open: vi.fn(async (): Promise<SignalResult<RoomOpened>> => ({ ok: true, value: ROOM })),
    close: vi.fn(async (_host: HostAuth) => {}),
    knock: vi.fn(
      async (room: string): Promise<SignalResult<GuestAuth>> => ({
        ok: true,
        value: { room, guestId: GUEST_A },
      }),
    ),
    sendToGuest: vi.fn(async (_host: HostAuth, guestId: string, message: ToGuestMessage) => {
      sentToGuests.push({ guestId, message })
      return { ok: true, value: undefined } as const
    }),
    sendAnswer: vi.fn(
      async (_guest: GuestAuth, _answer: string): Promise<SignalResult<void>> => ({
        ok: true,
        value: undefined,
      }),
    ),
    pollHost: vi.fn((_host: HostAuth, signal: AbortSignal) => take(hostBox, signal)),
    pollGuest: vi.fn((_guest: GuestAuth, signal: AbortSignal) => take(guestBox, signal)),
  } satisfies RoomSignaling

  return {
    signaling,
    sentToGuests,
    toHost: (message: ToHostMessage) => deliver(hostBox, message),
    toGuest: (message: ToGuestMessage) => deliver(guestBox, message),
    /** Ends the waiting host poll with nothing, like a server poll that timed out. */
    hostPollTimesOut: () => hostBox.waiters.shift()?.(null),
  }
}

const setup = (sleep = async (_ms: number): Promise<void> => {}) => {
  const { session, setPhase } = fakeSession()
  const mailbox = fakeSignaling()
  let clock = 0
  const room = createRoomController({
    session,
    signaling: mailbox.signaling,
    now: () => clock,
    sleep,
  })

  return {
    room,
    session,
    setPhase,
    ...mailbox,
    advance: (ms: number) => {
      clock += ms
    },
  }
}

// -- Host --

describe('room controller: host', () => {
  it('host(): starts the session and shows the room code', async () => {
    const t = setup()

    expect(await t.room.host()).toEqual(ok(undefined))

    expect(t.session.start).toHaveBeenCalledOnce()
    expect(t.room.getSnapshot()).toEqual({ phase: 'hosting', code: 'K7Q4PX', message: null })
  })

  it('a knock gets an offer, and the matching answer is accepted', async () => {
    const t = setup()
    await t.room.host()

    t.toHost({ type: 'knock', guestId: GUEST_A })
    await flush()
    expect(t.sentToGuests).toEqual([
      { guestId: GUEST_A, message: { type: 'offer', code: 'pd1.offer1' } },
    ])

    t.toHost({ type: 'answer', guestId: GUEST_A, code: 'pd1.answerA' })
    await flush()
    expect(t.session.acceptAnswer).toHaveBeenCalledWith('pd1.answerA')
  })

  it('serves one guest at a time: the second offer waits for the first answer', async () => {
    const t = setup()
    await t.room.host()

    t.toHost({ type: 'knock', guestId: GUEST_A })
    await flush()
    t.toHost({ type: 'knock', guestId: GUEST_B })
    await flush()
    expect(t.session.invite).toHaveBeenCalledOnce()

    t.toHost({ type: 'answer', guestId: GUEST_A, code: 'pd1.answerA' })
    await flush()
    expect(t.sentToGuests.map((sent) => sent.guestId)).toEqual([GUEST_A, GUEST_B])
  })

  it('an answer from a guest that is not being served is ignored', async () => {
    const t = setup()
    await t.room.host()
    t.toHost({ type: 'knock', guestId: GUEST_A })
    await flush()

    t.toHost({ type: 'answer', guestId: GUEST_B, code: 'pd1.sneaky' })
    await flush()

    expect(t.session.acceptAnswer).not.toHaveBeenCalled()
  })

  it('a guest that never answers is skipped after 30 s', async () => {
    const t = setup()
    await t.room.host()
    t.toHost({ type: 'knock', guestId: GUEST_A })
    await flush()
    t.toHost({ type: 'knock', guestId: GUEST_B })
    await flush()

    t.advance(30_001)
    t.hostPollTimesOut()
    await flush()

    expect(t.sentToGuests.map((sent) => sent.guestId)).toEqual([GUEST_A, GUEST_B])
  })

  it('a full session tells the guest the room is full', async () => {
    const t = setup()
    t.session.invite.mockResolvedValueOnce(err(SESSION_FULL_MESSAGE))
    await t.room.host()

    t.toHost({ type: 'knock', guestId: GUEST_A })
    await flush()

    expect(t.sentToGuests).toEqual([{ guestId: GUEST_A, message: { type: 'full' } }])
  })

  it('the room cannot open: the session still runs and the host is told to invite by hand', async () => {
    const t = setup()
    t.signaling.open.mockResolvedValueOnce({ ok: false, error: 'offline' })

    expect(await t.room.host()).toEqual(ok(undefined))

    expect(t.session.getSnapshot().phase).toBe('hosting')
    expect(t.room.getSnapshot()).toEqual({
      phase: 'hosting',
      code: null,
      message: ROOM_UNAVAILABLE_MESSAGE,
    })
  })

  it('the room expires on the server: the code goes away with a message', async () => {
    const t = setup()
    t.signaling.pollHost.mockResolvedValueOnce({ ok: false, error: 'gone' })

    await t.room.host()
    await flush()

    expect(t.room.getSnapshot()).toEqual({
      phase: 'hosting',
      code: null,
      message: ROOM_CLOSED_MESSAGE,
    })
  })

  it('the session ends: the room is closed on the server and polling stops', async () => {
    const t = setup()
    await t.room.host()
    await flush()
    const polls = t.signaling.pollHost.mock.calls.length

    t.session.end()
    await flush()

    expect(t.signaling.close).toHaveBeenCalledWith(ROOM)
    expect(t.room.getSnapshot()).toEqual({ phase: 'off' })
    expect(t.signaling.pollHost.mock.calls.length).toBe(polls)
  })
})

// -- Guest --

describe('room controller: guest', () => {
  it('join: knock, take the offer, send the answer, then connecting', async () => {
    const t = setup()

    const joining = t.room.join('k7q-4px')
    await flush()
    expect(t.room.getSnapshot()).toEqual({ phase: 'joining', code: 'K7Q4PX' })
    t.toGuest({ type: 'offer', code: 'pd1.offer' })

    expect(await joining).toEqual(ok(undefined))
    expect(t.signaling.knock).toHaveBeenCalledWith('K7Q4PX')
    expect(t.session.join).toHaveBeenCalledWith('pd1.offer')
    expect(t.signaling.sendAnswer).toHaveBeenCalledWith(GUEST, 'pd1.answer')
    expect(t.room.getSnapshot()).toEqual({ phase: 'connecting' })
  })

  it('once the session joins, the room steps aside', async () => {
    const t = setup()
    const joining = t.room.join('K7Q4PX')
    await flush()
    t.toGuest({ type: 'offer', code: 'pd1.offer' })
    await joining

    t.setPhase('joined')

    expect(t.room.getSnapshot()).toEqual({ phase: 'off' })
  })

  it('a code that cannot be a room code: an error before any request', async () => {
    const t = setup()

    expect(await t.room.join('hello')).toEqual(err(INVALID_ROOM_CODE_MESSAGE))
    expect(t.signaling.knock).not.toHaveBeenCalled()
  })

  it('no room with this code', async () => {
    const t = setup()
    t.signaling.knock.mockResolvedValueOnce({ ok: false, error: 'gone' })

    expect(await t.room.join('K7Q4PX')).toEqual(err(ROOM_NOT_FOUND_MESSAGE))
    expect(t.room.getSnapshot()).toEqual({ phase: 'off' })
  })

  it('the room is full', async () => {
    const t = setup()
    const joining = t.room.join('K7Q4PX')
    await flush()

    t.toGuest({ type: 'full' })

    expect(await joining).toEqual(err(ROOM_FULL_MESSAGE))
    expect(t.session.join).not.toHaveBeenCalled()
  })

  it('the host sends no offer in 90 s', async () => {
    const t = setup()
    t.signaling.pollGuest.mockImplementation(async () => {
      t.advance(25_000)
      return { ok: true, value: null }
    })

    expect(await t.room.join('K7Q4PX')).toEqual(err(HOST_NO_ANSWER_MESSAGE))
  })

  it('the answer cannot reach the host: the session is cancelled', async () => {
    const t = setup()
    t.signaling.sendAnswer.mockResolvedValueOnce({ ok: false, error: 'gone' })
    const joining = t.room.join('K7Q4PX')
    await flush()

    t.toGuest({ type: 'offer', code: 'pd1.offer' })

    expect(await joining).toEqual(err(ROOM_NOT_FOUND_MESSAGE))
    expect(t.session.cancel).toHaveBeenCalledOnce()
  })

  it('cancel while waiting for the offer', async () => {
    const t = setup()
    const joining = t.room.join('K7Q4PX')
    await flush()

    t.room.cancel()

    expect((await joining).ok).toBe(false)
    expect(t.room.getSnapshot()).toEqual({ phase: 'off' })
    expect(t.session.join).not.toHaveBeenCalled()
  })

  it('a cancelled join that runs out of time leaves the newer join waiting', async () => {
    let wake = (): void => {}
    const t = setup(
      () =>
        new Promise((resolve) => {
          wake = resolve
        }),
    )
    t.signaling.pollGuest.mockResolvedValueOnce({ ok: false, error: 'offline' })
    const first = t.room.join('K7Q4PX')
    await flush()
    t.room.cancel()
    void t.room.join('K7Q4PX')
    await flush()

    t.advance(90_000)
    wake()

    expect((await first).ok).toBe(false)
    expect(t.room.getSnapshot()).toEqual({ phase: 'joining', code: 'K7Q4PX' })
  })

  it('a host cannot join another room', async () => {
    const t = setup()
    t.setPhase('hosting')

    expect((await t.room.join('K7Q4PX')).ok).toBe(false)
    expect(t.signaling.knock).not.toHaveBeenCalled()
  })
})
