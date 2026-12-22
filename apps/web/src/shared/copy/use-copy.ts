import { useEffect, useRef, useState } from 'react'

export type CopyState = 'idle' | 'copied' | 'failed'

/** How long a result stays before the state goes back to `idle`. */
export const COPY_RESET_MS = 2000

export type UseCopyOptions = {
  /** When true a failed result also resets after `COPY_RESET_MS`; otherwise it stays until the next click. */
  resetFailed?: boolean
  /** Called when the clipboard write fails, for example to select the text for a hand copy. */
  onFail?: () => void
}

export type UseCopyResult = {
  state: CopyState
  /**
   * The result to put in a live region. It is `idle` first and takes the result on the next
   * frame, so a repeated result is announced again.
   */
  announced: CopyState
  copy: () => Promise<void>
}

/**
 * Copies `text` to the clipboard and tracks the result. A new click restarts the timer and the
 * announcement; unmounting clears both.
 */
export function useCopy(text: string, options: UseCopyOptions = {}): UseCopyResult {
  const { resetFailed = false, onFail } = options
  const [state, setState] = useState<CopyState>('idle')
  const [announced, setAnnounced] = useState<CopyState>('idle')
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const frame = useRef<number | undefined>(undefined)
  const unmounted = useRef(false)

  useEffect(() => {
    unmounted.current = false
    return () => {
      unmounted.current = true
      clearTimeout(timer.current)
      if (frame.current !== undefined) cancelAnimationFrame(frame.current)
    }
  }, [])

  const clearPending = (): void => {
    clearTimeout(timer.current)
    if (frame.current !== undefined) cancelAnimationFrame(frame.current)
  }

  const copy = async (): Promise<void> => {
    clearPending()
    let next: CopyState = 'copied'
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      next = 'failed'
      onFail?.()
    }
    if (unmounted.current) return
    clearPending()
    setState(next)
    setAnnounced('idle')
    frame.current = requestAnimationFrame(() => setAnnounced(next))
    if (next === 'copied' || resetFailed) {
      timer.current = setTimeout(() => {
        setState('idle')
        setAnnounced('idle')
      }, COPY_RESET_MS)
    }
  }

  return { state, announced, copy }
}
