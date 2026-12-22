// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { createElement, type ReactNode, StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { COPY_RESET_MS, useCopy } from './use-copy.ts'

const stubClipboard = (writeText: () => Promise<void>): void => {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
}

const ok = (): Promise<void> => Promise.resolve()
const fail = (): Promise<void> => Promise.reject(new Error('denied'))

describe('useCopy', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows copied, then goes back to idle after 2 seconds', async () => {
    stubClipboard(ok)
    const { result } = renderHook(() => useCopy('x'))

    await act(async () => result.current.copy())
    expect(result.current.state).toBe('copied')
    act(() => vi.advanceTimersByTime(COPY_RESET_MS - 1))
    expect(result.current.state).toBe('copied')
    act(() => vi.advanceTimersByTime(1))
    expect(result.current.state).toBe('idle')
    expect(result.current.announced).toBe('idle')
  })

  it('a failed result stays until the next click by default', async () => {
    stubClipboard(fail)
    const onFail = vi.fn()
    const { result } = renderHook(() => useCopy('x', { onFail }))

    await act(async () => result.current.copy())
    act(() => vi.advanceTimersByTime(COPY_RESET_MS * 5))

    expect(result.current.state).toBe('failed')
    expect(onFail).toHaveBeenCalledTimes(1)
  })

  it('a failed result resets after 2 seconds with resetFailed', async () => {
    stubClipboard(fail)
    const { result } = renderHook(() => useCopy('x', { resetFailed: true }))

    await act(async () => result.current.copy())
    expect(result.current.state).toBe('failed')
    act(() => vi.advanceTimersByTime(COPY_RESET_MS))

    expect(result.current.state).toBe('idle')
  })

  it('announces a repeated result again and restarts the timer', async () => {
    stubClipboard(ok)
    const { result } = renderHook(() => useCopy('x'))

    await act(async () => result.current.copy())
    act(() => vi.advanceTimersByTime(50))
    expect(result.current.announced).toBe('copied')
    act(() => vi.advanceTimersByTime(1500))

    await act(async () => result.current.copy())
    expect(result.current.announced).toBe('idle')
    act(() => vi.advanceTimersByTime(50))
    expect(result.current.announced).toBe('copied')
    act(() => vi.advanceTimersByTime(1500))
    expect(result.current.state).toBe('copied')
    act(() => vi.advanceTimersByTime(500))
    expect(result.current.state).toBe('idle')
  })

  it('clears the timer and the frame on unmount', async () => {
    stubClipboard(ok)
    const { result, unmount } = renderHook(() => useCopy('x'))
    const before = vi.getTimerCount()

    await act(async () => result.current.copy())
    expect(vi.getTimerCount()).toBeGreaterThan(before)
    unmount()

    expect(vi.getTimerCount()).toBe(before)
  })

  it('does not set state when it unmounts while the write is pending', async () => {
    let finish: () => void = () => {}
    stubClipboard(() => new Promise<void>((resolve) => (finish = resolve)))
    const { result, unmount } = renderHook(() => useCopy('x'))
    const before = vi.getTimerCount()

    const pending = result.current.copy()
    unmount()
    finish()
    await pending

    expect(vi.getTimerCount()).toBe(before)
  })

  it('works under StrictMode', async () => {
    stubClipboard(ok)
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(StrictMode, null, children)
    const { result } = renderHook(() => useCopy('x'), { wrapper })

    await act(async () => result.current.copy())
    expect(result.current.state).toBe('copied')
    act(() => vi.advanceTimersByTime(50))
    expect(result.current.announced).toBe('copied')
    act(() => vi.advanceTimersByTime(COPY_RESET_MS))
    expect(result.current.state).toBe('idle')
  })
})
