import { describe, expect, it } from 'vitest'
import { parseEnv } from './env.ts'

describe('parseEnv', () => {
  it('no VITE_MCP_URL: uses the IPv4 loopback default', () => {
    expect(parseEnv({})).toEqual({ mcpUrl: 'ws://127.0.0.1:7357' })
  })

  it('a localhost url with a port: is accepted as is', () => {
    expect(parseEnv({ VITE_MCP_URL: 'ws://localhost:7357' })).toEqual({
      mcpUrl: 'ws://localhost:7357',
    })
  })

  it.each([
    'http://x',
    'ws://evil.com:1',
    'ws://127.0.0.1:99999',
    'ws://127.0.0.1:0',
    'ws://127.0.0.1:80',
    'ws://127.0.0.1:7357/path',
  ])('a bad url %s: throws', (url) => {
    expect(() => parseEnv({ VITE_MCP_URL: url })).toThrow(/VITE_MCP_URL/)
  })

  it('the lowest allowed port: is accepted', () => {
    expect(parseEnv({ VITE_MCP_URL: 'ws://127.0.0.1:1024' }).mcpUrl).toBe('ws://127.0.0.1:1024')
  })

  it('a non-string value: throws', () => {
    expect(() => parseEnv({ VITE_MCP_URL: 7357 })).toThrow(/VITE_MCP_URL/)
  })
})
