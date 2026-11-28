import { expect, it } from 'vitest'
import { serverName } from './index.ts'

it('has the server name', () => {
  expect(serverName).toBe('pixel-drawer')
})
