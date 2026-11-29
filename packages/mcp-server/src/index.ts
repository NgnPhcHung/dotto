import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { createBridge, log } from './bridge.ts'
import { parseEnv } from './env.ts'
import { createMcpServer } from './tools.ts'

// stdout carries the MCP protocol, so every log line goes to stderr.
const exitWithError = (message: string): never => {
  log(message)
  process.exit(1)
}

const env = parseEnv(process.env)
const config = env.ok ? env.value : exitWithError(env.message)
const bridge = await createBridge(config).catch((error: unknown) =>
  exitWithError(`Could not listen on 127.0.0.1:${config.port}: ${String(error)}`),
)
const server = createMcpServer(bridge)

let isShuttingDown = false

const shutdown = async (): Promise<void> => {
  if (isShuttingDown) return
  isShuttingDown = true
  await Promise.allSettled([bridge.close(), server.close()])
  process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
process.stdin.on('close', shutdown)

await server.connect(new StdioServerTransport())
log(`Waiting for the editor tab on ws://127.0.0.1:${bridge.port}`)
