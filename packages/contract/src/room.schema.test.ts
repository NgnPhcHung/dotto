import { describe, expect, it } from 'vitest'
import { LIMITS } from './limits.ts'
import {
  formatRoomCode,
  GuestSendSchema,
  HostSendSchema,
  normalizeRoomCode,
  PollRequestSchema,
  RoomCodeSchema,
  ToGuestMessageSchema,
  ToHostMessageSchema,
} from './room.schema.ts'

const ok = (s: { safeParse: (v: unknown) => { success: boolean } }, v: unknown) =>
  expect(s.safeParse(v).success).toBe(true)
const bad = (s: { safeParse: (v: unknown) => { success: boolean } }, v: unknown) =>
  expect(s.safeParse(v).success).toBe(false)

const SECRET = '0123456789abcdef0123456789abcdef'

describe('room code', () => {
  it('accepts six Crockford characters', () => {
    ok(RoomCodeSchema, 'K7Q4PX')
    ok(RoomCodeSchema, '000000')
  })

  it('rejects other lengths, lower case and the letters I, L, O, U', () => {
    for (const code of ['K7Q4P', 'K7Q4PXX', 'k7q4px', 'K7Q4PI', 'K7Q4PL', 'K7Q4PO', 'K7Q4PU']) {
      bad(RoomCodeSchema, code)
    }
  })

  it('normalizeRoomCode: ignores case, spaces and dashes, reads O as 0 and I, L as 1', () => {
    expect(normalizeRoomCode(' k7q-4px ')).toBe('K7Q4PX')
    expect(normalizeRoomCode('k7q 4px')).toBe('K7Q4PX')
    expect(normalizeRoomCode('OIL-ABC')).toBe('011ABC')
  })

  it('normalizeRoomCode: null for text that cannot be a code', () => {
    expect(normalizeRoomCode('')).toBeNull()
    expect(normalizeRoomCode('K7Q4P')).toBeNull()
    expect(normalizeRoomCode('K7Q4PU')).toBeNull()
    expect(normalizeRoomCode('pd1.abcdef')).toBeNull()
  })

  it('formatRoomCode: a dash in the middle', () => {
    expect(formatRoomCode('K7Q4PX')).toBe('K7Q-4PX')
  })
})

describe('mailbox messages', () => {
  it('to host: knock and answer', () => {
    ok(ToHostMessageSchema, { type: 'knock', guestId: SECRET })
    ok(ToHostMessageSchema, { type: 'answer', guestId: SECRET, code: 'pd1.x' })
    bad(ToHostMessageSchema, { type: 'knock', guestId: 'nope' })
    bad(ToHostMessageSchema, { type: 'answer', guestId: SECRET, code: '' })
  })

  it('to guest: offer and full', () => {
    ok(ToGuestMessageSchema, { type: 'offer', code: 'pd1.x' })
    ok(ToGuestMessageSchema, { type: 'full' })
    bad(ToGuestMessageSchema, { type: 'full', extra: 1 })
    bad(ToGuestMessageSchema, { type: 'offer', code: 'x'.repeat(LIMITS.maxCodeChars + 1) })
  })
})

describe('request bodies', () => {
  it('host send needs the host key and a guest id', () => {
    const body = { room: 'K7Q4PX', hostKey: SECRET, guestId: SECRET, message: { type: 'full' } }
    ok(HostSendSchema, body)
    bad(HostSendSchema, { ...body, hostKey: undefined })
  })

  it('guest send carries one answer code', () => {
    ok(GuestSendSchema, { room: 'K7Q4PX', guestId: SECRET, answer: 'pd1.x' })
    bad(GuestSendSchema, { room: 'K7Q4PX', guestId: SECRET, answer: '' })
  })

  it('poll is either the host or a guest', () => {
    ok(PollRequestSchema, { room: 'K7Q4PX', hostKey: SECRET })
    ok(PollRequestSchema, { room: 'K7Q4PX', guestId: SECRET })
    bad(PollRequestSchema, { room: 'K7Q4PX' })
  })
})
