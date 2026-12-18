import {
  KnockedSchema,
  RoomOpenedSchema,
  ToGuestMessageSchema,
  ToHostMessageSchema,
} from '@dotto/contract'
import type {
  RoomSignaling,
  SignalError,
  SignalResult,
} from '../application/room-signaling.port.ts'

export type RoomFetch = (input: string, init: RequestInit) => Promise<Response>

type Schema<T> = { safeParse(value: unknown): { success: true; data: T } | { success: false } }

const NO_CONTENT = 204

const failure = <T>(error: SignalError): SignalResult<T> => ({ ok: false, error })

const success = <T>(value: T): SignalResult<T> => ({ ok: true, value })

const errorOf = (response: Response | null): SignalError => {
  if (response?.status === 404) return 'gone'
  if (response?.status === 429) return 'busy'
  return 'offline'
}

export const createRoomSignaling = (
  fetchImpl: RoomFetch = (input, init) => fetch(input, init),
): RoomSignaling => {
  const post = async (
    action: string,
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<Response | null> => {
    try {
      return await fetchImpl(`/api/room/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: 'no-store',
        signal,
      })
    } catch {
      // No network, or the caller aborted: both end this call as offline.
      return null
    }
  }

  const readJson = async <T>(response: Response, schema: Schema<T>): Promise<T | null> => {
    const raw: unknown = await response.json().catch(() => undefined)
    const parsed = schema.safeParse(raw)

    return parsed.success ? parsed.data : null
  }

  const call = async <T>(
    action: string,
    body: unknown,
    schema: Schema<T>,
  ): Promise<SignalResult<T>> => {
    const response = await post(action, body)
    if (!response?.ok) return failure(errorOf(response))
    const value = await readJson(response, schema)

    return value === null ? failure('offline') : success(value)
  }

  const send = async (action: string, body: unknown): Promise<SignalResult<void>> => {
    const response = await post(action, body)

    return response?.ok ? success(undefined) : failure(errorOf(response))
  }

  const poll = async <T>(
    body: unknown,
    schema: Schema<T>,
    signal: AbortSignal,
  ): Promise<SignalResult<T | null>> => {
    const response = await post('poll', body, signal)
    if (response?.status === NO_CONTENT) return success(null)
    if (!response?.ok) return failure(errorOf(response))

    // A message the contract does not know is dropped, not treated as a broken room.
    return success(await readJson(response, schema))
  }

  return {
    open: () => call('open', undefined, RoomOpenedSchema),
    async close(host) {
      await post('close', host)
    },
    async knock(room) {
      const knocked = await call('knock', { room }, KnockedSchema)

      return knocked.ok ? success({ room, guestId: knocked.value.guestId }) : knocked
    },
    sendToGuest: (host, guestId, message) => send('host-send', { ...host, guestId, message }),
    sendAnswer: (guest, answer) => send('guest-send', { ...guest, answer }),
    pollHost: (host, signal) => poll(host, ToHostMessageSchema, signal),
    pollGuest: (guest, signal) => poll(guest, ToGuestMessageSchema, signal),
  }
}
