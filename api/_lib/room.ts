import { randomBytes, randomInt } from 'node:crypto'
import {
  type GuestAuth,
  GuestSendSchema,
  type HostAuth,
  HostAuthSchema,
  HostSendSchema,
  KnockRequestSchema,
  PollRequestSchema,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  type RoomOpened,
  type ToHostMessage,
} from '@dotto/contract'
import { openRedis } from './redis.ts'
import { notFound } from './relay-token.ts'

/** The room lives this long after the host's last poll. */
const ROOM_TTL_SECONDS = 30 * 60
const GUEST_BOX_TTL_SECONDS = 2 * 60
const POLL_WAIT_SECONDS = 25
const RATE_WINDOW_SECONDS = 60
const MAX_OPENS_PER_WINDOW = 10
// Each knock is one guess at a room code: this cap keeps guessing slow.
const MAX_KNOCKS_PER_WINDOW = 20
// The largest body carries one connection code (LIMITS.maxCodeChars) plus a few ids.
const MAX_BODY_BYTES = 32 * 1024
const OPEN_ATTEMPTS = 5

/** The Redis calls the room makes. ioredis fits it; so does the in-memory store of `pnpm dev`. */
export type RoomRedis = {
  set(key: string, value: string, ex: 'EX', seconds: number, nx: 'NX'): Promise<'OK' | null>
  get(key: string): Promise<string | null>
  exists(...keys: Array<string>): Promise<number>
  del(...keys: Array<string>): Promise<number>
  expire(key: string, seconds: number): Promise<number>
  incr(key: string): Promise<number>
  sadd(key: string, member: string): Promise<number>
  sismember(key: string, member: string): Promise<number>
  rpush(key: string, value: string): Promise<number>
  blpop(key: string, timeoutSeconds: number): Promise<[string, string] | null>
  disconnect(): void
}

const roomKey = (room: string): string => `room:${room}`
const hostBoxKey = (room: string): string => `room:${room}:host`
const guestsKey = (room: string): string => `room:${room}:guests`
const guestBoxKey = (room: string, guestId: string): string => `room:${room}:g:${guestId}`
const rateKey = (action: string, ip: string): string => `rate:room-${action}:${ip}`

const newSecret = (): string => randomBytes(16).toString('hex')

const newRoomCode = (): string =>
  Array.from(
    { length: ROOM_CODE_LENGTH },
    () => ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)],
  ).join('')

const noContent = (): Response => new Response(null, { status: 204 })

// -- Request checks --

type BodySchema<T> = {
  safeParse(value: unknown): { success: true; data: T } | { success: false }
}

const readBody = async <T>(request: Request, schema: BodySchema<T>): Promise<T | Response> => {
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) {
    return new Response('Body too large', { status: 413 })
  }
  const text = await request.text()
  if (text.length > MAX_BODY_BYTES) return new Response('Body too large', { status: 413 })

  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    // Not JSON: the same 400 as a body that fails the schema.
    return new Response('Invalid body', { status: 400 })
  }
  const parsed = schema.safeParse(raw)

  return parsed.success ? parsed.data : new Response('Invalid body', { status: 400 })
}

// Vercel sets x-forwarded-for to the client address; elsewhere every caller shares one bucket.
const clientIp = (request: Request): string =>
  request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'

const isRateLimited = async (
  redis: RoomRedis,
  action: string,
  request: Request,
  max: number,
): Promise<boolean> => {
  const key = rateKey(action, clientIp(request))
  const count = await redis.incr(key)
  if (count === 1) await redis.expire(key, RATE_WINDOW_SECONDS)

  return count > max
}

const tooManyRequests = (): Response =>
  new Response('Too many requests', {
    status: 429,
    headers: { 'Retry-After': String(RATE_WINDOW_SECONDS) },
  })

const isHost = async (redis: RoomRedis, { room, hostKey }: HostAuth): Promise<boolean> =>
  (await redis.get(roomKey(room))) === hostKey

const isGuest = async (redis: RoomRedis, { room, guestId }: GuestAuth): Promise<boolean> => {
  const [roomCount, isMember] = await Promise.all([
    redis.exists(roomKey(room)),
    redis.sismember(guestsKey(room), guestId),
  ])

  return roomCount === 1 && isMember === 1
}

const pushJson = async (
  redis: RoomRedis,
  key: string,
  value: unknown,
  ttl: number,
): Promise<void> => {
  await redis.rpush(key, JSON.stringify(value))
  await redis.expire(key, ttl)
}

const popJson = async (redis: RoomRedis, key: string): Promise<Response> => {
  const popped = await redis.blpop(key, POLL_WAIT_SECONDS)

  return popped === null
    ? noContent()
    : new Response(popped[1], { headers: { 'Content-Type': 'application/json' } })
}

