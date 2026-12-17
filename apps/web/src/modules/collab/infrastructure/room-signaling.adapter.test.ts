import { describe, expect, it } from 'vitest'
import { createRoomSignaling, type RoomFetch } from './room-signaling.adapter.ts'

const SECRET = '0123456789abcdef0123456789abcdef'
const HOST = { room: 'K7Q4PX', hostKey: SECRET }
const GUEST = { room: 'K7Q4PX', guestId: SECRET }

type Call = { url: string; body: unknown }

const fakeFetch = (
  answer: (url: string) => Response | Promise<Response>,
): { calls: Call[]; fetchImpl: RoomFetch } => {
  const calls: Call[] = []
  const fetchImpl: RoomFetch = async (url, init) => {
    calls.push({ url, body: init.body === undefined ? undefined : JSON.parse(String(init.body)) })
    return answer(url)
  }

  return { calls, fetchImpl }
}

describe('room signaling adapter', () => {
  it('open: posts to /api/room/open and returns the room', async () => {
    const { calls, fetchImpl } = fakeFetch(() => Response.json(HOST))

    expect(await createRoomSignaling(fetchImpl).open()).toEqual({ ok: true, value: HOST })
    expect(calls).toEqual([{ url: '/api/room/open', body: undefined }])
  })

  it('knock: returns the room with the guest id the server made', async () => {
    const { calls, fetchImpl } = fakeFetch(() => Response.json({ guestId: SECRET }))

    expect(await createRoomSignaling(fetchImpl).knock('K7Q4PX')).toEqual({ ok: true, value: GUEST })
    expect(calls[0]?.body).toEqual({ room: 'K7Q4PX' })
  })

  it.each([
    [404, 'gone'],
    [429, 'busy'],
    [500, 'offline'],
  ])('a %i answer is the %s error', async (status, error) => {
    const { fetchImpl } = fakeFetch(() => new Response(null, { status }))

    expect(await createRoomSignaling(fetchImpl).knock('K7Q4PX')).toEqual({ ok: false, error })
  })

  it('a fetch that throws is offline', async () => {
    const signaling = createRoomSignaling(() => Promise.reject(new TypeError('Failed to fetch')))

    expect(await signaling.open()).toEqual({ ok: false, error: 'offline' })
  })

  it('a 200 body that fails the schema is offline', async () => {
    const { fetchImpl } = fakeFetch(() => Response.json({ room: 'nope' }))

    expect(await createRoomSignaling(fetchImpl).open()).toEqual({ ok: false, error: 'offline' })
  })

  it('sends carry the auth and the payload in the body', async () => {
    const { calls, fetchImpl } = fakeFetch(() => new Response(null, { status: 204 }))
    const signaling = createRoomSignaling(fetchImpl)

    await signaling.sendToGuest(HOST, SECRET, { type: 'full' })
    await signaling.sendAnswer(GUEST, 'pd1.answer')
    await signaling.close(HOST)

    expect(calls).toEqual([
      { url: '/api/room/host-send', body: { ...HOST, guestId: SECRET, message: { type: 'full' } } },
      { url: '/api/room/guest-send', body: { ...GUEST, answer: 'pd1.answer' } },
      { url: '/api/room/close', body: HOST },
    ])
  })

  it('poll: 204 is null, a message is parsed, an unknown message is null', async () => {
    const answers = [
      new Response(null, { status: 204 }),
      Response.json({ type: 'knock', guestId: SECRET }),
      Response.json({ type: 'party' }),
    ]
    const { fetchImpl } = fakeFetch(() => answers.shift() ?? new Response(null, { status: 500 }))
    const signaling = createRoomSignaling(fetchImpl)
    const { signal } = new AbortController()

    expect(await signaling.pollHost(HOST, signal)).toEqual({ ok: true, value: null })
    expect(await signaling.pollHost(HOST, signal)).toEqual({
      ok: true,
      value: { type: 'knock', guestId: SECRET },
    })
    expect(await signaling.pollGuest(GUEST, signal)).toEqual({ ok: true, value: null })
  })

  it('poll of a closed room is gone', async () => {
    const { fetchImpl } = fakeFetch(() => new Response(null, { status: 404 }))

    const polled = await createRoomSignaling(fetchImpl).pollGuest(
      GUEST,
      new AbortController().signal,
    )

    expect(polled).toEqual({ ok: false, error: 'gone' })
  })
})
