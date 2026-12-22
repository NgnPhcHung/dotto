// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { installFlushOnHide } from './flush-on-hide.ts'

afterEach(() => {
  vi.restoreAllMocks()
})

it('flushes the save when the tab is hidden and on pagehide, not when it is shown', () => {
  const saver = { flushSave: vi.fn() }
  const cleanup = installFlushOnHide(saver)
  const visibility = vi.spyOn(document, 'visibilityState', 'get')

  visibility.mockReturnValue('visible')
  document.dispatchEvent(new Event('visibilitychange'))
  expect(saver.flushSave).not.toHaveBeenCalled()

  visibility.mockReturnValue('hidden')
  document.dispatchEvent(new Event('visibilitychange'))
  window.dispatchEvent(new Event('pagehide'))
  expect(saver.flushSave).toHaveBeenCalledTimes(2)

  cleanup()
  window.dispatchEvent(new Event('pagehide'))
  expect(saver.flushSave).toHaveBeenCalledTimes(2)
})
