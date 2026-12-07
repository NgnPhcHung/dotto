import './zod-config.ts'
import { z } from 'zod'
import { LIMITS } from './limits.ts'

// 1-based, the same number the timeline counter shows.
export const FrameNumberSchema = z.int().min(1).max(LIMITS.maxFrames)

export const EmptyArgsSchema = z.strictObject({})

export const NewDocumentArgsSchema = z.strictObject({
  width: z.int().min(1).max(LIMITS.maxSide),
  height: z.int().min(1).max(LIMITS.maxSide),
})

export const SetActiveFrameArgsSchema = z.strictObject({ frame: FrameNumberSchema })

export const MoveFrameArgsSchema = z.strictObject({ direction: z.enum(['left', 'right']) })

export const SetFpsArgsSchema = z.strictObject({ fps: z.int().min(1).max(LIMITS.maxFps) })

export const SetOnionSkinArgsSchema = z.strictObject({ on: z.boolean() })

export const SetPlayingArgsSchema = z.strictObject({ on: z.boolean() })

export type NewDocumentArgs = z.infer<typeof NewDocumentArgsSchema>
export type SetActiveFrameArgs = z.infer<typeof SetActiveFrameArgsSchema>
export type MoveFrameArgs = z.infer<typeof MoveFrameArgsSchema>
export type SetFpsArgs = z.infer<typeof SetFpsArgsSchema>
export type SetOnionSkinArgs = z.infer<typeof SetOnionSkinArgsSchema>
export type SetPlayingArgs = z.infer<typeof SetPlayingArgsSchema>
