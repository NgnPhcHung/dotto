import { describe, expect, it } from 'vitest'
import { nextTab } from './next-tab.ts'

describe('nextTab', () => {
  it('moves right and wraps to the first tab', () => {
    expect(nextTab(0, 3, 'ArrowRight')).toBe(1)
    expect(nextTab(2, 3, 'ArrowRight')).toBe(0)
  })

  it('moves left and wraps to the last tab', () => {
    expect(nextTab(1, 3, 'ArrowLeft')).toBe(0)
    expect(nextTab(0, 3, 'ArrowLeft')).toBe(2)
  })

  it('jumps to the first tab on Home and the last on End', () => {
    expect(nextTab(1, 3, 'Home')).toBe(0)
    expect(nextTab(1, 3, 'End')).toBe(2)
  })

  it('returns null for other keys', () => {
    expect(nextTab(1, 3, 'Enter')).toBeNull()
    expect(nextTab(1, 3, 'a')).toBeNull()
  })

  it('stays on the only tab when there is one', () => {
    expect(nextTab(0, 1, 'ArrowRight')).toBe(0)
    expect(nextTab(0, 1, 'ArrowLeft')).toBe(0)
    expect(nextTab(0, 1, 'Home')).toBe(0)
    expect(nextTab(0, 1, 'End')).toBe(0)
  })

  it('handles a current index below range', () => {
    expect(nextTab(-1, 3, 'ArrowRight')).toBe(0)
    expect(nextTab(-1, 3, 'ArrowLeft')).toBe(2)
  })

  it('handles a current index at or above count', () => {
    expect(nextTab(3, 3, 'ArrowRight')).toBe(0)
    expect(nextTab(3, 3, 'ArrowLeft')).toBe(2)
  })

  it('returns null when there are no tabs', () => {
    expect(nextTab(0, 0, 'ArrowRight')).toBeNull()
  })
})
