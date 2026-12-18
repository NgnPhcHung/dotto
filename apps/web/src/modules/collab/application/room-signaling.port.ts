import type {
  GuestAuth,
  HostAuth,
  RoomOpened,
  ToGuestMessage,
  ToHostMessage,
} from '@dotto/contract'

/** gone: no such room or guest (closed, expired, wrong code). busy: rate limited. offline: anything else. */
export type SignalError = 'gone' | 'busy' | 'offline'

export type SignalResult<T> = { ok: true; value: T } | { ok: false; error: SignalError }

/** The room mailbox on the server. It carries connection codes so people do not have to. */
export type RoomSignaling = {
  open(): Promise<SignalResult<RoomOpened>>
  close(host: HostAuth): Promise<void>
  knock(room: string): Promise<SignalResult<GuestAuth>>
  sendToGuest(host: HostAuth, guestId: string, message: ToGuestMessage): Promise<SignalResult<void>>
  sendAnswer(guest: GuestAuth, answer: string): Promise<SignalResult<void>>
  /** Waits up to the server's poll time; null when nothing came. */
  pollHost(host: HostAuth, signal: AbortSignal): Promise<SignalResult<ToHostMessage | null>>
  pollGuest(guest: GuestAuth, signal: AbortSignal): Promise<SignalResult<ToGuestMessage | null>>
}
