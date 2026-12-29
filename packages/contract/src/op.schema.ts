import './zod-config.ts'
import { z } from 'zod'
import { HexSchema, LayerIdSchema } from './document.schema.ts'
import { LIMITS } from './limits.ts'
import { FrameNumberSchema } from './tool-args.schema.ts'

export const PointSchema = z.strictObject({
  x: z
    .int()
    .min(0)
    .max(LIMITS.maxSide - 1),
  y: z
    .int()
    .min(0)
    .max(LIMITS.maxSide - 1),
})

// Any shift that can still land a pixel on the largest canvas.
const OffsetSchema = z
  .int()
  .min(-(LIMITS.maxSide - 1))
  .max(LIMITS.maxSide - 1)

const NewStageSchema = z.boolean().optional()

export const OpSchema = z.discriminatedUnion('op', [
  z.strictObject({
    op: z.literal('pixels'),
    newStage: NewStageSchema,
    layer: LayerIdSchema,
    color: HexSchema,
    points: z.array(PointSchema).min(1).max(LIMITS.maxPointsPerBatch),
  }),
  z.strictObject({
    op: z.literal('line'),
    newStage: NewStageSchema,
    layer: LayerIdSchema,
    color: HexSchema,
    from: PointSchema,
    to: PointSchema,
  }),
  z.strictObject({
    op: z.literal('rect'),
    newStage: NewStageSchema,
    layer: LayerIdSchema,
    color: HexSchema,
    from: PointSchema,
    to: PointSchema,
    filled: z.boolean(),
  }),
  z.strictObject({
    op: z.literal('fill'),
    newStage: NewStageSchema,
    layer: LayerIdSchema,
    color: HexSchema,
    at: PointSchema,
  }),
  z.strictObject({
    op: z.literal('move'),
    newStage: NewStageSchema,
    layer: LayerIdSchema,
    from: PointSchema,
    to: PointSchema,
    by: z.strictObject({ x: OffsetSchema, y: OffsetSchema }),
  }),
])

export const ApplyOpsArgsSchema = z
  .strictObject({
    ops: z.array(OpSchema).min(1).max(LIMITS.maxOps),
    frame: FrameNumberSchema.optional(),
  })
  .refine(
    (a) =>
      a.ops.reduce((n, o) => n + (o.op === 'pixels' ? o.points.length : 0), 0) <=
      LIMITS.maxPointsPerBatch,
    { message: `at most ${LIMITS.maxPointsPerBatch} points per batch`, path: ['ops'] },
  )

export const RegionArgsSchema = z.strictObject({
  layer: LayerIdSchema,
  x: z
    .int()
    .min(0)
    .max(LIMITS.maxSide - 1),
  y: z
    .int()
    .min(0)
    .max(LIMITS.maxSide - 1),
  w: z.int().min(1).max(LIMITS.maxRegionSide),
  h: z.int().min(1).max(LIMITS.maxRegionSide),
  frame: FrameNumberSchema.optional(),
})

export type Point = z.infer<typeof PointSchema>
export type Op = z.infer<typeof OpSchema>
export type ApplyOpsArgs = z.infer<typeof ApplyOpsArgsSchema>
export type RegionArgs = z.infer<typeof RegionArgsSchema>
