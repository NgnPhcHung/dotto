import { Redis } from 'ioredis'

const REDIS_PROTOCOLS = ['redis:', 'rediss:'] as const
const CONNECT_TIMEOUT_MS = 5_000

/** Request queue of one editor tab. */
export const requestKey = (token: string): string => `req:${token}`

/** Id of the newest poll of one editor tab. */
export const pollerKey = (token: string): string => `poll:${token}`

/** Reply slot of one call. The token is part of the key, so a reply needs the token too. */
export const replyKey = (token: string, id: string): string => `res:${token}:${id}`

export const readRedisUrl = (env: Record<string, string | undefined>): string => {
  const url = env.REDIS_URL || env.KV_URL || env.DRAW_PIXEL_REDIS_URL
  const protocol = url ? URL.parse(url)?.protocol : undefined
  const isRedisUrl = REDIS_PROTOCOLS.some((allowed) => allowed === protocol)

  if (!url || !isRedisUrl) {
    throw new Error(
      'Set REDIS_URL (or KV_URL, or DRAW_PIXEL_REDIS_URL) to a redis:// or rediss:// URL.',
    )
  }

  return url
}

// One connection per call: BLPOP blocks its whole connection, so waiting calls cannot share one.
export const openRedis = (): Redis => {
  const redis = new Redis(readRedisUrl(process.env), {
    // Upstash bills every command: skip the INFO ready check and CLIENT SETINFO on connect.
    enableReadyCheck: false,
    disableClientInfo: true,
    connectTimeout: CONNECT_TIMEOUT_MS,
    maxRetriesPerRequest: 0,
    retryStrategy: () => null,
  })
  redis.on('error', (error: Error) => console.error(`[relay] redis: ${error.message}`))

  return redis
}
