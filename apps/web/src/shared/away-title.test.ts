// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AWAY_DELAY_MS, AWAY_LINES, installAwayTitle } from './away-title.ts'

const setVisibility = (state: DocumentVisibilityState): void => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
  document.dispatchEvent(new Event('visibilitychange'))
}

let cleanup: () => void

beforeEach(() => {
  vi.useFakeTimers()
  document.title = 'Dotto'
  // 0.3 of five lines is the second one.
  vi.spyOn(Math, 'random').mockReturnValue(0.3)
  cleanup = installAwayTitle()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('sets a line from the list 10 seconds after the tab is hidden', () => {
  setVisibility('hidden')
  vi.advanceTimersByTime(9_999)
  expect(document.title).toBe('Dotto')
  vi.advanceTimersByTime(1)
  expect(document.title).toBe(AWAY_LINES[1])
})

it('keeps the title when the user returns before the delay ends', () => {
  setVisibility('hidden')
  vi.advanceTimersByTime(9_999)
  setVisibility('visible')
  vi.advanceTimersByTime(AWAY_DELAY_MS)
  expect(document.title).toBe('Dotto')
})

it('restores the title as it was when the tab was hidden', () => {
  document.title = 'Updates · Dotto'
  setVisibility('hidden')
  vi.advanceTimersByTime(AWAY_DELAY_MS)
  setVisibility('hidden')
  vi.advanceTimersByTime(AWAY_DELAY_MS)
  setVisibility('visible')
  expect(document.title).toBe('Updates · Dotto')
})

it('works over two hide and show cycles', () => {
  for (const title of ['Dotto', 'Updates · Dotto']) {
    document.title = title
    setVisibility('hidden')
    vi.advanceTimersByTime(AWAY_DELAY_MS)
    expect(document.title).toBe(AWAY_LINES[1])
    setVisibility('visible')
    expect(document.title).toBe(title)
  }
})

it('stops listening and drops a waiting change after cleanup', () => {
  setVisibility('hidden')
  cleanup()
  setVisibility('hidden')
  vi.advanceTimersByTime(AWAY_DELAY_MS)
  expect(document.title).toBe('Dotto')
})
