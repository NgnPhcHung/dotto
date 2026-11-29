import { expect, it, vi } from 'vitest'

it('never probes Function when contract schemas are built and parsed', async () => {
  const spy = vi.spyOn(globalThis, 'Function')
  const { BridgeRequestSchema, DocumentV1Schema, PointSchema } = await import('./index.ts')
  DocumentV1Schema.safeParse({})
  PointSchema.safeParse({ x: 1, y: 2 })
  BridgeRequestSchema.safeParse({})
  expect(spy).not.toHaveBeenCalled()
})
