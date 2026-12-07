import { describe, expect, it, vi } from 'vitest'
import type * as RedisModule from './redis.ts'
import { createRelayBridge, readDeliverableRequest } from './relay-bridge.ts'

const fakeRedis = vi.hoisted(() => ({
  rpush: vi.fn<(key: string, value: string) => Promise<number>>().mockResolvedValue(1),
  expire: vi.fn().mockResolvedValue(1),
  blpop: vi.fn().mockResolvedValue(null),
  lrem: vi.fn<(key: string, count: number, value: string) => Promise<number>>(),
  disconnect: vi.fn(),
}))

vi.mock('./redis.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof RedisModule>()),
  openRedis: () => fakeRedis,
}))

const TOKEN = '0123456789abcdef0123456789abcdef'

describe('createRelayBridge.call', () => {
  it('no tab answers in time: removes exactly the queued envelope and reports not connected', async () => {
    const reply = await createRelayBridge(TOKEN).call('set_fps', { fps: 12 })

    const queued = fakeRedis.rpush.mock.calls[0]?.[1]
    expect(JSON.parse(queued ?? '')).toMatchObject({
      queuedAt: expect.any(Number),
      request: { tool: 'set_fps', args: { fps: 12 } },
    })
    expect(fakeRedis.lrem).toHaveBeenCalledWith(`req:${TOKEN}`, 1, queued)
    expect(reply).toMatchObject({
      ok: false,
      errors: [{ message: expect.stringMatching(/not connected/) }],
    })
  })
})

describe('readDeliverableRequest', () => {
  const NOW = 1_000_000
  const wrap = (tool: string, args: unknown, leftMs: number): string =>
    JSON.stringify({
      queuedAt: NOW + leftMs - 20_000,
      request: { id: '6f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f', tool, args },
    })
  const NEW_DOC = { width: 32, height: 32 }

  it.each([
    ['new_document', NEW_DOC, 16_000, 'deliver'],
    ['new_document', NEW_DOC, 15_999, 'stale'],
    ['set_fps', { fps: 12 }, 3_000, 'deliver'],
    ['set_fps', { fps: 12 }, 2_999, 'stale'],
  ])('%s with %i ms left: %s', (tool, args, leftMs, status) => {
    expect(readDeliverableRequest(wrap(tool, args, leftMs), NOW).status).toBe(status)
  })

  it('an old raw BridgeRequest without the envelope is invalid', () => {
    const raw = JSON.stringify({
      id: '6f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f',
      tool: 'set_fps',
      args: { fps: 12 },
    })

    expect(readDeliverableRequest(raw, NOW)).toStrictEqual({ status: 'invalid' })
  })
})
