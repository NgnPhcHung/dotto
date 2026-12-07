import { describe, expect, it } from 'vitest'
import { MAX_RECENT_COLORS, pushRecentColor } from './recent-colors.ts'

describe('pushRecentColor', () => {
  it('puts a new color first', () => {
    expect(pushRecentColor(['#000000ff'], '#ff0000ff')).toEqual(['#ff0000ff', '#000000ff'])
  })

  it('moves an older copy to the front', () => {
    const list = ['#000000ff', '#ff0000ff', '#00ff00ff']
    expect(pushRecentColor(list, '#00ff00ff')).toEqual(['#00ff00ff', '#000000ff', '#ff0000ff'])
  })

  it('returns the same array when the color is already first', () => {
    const list = ['#ff0000ff', '#000000ff']
    expect(pushRecentColor(list, '#ff0000ff')).toBe(list)
  })

  it('keeps at most max colors, dropping the oldest', () => {
    expect(pushRecentColor(['#000000ff', '#111111ff'], '#222222ff', 2)).toEqual([
      '#222222ff',
      '#000000ff',
    ])
  })

  it('defaults to MAX_RECENT_COLORS', () => {
    const full = Array.from({ length: MAX_RECENT_COLORS }, (_, i) => `#0000${i}0ff`)
    const next = pushRecentColor(full, '#ffffffff')
    expect(MAX_RECENT_COLORS).toBe(10)
    expect(next).toHaveLength(MAX_RECENT_COLORS)
    expect(next[0]).toBe('#ffffffff')
    expect(next).not.toContain(full.at(-1))
  })

  it('does not change the input list', () => {
    const list = ['#000000ff']
    pushRecentColor(list, '#ff0000ff')
    expect(list).toEqual(['#000000ff'])
  })
})
