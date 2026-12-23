// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installAwayTitle, NEEDS_OK_TITLE } from '../../../shared/away-title.ts'
import type { ConfirmAnswer, ConfirmRequest } from '../mcp.public.ts'
import { CONFIRM_TIMEOUT_MS, useAiConfirm } from './use-ai-confirm.ts'

const request: ConfirmRequest = { title: 't', message: 'm', note: 'n', action: 'a' }

const setVisibility = (state: DocumentVisibilityState): void => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
  document.dispatchEvent(new Event('visibilitychange'))
}

let cleanup: () => void

beforeEach(() => {
  vi.useFakeTimers()
  document.title = 'Dotto'
  setVisibility('visible')
  cleanup = installAwayTitle()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const open = () => {
  const hook = renderHook(() => useAiConfirm())
  let answer!: Promise<ConfirmAnswer>
  act(() => {
    answer = hook.result.current.confirm(request)
  })
  return { ...hook, answer }
}

describe('useAiConfirm while away', () => {
  it.each([
    ['visible', 'hidden', 'timeout-hidden'],
    ['hidden', 'visible', 'timeout'],
    ['hidden', 'hidden', 'timeout-hidden'],
    ['visible', 'visible', 'timeout'],
  ] as const)('starts %s, times out %s: %s', async (start, end, expected) => {
    setVisibility(start)
    const { answer } = open()
    expect(document.title).toBe(start === 'hidden' ? NEEDS_OK_TITLE : 'Dotto')
    setVisibility(end)
    act(() => {
      vi.advanceTimersByTime(CONFIRM_TIMEOUT_MS)
    })
    await expect(answer).resolves.toBe(expected)
    expect(document.title).toBe('Dotto')
  })

  it.each(['ok', 'cancel'] as const)('%s while hidden gives the title back', async (choice) => {
    const { result, answer } = open()
    setVisibility('hidden')
    expect(document.title).toBe(NEEDS_OK_TITLE)
    act(() => result.current.pending?.answer(choice))
    await expect(answer).resolves.toBe(choice)
    expect(document.title).toBe('Dotto')
  })

  it('a second confirm is busy and leaves the OK title of the first', async () => {
    const { result } = open()
    setVisibility('hidden')
    await expect(result.current.confirm(request)).resolves.toBe('busy')
    expect(document.title).toBe(NEEDS_OK_TITLE)
    act(() => result.current.dismiss())
    expect(document.title).toBe('Dotto')
  })

  it('a late click after the timeout does nothing', async () => {
    const { result, answer } = open()
    const late = result.current.pending
    act(() => {
      vi.advanceTimersByTime(CONFIRM_TIMEOUT_MS)
    })
    act(() => late?.answer('ok'))
    await expect(answer).resolves.toBe('timeout')
    act(() => {
      result.current.confirm(request)
    })
    setVisibility('hidden')
    expect(document.title).toBe(NEEDS_OK_TITLE)
  })

  it('unmount cancels the confirm and gives the title back', async () => {
    setVisibility('hidden')
    const { answer, unmount } = open()
    unmount()
    await expect(answer).resolves.toBe('cancel')
    expect(document.title).toBe('Dotto')
  })
})
