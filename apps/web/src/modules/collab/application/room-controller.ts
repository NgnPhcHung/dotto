import { type GuestAuth, type HostAuth, normalizeRoomCode } from '@dotto/contract'
import { err, ok, type Result } from '../../../shared/result.ts'
import { type CollabSession, SESSION_FULL_MESSAGE } from './collab-session.ts'
import type { RoomSignaling, SignalError } from './room-signaling.port.ts'

// -- Public types --

export type RoomState =
  | { readonly phase: 'off' }
  /** Host: the room opens; the session starts only once it is open. */
  | { readonly phase: 'opening' }
  /** Host: the room could not open, so no session started. host() tries again. */
  | { readonly phase: 'failed'; readonly message: string }
  /** code is null while a lost room opens again, and with a message after it was lost. */
  | { readonly phase: 'hosting'; readonly code: string | null; readonly message: string | null }
  /** Guest: knocked, waiting for the host's offer. The session is still idle. */
  | { readonly phase: 'joining'; readonly code: string }
  /** Guest: the answer is with the host; the session shows the rest. */
  | { readonly phase: 'connecting' }

export type RoomController = {
  subscribe(listener: () => void): () => void
  getSnapshot(): RoomState
  /**
   * Opens a room, then starts the session. Also the retry: after a failed open, or after the
   * room was lost, when it opens a new room for the running session.
   */
  host(): Promise<Result<void>>
  /** Joins the room with this code; resolves once the answer is with the host. */
  join(text: string): Promise<Result<void>>
  /** Guest: stops joining. Host: stops opening the room, also a lost one. */
  cancel(): void
}

export type RoomDeps = {
  session: CollabSession
  signaling: RoomSignaling
  now(): number
  sleep(ms: number): Promise<void>
}

// -- Constants --

export const INVALID_ROOM_CODE_MESSAGE = 'A room code has 6 letters and numbers, like K7Q-4PX.'
export const ROOM_NOT_FOUND_MESSAGE = 'No room has this code. Check the code with the host.'
export const ROOM_FULL_MESSAGE = 'This room is full.'
export const HOST_NO_ANSWER_MESSAGE = 'The host did not answer. Try again.'
export const ROOM_BUSY_MESSAGE = 'Too many tries. Wait a minute, then try again.'
export const ROOM_OFFLINE_MESSAGE = 'Could not reach the server. Check your connection.'
export const SHARING_UNAVAILABLE_MESSAGE = 'Sharing is not available, try again'
const CANCELLED_MESSAGE = 'Joining was cancelled'
const HOST_CANCELLED_MESSAGE = 'Sharing was cancelled'

const RETRY_MS = 3_000
// A host serves one guest at a time; past this, a guest that got an offer but sent no answer is skipped.
const ANSWER_TIMEOUT_MS = 30_000
// Longer than the answer timeout, so a guest queued behind another can still get in.
const OFFER_TIMEOUT_MS = 90_000

const JOIN_ERRORS: Readonly<Record<SignalError, string>> = {
  gone: ROOM_NOT_FOUND_MESSAGE,
  busy: ROOM_BUSY_MESSAGE,
  offline: ROOM_OFFLINE_MESSAGE,
}

type Pending = { guestId: string; since: number }

