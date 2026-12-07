import { describe, expect, it } from 'vitest'
import pkg from '../../../package.json'
import { latestRelease } from './changelog.public.ts'

describe('changelog version sync', () => {
  it('CHANGELOG.md and apps/web/package.json name the same latest version', () => {
    expect(latestRelease?.version).toBe(pkg.version)
  })
})
