const DEFAULT_MCP_URL = 'ws://127.0.0.1:7357'
// The companion binds 127.0.0.1 only; any other host would let a page talk to a remote server.
const MCP_URL_PATTERN = /^ws:\/\/(127\.0\.0\.1|localhost):(\d{1,5})$/
const MIN_PORT = 1024
const MAX_PORT = 65_535

export type Env = { mcpUrl: string }

const isValidMcpUrl = (value: string): boolean => {
  const port = Number(MCP_URL_PATTERN.exec(value)?.[2])

  return Number.isInteger(port) && port >= MIN_PORT && port <= MAX_PORT
}

const parseMcpUrl = (value: unknown): string => {
  if (value === undefined) return DEFAULT_MCP_URL

  if (typeof value !== 'string' || !isValidMcpUrl(value)) {
    throw new Error(
      `Invalid VITE_MCP_URL: expected ws://127.0.0.1:<port> or ws://localhost:<port> with a port from ${MIN_PORT} to ${MAX_PORT}, got ${String(value)}`,
    )
  }

  return value
}

/** Reads the app config once at startup; an invalid value throws so the app fails loudly. */
export const parseEnv = (raw: { VITE_MCP_URL?: unknown }): Env => ({
  mcpUrl: parseMcpUrl(raw.VITE_MCP_URL),
})

export const env = parseEnv({ VITE_MCP_URL: import.meta.env.VITE_MCP_URL })