export const createRoomController = ({
  session,
  signaling,
  now,
  sleep,
}: RoomDeps): RoomController => {
  const listeners = new Set<() => void>()
  let state: RoomState = { phase: 'off' }
  let run: AbortController | null = null
  let hostAuth: HostAuth | null = null

  const setState = (next: RoomState): void => {
    state = next
    for (const listener of listeners) listener()
  }

  const stopRun = (): void => {
    run?.abort()
    run = null
  }

  const closeRoom = (): void => {
    if (hostAuth) void signaling.close(hostAuth)
    hostAuth = null
  }

  // The session is the source of truth: when it ends, the room work that belongs to it stops.
  session.subscribe(() => {
    const { phase } = session.getSnapshot()
    if (state.phase === 'hosting' && phase !== 'hosting') {
      stopRun()
      closeRoom()
      setState({ phase: 'off' })
    }
    if (state.phase === 'connecting' && phase !== 'waiting') setState({ phase: 'off' })
  })

  const isLive = (current: AbortController): boolean => run === current && !current.signal.aborted

  // -- Host --

  const hostingMessage = (code: string | null, message: string | null): void =>
    setState({ phase: 'hosting', code, message })

  const inviteNext = async (
    auth: HostAuth,
    current: AbortController,
    queue: string[],
  ): Promise<Pending | null> => {
    const guestId = queue.shift()
    if (guestId === undefined) return null

    const invited = await session.invite()
    if (!isLive(current)) return null
    if (invited.ok) {
      await signaling.sendToGuest(auth, guestId, { type: 'offer', code: invited.value })
      return { guestId, since: now() }
    }
    if (invited.error === SESSION_FULL_MESSAGE) {
      await signaling.sendToGuest(auth, guestId, { type: 'full' })
    } else {
      // Another invite is being made: this guest is served on the next turn.
      queue.unshift(guestId)
    }

    return null
  }

  const serveRoom = async (auth: HostAuth, current: AbortController): Promise<void> => {
    const queue: string[] = []
    let pending: Pending | null = null

    while (isLive(current)) {
      if (pending && now() - pending.since > ANSWER_TIMEOUT_MS) pending = null
      pending ??= await inviteNext(auth, current, queue)
      if (!isLive(current)) return

      const polled = await signaling.pollHost(auth, current.signal)
      if (!isLive(current)) return
      if (!polled.ok) {
        if (polled.error === 'gone') {
          hostAuth = null
          hostingMessage(null, SHARING_UNAVAILABLE_MESSAGE)
          return
        }
        await sleep(RETRY_MS)
        continue
      }

      const message = polled.value
      if (message?.type === 'knock') queue.push(message.guestId)
      if (message?.type === 'answer' && message.guestId === pending?.guestId) {
        pending = null
        await session.acceptAnswer(message.code)
      }
    }
  }

  const host = async (): Promise<Result<void>> => {
    const isRoomLost = state.phase === 'hosting' && state.message !== null
    const canOpen = state.phase === 'off' || state.phase === 'failed' || isRoomLost
    if (!canOpen) return err('A room is already open')

    const current = new AbortController()
    run = current
    if (isRoomLost) hostingMessage(null, null)
    else setState({ phase: 'opening' })
    const opened = await signaling.open()
    if (!isLive(current)) {
      if (opened.ok) void signaling.close(opened.value)
      return err(HOST_CANCELLED_MESSAGE)
    }
    if (!opened.ok) {
      run = null
      if (isRoomLost) hostingMessage(null, SHARING_UNAVAILABLE_MESSAGE)
      else setState({ phase: 'failed', message: SHARING_UNAVAILABLE_MESSAGE })
      return err(SHARING_UNAVAILABLE_MESSAGE)
    }
    // Starting locks the editor and clears undo, so it waits until the room is open.
    if (!isRoomLost) {
      const started = session.start()
      if (!started.ok) {
        run = null
        void signaling.close(opened.value)
        setState({ phase: 'off' })
        return started
      }
    }

    hostAuth = opened.value
    hostingMessage(opened.value.room, null)
    void serveRoom(opened.value, current)

    return ok(undefined)
  }

  // -- Guest --

  const failJoin = (current: AbortController, message: string): Result<void> => {
    if (run === current) run = null
    setState({ phase: 'off' })

    return err(message)
  }

  const answerOffer = async (
    guest: GuestAuth,
    current: AbortController,
    offerCode: string,
  ): Promise<Result<void>> => {
    const answered = await session.join(offerCode)
    if (!isLive(current)) return err(CANCELLED_MESSAGE)
    if (!answered.ok) return failJoin(current, answered.error)

    const sent = await signaling.sendAnswer(guest, answered.value)
    if (!isLive(current)) return err(CANCELLED_MESSAGE)
    if (!sent.ok) {
      session.cancel()
      return failJoin(current, JOIN_ERRORS[sent.error])
    }
    run = null
    setState({ phase: 'connecting' })

    return ok(undefined)
  }

  const waitForOffer = async (
    guest: GuestAuth,
    current: AbortController,
  ): Promise<Result<void>> => {
    const deadline = now() + OFFER_TIMEOUT_MS

    while (now() < deadline) {
      const polled = await signaling.pollGuest(guest, current.signal)
      if (!isLive(current)) return err(CANCELLED_MESSAGE)
      if (!polled.ok) {
        if (polled.error === 'gone') return failJoin(current, ROOM_NOT_FOUND_MESSAGE)
        await sleep(RETRY_MS)
        continue
      }
      if (polled.value?.type === 'full') return failJoin(current, ROOM_FULL_MESSAGE)
      if (polled.value?.type === 'offer') return answerOffer(guest, current, polled.value.code)
    }

    if (!isLive(current)) return err(CANCELLED_MESSAGE)
    return failJoin(current, HOST_NO_ANSWER_MESSAGE)
  }

  const join = async (text: string): Promise<Result<void>> => {
    const code = normalizeRoomCode(text)
    if (code === null) return err(INVALID_ROOM_CODE_MESSAGE)
    if (state.phase !== 'off' && state.phase !== 'failed') {
      return err('Leave the current room first')
    }
    if (session.getSnapshot().phase === 'hosting') {
      return err('End your session before you join another one')
    }

    const current = new AbortController()
    run = current
    setState({ phase: 'joining', code })
    const knocked = await signaling.knock(code)
    if (!isLive(current)) return err(CANCELLED_MESSAGE)
    if (!knocked.ok) return failJoin(current, JOIN_ERRORS[knocked.error])

    return waitForOffer(knocked.value, current)
  }

  const cancel = (): void => {
    // A lost room opening again: the session and its guests stay, only the open stops.
    if (state.phase === 'hosting' && state.code === null && state.message === null) {
      stopRun()
      hostingMessage(null, SHARING_UNAVAILABLE_MESSAGE)
      return
    }
    const isOpening = state.phase === 'opening'
    if (!isOpening && state.phase !== 'joining' && state.phase !== 'connecting') return
    stopRun()
    // While the room opens, no session has started yet.
    if (!isOpening) session.cancel()
    setState({ phase: 'off' })
  }

  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getSnapshot: () => state,
    host,
    join,
    cancel,
  }
}
