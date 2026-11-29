// 128-bit random token as 32 lowercase hex characters, made by the editor tab.
const RELAY_TOKEN_PATTERN = /^[0-9a-f]{32}$/

export const isRelayToken = (value: unknown): value is string =>
  typeof value === 'string' && RELAY_TOKEN_PATTERN.test(value)

export const notFound = (): Response => new Response('Not found', { status: 404 })
