import { describe, expect, it } from 'vitest'
import { ConnectionCodeSchema, PeerControlSchema, PixelOpSchema } from './collab.schema.ts'
import { LIMITS } from './limits.ts'

const ok = (s: { safeParse: (v: unknown) => { success: boolean } }, v: unknown) =>
  expect(s.safeParse(v).success).toBe(true)
const bad = (s: { safeParse: (v: unknown) => { success: boolean } }, v: unknown) =>
  expect(s.safeParse(v).success).toBe(false)

describe('ConnectionCodeSchema', () => {
  const code = { v: 1, type: 'offer', sdp: 'x' }
  it('accepts offer and answer', () => {
    ok(ConnectionCodeSchema, code)
    ok(ConnectionCodeSchema, { ...code, type: 'answer' })
  })
  it('rejects bad input', () => {
    bad(ConnectionCodeSchema, { ...code, extra: 1 })
    bad(ConnectionCodeSchema, { ...code, v: 2 })
    bad(ConnectionCodeSchema, { ...code, type: 'x' })
    bad(ConnectionCodeSchema, { ...code, sdp: '' })
    bad(ConnectionCodeSchema, { ...code, sdp: 'x'.repeat(LIMITS.maxCodeChars + 1) })
  })
  it('accepts sdp at the cap', () => {
    ok(ConnectionCodeSchema, { ...code, sdp: 'x'.repeat(LIMITS.maxCodeChars) })
  })
})

describe('PeerControlSchema', () => {
  const cursor = { type: 'cursor', slot: 0, x: 1, y: 2 }
  const peer = { slot: 1, name: 'ann', color: '#ff0000' }
  const roster = { type: 'roster', you: 1, peers: [peer] }
  it('accepts each member', () => {
    ok(PeerControlSchema, cursor)
    ok(PeerControlSchema, { type: 'cursor-gone', slot: LIMITS.maxPeers - 1 })
    ok(PeerControlSchema, roster)
    ok(PeerControlSchema, { type: 'bye' })
  })
  it('rejects unknown key and type', () => {
    bad(PeerControlSchema, { ...cursor, extra: 1 })
    bad(PeerControlSchema, { type: 'bye', extra: 1 })
    bad(PeerControlSchema, { type: 'nope' })
  })
  it('rejects out of range', () => {
    bad(PeerControlSchema, { ...cursor, slot: LIMITS.maxPeers })
    bad(PeerControlSchema, { ...cursor, slot: -1 })
    bad(PeerControlSchema, { ...cursor, x: LIMITS.maxSide })
    bad(PeerControlSchema, { ...cursor, y: -1 })
  })
  it('accepts boundary values', () => {
    ok(PeerControlSchema, { ...roster, peers: [{ ...peer, name: 'x'.repeat(LIMITS.maxPeerName) }] })
    ok(PeerControlSchema, {
      ...roster,
      peers: Array.from({ length: LIMITS.maxPeers }, (_, slot) => ({ ...peer, slot })),
    })
    ok(PeerControlSchema, { ...cursor, x: LIMITS.maxSide - 1 })
  })
  it('rejects an unknown key on a roster peer', () => {
    bad(PeerControlSchema, { ...roster, peers: [{ ...peer, extra: 1 }] })
  })
  it('rejects duplicate peer slots', () => {
    const r = PeerControlSchema.safeParse({ ...roster, peers: [peer, { ...peer, name: 'bob' }] })
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.message).toBe('peer slots must be unique')
  })
  it('rejects bad roster', () => {
    bad(PeerControlSchema, {
      ...roster,
      peers: Array.from({ length: LIMITS.maxPeers + 1 }, () => peer),
    })
    bad(PeerControlSchema, { ...roster, peers: [{ ...peer, color: 'red' }] })
    bad(PeerControlSchema, { ...roster, peers: [{ ...peer, name: '' }] })
    bad(PeerControlSchema, {
      ...roster,
      peers: [{ ...peer, name: 'x'.repeat(LIMITS.maxPeerName + 1) }],
    })
  })
})

describe('LIMITS', () => {
  it('sizes a peer message as a whole file', () => {
    expect(LIMITS.maxPeerMessageBytes).toBe(LIMITS.maxFileBytes)
  })
})

describe('PixelOpSchema', () => {
  const b = (n: number) => new Uint8Array(n)
  const op = { l: 'a', f: 0, i: b(8), c: b(8) }
  it('accepts a valid op', () => {
    ok(PixelOpSchema, op)
    ok(PixelOpSchema, { ...op, f: LIMITS.maxFrames - 1 })
  })
  it('rejects bad input', () => {
    bad(PixelOpSchema, { ...op, extra: 1 })
    bad(PixelOpSchema, { ...op, c: b(4) })
    bad(PixelOpSchema, { ...op, i: b(6), c: b(6) })
    bad(PixelOpSchema, { ...op, i: b(0), c: b(0) })
    bad(PixelOpSchema, { ...op, f: -1 })
    bad(PixelOpSchema, { ...op, f: LIMITS.maxFrames })
    bad(PixelOpSchema, { ...op, i: [0, 0, 0, 0], c: [0, 0, 0, 0] })
  })
  it('rejects a fake Uint8Array without throwing', () => {
    const fake = Object.setPrototypeOf({}, new Uint8Array(8))
    expect(() => PixelOpSchema.safeParse({ ...op, i: fake })).not.toThrow()
    bad(PixelOpSchema, { ...op, i: fake })
    bad(PixelOpSchema, { ...op, c: fake })
  })
  it('rejects an op whose own prototype is not Object.prototype', () => {
    const r = PixelOpSchema.safeParse(Object.setPrototypeOf({ ...op }, new Uint8Array(8)))
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.code).toBe('custom')
  })
  it('enforces the size cap', () => {
    const cap = 4 * LIMITS.maxSide ** 2
    ok(PixelOpSchema, { ...op, i: b(cap), c: b(cap) })
    bad(PixelOpSchema, { ...op, i: b(cap + 4), c: b(cap + 4) })
  })
})
