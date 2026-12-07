import { expect, it } from 'vitest'
import { VERSION } from './index.ts'

it('has version 2', () => {
  expect(VERSION).toBe(2)
})
