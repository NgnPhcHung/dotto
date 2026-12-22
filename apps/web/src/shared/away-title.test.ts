// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AWAY_LINES, installAwayTitle } from './away-title.ts'

const setVisibility = (state: DocumentVisibilityState): void => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
  document.dispatchEvent(new Event('visibilitychange'))
}

let cleanup: () => void

beforeEach(() => {
  document.title = 'Dotto'
  // 0.3 of five lines is the second one.
  vi.spyOn(Math, 'random').mockReturnValue(0.3)
  cleanup = installAwayTitle()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('sets a line from the list when the tab is hidden', () => {
  setVisibility('hidden')
  expect(document.title).toBe(AWAY_LINES[1])
})

it('restores the title as it was when the tab was hidden', () => {
  document.title = 'Updates · Dotto'
  setVisibility('hidden')
  setVisibility('hidden')
  setVisibility('visible')
  expect(document.title).toBe('Updates · Dotto')
})

it('works over two hide and show cycles', () => {
  for (const title of ['Dotto', 'Updates · Dotto']) {
    document.title = title
    setVisibility('hidden')
    expect(document.title).toBe(AWAY_LINES[1])
    setVisibility('visible')
    expect(document.title).toBe(title)
  }
})

it('stops listening after cleanup', () => {
  cleanup()
  setVisibility('hidden')
  expect(document.title).toBe('Dotto')
})
