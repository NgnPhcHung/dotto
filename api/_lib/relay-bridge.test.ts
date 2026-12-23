import { readFileSync } from 'node:fs'
import type { ToolName } from '@dotto/contract'
import { describe, expect, it, vi } from 'vitest'
import type * as RedisModule from './redis.ts'
import {
  CONFIRM_REPLY_WAIT_SECONDS,
  createRelayBridge,
  readDeliverableRequest,
} from './relay-bridge.ts'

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
    fakeRedis.lrem.mockResolvedValueOnce(1)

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

describe('createRelayBridge.call: late reply', () => {
  it('the tab took the call but no reply came in time: says so instead of not connected', async () => {
    fakeRedis.lrem.mockResolvedValueOnce(0)

    const reply = await createRelayBridge(TOKEN).call('new_document', { width: 32, height: 32 })

    expect(reply).toMatchObject({
      ok: false,
      errors: [
        {
          message:
            'The editor tab took the call but did not answer in time. Check the tab before you try again.',
        },
      ],
    })
  })
})

describe('vercel.json', () => {
  it('gives a function more time than the confirm reply wait plus 10 s', () => {
    const config = readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8')
    const maxDurationSeconds = Number(config.match(/"maxDuration":\s*(\d+)/)?.[1])

    expect(maxDurationSeconds).toBeGreaterThan(CONFIRM_REPLY_WAIT_SECONDS + 10)
  })
})

describe('createRelayBridge.call: reply wait', () => {
  it('a confirm tool is answered before an MCP client gives up after its default 60 s', () => {
    expect(CONFIRM_REPLY_WAIT_SECONDS).toBeLessThan(60)
  })

  it.each<[ToolName, unknown, number]>([
    ['new_document', { width: 32, height: 32 }, 55],
    ['start_session', undefined, 55],
    ['set_fps', { fps: 12 }, 20],
  ])(
    '%s %j: waits %i s for the reply, and the queue lives longer than that',
    async (tool, args, waitSeconds) => {
      fakeRedis.blpop.mockClear()
      fakeRedis.expire.mockClear()

      await createRelayBridge(TOKEN).call(tool, args)

      expect(fakeRedis.blpop).toHaveBeenCalledWith(expect.stringMatching(/^res:/), waitSeconds)
      const queueTtl = fakeRedis.expire.mock.calls[0]?.[1]
      expect(queueTtl).toBeGreaterThan(waitSeconds)
    },
  )
})

describe('readDeliverableRequest', () => {
  const NOW = 1_000_000
  // A confirm tool waits 55 s for its reply, any other tool 20 s.
  const wrap = (tool: string, args: unknown, waitMs: number, leftMs: number): string =>
    JSON.stringify({
      queuedAt: NOW + leftMs - waitMs,
      request: { id: '6f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f', tool, args },
    })
  const NEW_DOC = { width: 32, height: 32 }

  it.each([
    ['new_document', NEW_DOC, 55_000, 50_000, 'deliver'],
    ['new_document', NEW_DOC, 55_000, 49_999, 'stale'],
    ['clear_palette', undefined, 55_000, 55_000, 'deliver'],
    ['clear_palette', undefined, 55_000, 46_000, 'stale'],
    ['open_document', { document: '{}' }, 55_000, 50_000, 'deliver'],
    ['start_session', undefined, 55_000, 49_999, 'stale'],
    ['join_session', { code: 'ABC123' }, 55_000, 50_000, 'deliver'],
    ['join_session', { code: 'ABC123' }, 55_000, 10_000, 'stale'],
    ['end_session', undefined, 20_000, 3_000, 'deliver'],
    ['set_fps', { fps: 12 }, 20_000, 3_000, 'deliver'],
    ['set_fps', { fps: 12 }, 20_000, 2_999, 'stale'],
  ])('%s %j: %i ms wait, %i ms left: %s', (tool, args, waitMs, leftMs, status) => {
    expect(readDeliverableRequest(wrap(tool, args, waitMs, leftMs), NOW).status).toBe(status)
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
