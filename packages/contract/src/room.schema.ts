import './zod-config.ts'
import { z } from 'zod'
import { LIMITS } from './limits.ts'

/** Crockford base32: no I, L, O or U, so a code read aloud or typed by hand is hard to get wrong. */
export const ROOM_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
export const ROOM_CODE_LENGTH = 6

const ROOM_CODE_PATTERN = new RegExp(`^[${ROOM_CODE_ALPHABET}]{${ROOM_CODE_LENGTH}}$`)
const ROOM_SECRET_PATTERN = /^[0-9a-f]{32}$/

export const RoomCodeSchema = z.string().regex(ROOM_CODE_PATTERN)
/** 128-bit random secret as 32 lowercase hex characters: the host key and every guest id. */
export const RoomSecretSchema = z.string().regex(ROOM_SECRET_PATTERN)

const SignalCodeSchema = z.string().min(1).max(LIMITS.maxCodeChars)

/**
 * Turns what a person typed into a room code: case, spaces and dashes are ignored, and the
 * look-alike letters O, I and L are read as 0, 1 and 1.
 *
 * @returns the code, or null when the text cannot be a room code.
 */
export const normalizeRoomCode = (text: string): string | null => {
  const code = text
    .toUpperCase()
    .replaceAll(/[\s-]/g, '')
    .replaceAll('O', '0')
    .replaceAll(/[IL]/g, '1')

  return ROOM_CODE_PATTERN.test(code) ? code : null
}

/** `K7Q4PX` -> `K7Q-4PX`, easier to read out. */
export const formatRoomCode = (code: string): string =>
  `${code.slice(0, ROOM_CODE_LENGTH / 2)}-${code.slice(ROOM_CODE_LENGTH / 2)}`

// -- Mailbox messages --

export const ToHostMessageSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('knock'), guestId: RoomSecretSchema }),
  z.strictObject({ type: z.literal('answer'), guestId: RoomSecretSchema, code: SignalCodeSchema }),
])

export const ToGuestMessageSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('offer'), code: SignalCodeSchema }),
  z.strictObject({ type: z.literal('full') }),
])

// -- Request and response bodies --

export const RoomOpenedSchema = z.strictObject({ room: RoomCodeSchema, hostKey: RoomSecretSchema })
export const HostAuthSchema = RoomOpenedSchema
export const KnockRequestSchema = z.strictObject({ room: RoomCodeSchema })
export const KnockedSchema = z.strictObject({ guestId: RoomSecretSchema })
export const GuestAuthSchema = z.strictObject({ room: RoomCodeSchema, guestId: RoomSecretSchema })
export const HostSendSchema = z.strictObject({
  ...HostAuthSchema.shape,
  guestId: RoomSecretSchema,
  message: ToGuestMessageSchema,
})
export const GuestSendSchema = z.strictObject({
  ...GuestAuthSchema.shape,
  answer: SignalCodeSchema,
})
export const PollRequestSchema = z.union([HostAuthSchema, GuestAuthSchema])

export type ToHostMessage = z.infer<typeof ToHostMessageSchema>
export type ToGuestMessage = z.infer<typeof ToGuestMessageSchema>
export type RoomOpened = z.infer<typeof RoomOpenedSchema>
export type HostAuth = z.infer<typeof HostAuthSchema>
export type GuestAuth = z.infer<typeof GuestAuthSchema>
