import { describe, expect, it } from 'vitest'
import { parseEnv } from './env.ts'

describe('parseEnv', () => {
  it('given no variables, returns the default port and dev origins', () => {
    const result = parseEnv({})

    expect(result).toEqual({
      ok: true,
      value: {
        port: 7357,
        allowedOrigins: ['http://localhost:5173', 'http://localhost:4173'],
      },
    })
  })

  it('given a valid port and an origin list, returns them trimmed', () => {
    const result = parseEnv({
      PIXEL_DRAWER_PORT: '8080',
      PIXEL_DRAWER_ORIGINS: 'https://pixel-drawer.vercel.app, http://localhost:5173',
    })

    expect(result).toEqual({
      ok: true,
      value: {
        port: 8080,
        allowedOrigins: ['https://pixel-drawer.vercel.app', 'http://localhost:5173'],
      },
    })
  })

  it.each(['80', '70000', 'abc', '7357.5'])('given the port %s, returns an error', (port) => {
    const result = parseEnv({ PIXEL_DRAWER_PORT: port })

    expect(result).toMatchObject({
      ok: false,
      message: expect.stringContaining('PIXEL_DRAWER_PORT'),
    })
  })

  it.each(['', 'not a url', 'http://localhost:5173/'])(
    'given the origins "%s", returns an error',
    (origins) => {
      const result = parseEnv({ PIXEL_DRAWER_ORIGINS: origins })

      expect(result).toMatchObject({
        ok: false,
        message: expect.stringContaining('PIXEL_DRAWER_ORIGINS'),
      })
    },
  )
})