// -- Actions --

const open = async (redis: RoomRedis, request: Request): Promise<Response> => {
  if (await isRateLimited(redis, 'open', request, MAX_OPENS_PER_WINDOW)) return tooManyRequests()

  const hostKey = newSecret()
  for (let attempt = 0; attempt < OPEN_ATTEMPTS; attempt += 1) {
    const room = newRoomCode()
    const created = await redis.set(roomKey(room), hostKey, 'EX', ROOM_TTL_SECONDS, 'NX')
    if (created === 'OK') return Response.json({ room, hostKey } satisfies RoomOpened)
  }

  return new Response('No free room code, try again', { status: 503 })
}

const close = async (redis: RoomRedis, request: Request): Promise<Response> => {
  const body = await readBody(request, HostAuthSchema)
  if (body instanceof Response) return body
  if (!(await isHost(redis, body))) return notFound()

  await redis.del(roomKey(body.room), hostBoxKey(body.room), guestsKey(body.room))

  return noContent()
}

const knock = async (redis: RoomRedis, request: Request): Promise<Response> => {
  const body = await readBody(request, KnockRequestSchema)
  if (body instanceof Response) return body
  if (await isRateLimited(redis, 'knock', request, MAX_KNOCKS_PER_WINDOW)) {
    return tooManyRequests()
  }
  if ((await redis.exists(roomKey(body.room))) !== 1) return notFound()

  const guestId = newSecret()
  await redis.sadd(guestsKey(body.room), guestId)
  await redis.expire(guestsKey(body.room), ROOM_TTL_SECONDS)
  const message: ToHostMessage = { type: 'knock', guestId }
  await pushJson(redis, hostBoxKey(body.room), message, ROOM_TTL_SECONDS)

  return Response.json({ guestId })
}

const poll = async (redis: RoomRedis, request: Request): Promise<Response> => {
  const body = await readBody(request, PollRequestSchema)
  if (body instanceof Response) return body

  if ('hostKey' in body) {
    if (!(await isHost(redis, body))) return notFound()
    // The host's poll keeps the room alive.
    await Promise.all(
      [roomKey, hostBoxKey, guestsKey].map((key) => redis.expire(key(body.room), ROOM_TTL_SECONDS)),
    )

    return popJson(redis, hostBoxKey(body.room))
  }
  if (!(await isGuest(redis, body))) return notFound()

  return popJson(redis, guestBoxKey(body.room, body.guestId))
}

const hostSend = async (redis: RoomRedis, request: Request): Promise<Response> => {
  const body = await readBody(request, HostSendSchema)
  if (body instanceof Response) return body
  const guest = { room: body.room, guestId: body.guestId }
  if (!(await isHost(redis, body)) || !(await isGuest(redis, guest))) return notFound()

  await pushJson(redis, guestBoxKey(body.room, body.guestId), body.message, GUEST_BOX_TTL_SECONDS)

  return noContent()
}

const guestSend = async (redis: RoomRedis, request: Request): Promise<Response> => {
  const body = await readBody(request, GuestSendSchema)
  if (body instanceof Response) return body
  if (!(await isGuest(redis, body))) return notFound()

  const message: ToHostMessage = { type: 'answer', guestId: body.guestId, code: body.answer }
  await pushJson(redis, hostBoxKey(body.room), message, ROOM_TTL_SECONDS)

  return noContent()
}

const ACTIONS: Readonly<Record<string, (redis: RoomRedis, request: Request) => Promise<Response>>> =
  {
    open,
    close,
    knock,
    poll,
    'host-send': hostSend,
    'guest-send': guestSend,
  }

// The Vercel dynamic route adds ?action=; a plain request only has it in the path.
const readAction = (request: Request): string => {
  const url = new URL(request.url)

  return url.searchParams.get('action') ?? url.pathname.split('/').at(-1) ?? ''
}

/** Room mailbox on any store: one store per request, disconnected when the request ends. */
export const handleRoomWith = async (
  openStore: () => RoomRedis,
  request: Request,
): Promise<Response> => {
  const name = readAction(request)
  const action = Object.hasOwn(ACTIONS, name) ? ACTIONS[name] : undefined
  if (!action) return notFound()

  const redis = openStore()
  try {
    return await action(redis, request)
  } finally {
    redis.disconnect()
  }
}

/** Room mailbox: /api/room/<action>, POST only. Secrets ride in the body, never in the URL. */
export const handleRoom = (request: Request): Promise<Response> =>
  handleRoomWith(openRedis, request)
