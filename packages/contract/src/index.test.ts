import { expect, it } from 'vitest'
import { VERSION } from './index.ts'

it('has version 1', () => {
  expect(VERSION).toBe(1)
})
