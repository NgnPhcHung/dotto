import './zod-config.ts'
import { z } from 'zod'
import { HexSchema, LayerIdSchema } from './document.schema.ts'
import { LIMITS } from './limits.ts'
import { PointSchema } from './op.schema.ts'

const SlotSchema = z
  .int()
  .min(0)
  .max(LIMITS.maxPeers - 1)

// instanceof alone passes an object that only has a Uint8Array prototype; its length getter then throws
const BytesSchema = z.custom<Uint8Array>((v) => v instanceof Uint8Array && ArrayBuffer.isView(v))

export const ConnectionCodeSchema = z.strictObject({
  v: z.literal(1),
  type: z.enum(['offer', 'answer']),
  sdp: z.string().min(1).max(LIMITS.maxCodeChars),
})

export const PeerControlSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('cursor'), slot: SlotSchema, ...PointSchema.shape }),
  z.strictObject({ type: z.literal('cursor-gone'), slot: SlotSchema }),
  z.strictObject({
    type: z.literal('roster'),
    you: SlotSchema,
    peers: z
      .array(
        z.strictObject({
          slot: SlotSchema,
          name: z.string().min(1).max(LIMITS.maxPeerName),
          color: HexSchema,
        }),
      )
      .max(LIMITS.maxPeers)
      .refine((ps) => new Set(ps.map((p) => p.slot)).size === ps.length, {
        message: 'peer slots must be unique',
        path: [],
      }),
  }),
  z.strictObject({ type: z.literal('bye') }),
])

// i and c are the bytes of a Uint32Array of pixel indices and a Uint32Array of colors
// lib0 can set __proto__ on a decoded op; zod's strict key loop walks inherited keys, so reject non-plain objects first
export const PixelOpSchema = z
  .custom<object>(
    (v) => typeof v === 'object' && v !== null && Object.getPrototypeOf(v) === Object.prototype,
  )
  .pipe(
    z.strictObject({
      l: LayerIdSchema,
      f: z
        .int()
        .min(0)
        .max(LIMITS.maxFrames - 1),
      i: BytesSchema,
      c: BytesSchema,
    }),
  )
  .refine(
    (o) =>
      o.i.length === o.c.length &&
      o.i.length > 0 &&
      o.i.length % 4 === 0 &&
      o.i.length / 4 <= LIMITS.maxSide * LIMITS.maxSide,
    {
      message: `i and c must be equal-length, non-empty, a multiple of 4 bytes, at most ${LIMITS.maxSide * LIMITS.maxSide} pixels`,
      path: ['i'],
    },
  )

export type ConnectionCode = z.infer<typeof ConnectionCodeSchema>
export type PeerControl = z.infer<typeof PeerControlSchema>
export type PixelOp = z.infer<typeof PixelOpSchema>
