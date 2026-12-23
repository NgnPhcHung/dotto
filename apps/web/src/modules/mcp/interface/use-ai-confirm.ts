import { LIMITS } from '@dotto/contract'
import { useCallback, useEffect, useRef, useState } from 'react'
import { awaitOkTitle } from '../../../shared/away-title.ts'
import type { ConfirmAction, ConfirmAnswer, ConfirmRequest } from '../mcp.public.ts'

export type PendingConfirm = {
  readonly request: ConfirmRequest
  answer(answer: ConfirmAnswer): void
}

export type AiConfirm = {
  readonly pending: PendingConfirm | null
  readonly confirm: ConfirmAction
  /** Closes an open confirm as cancelled, for example when the bridge goes down. */
  readonly dismiss: () => void
}

// Shared with both servers, which wait a few seconds longer for the tab's answer.
export const CONFIRM_TIMEOUT_MS = LIMITS.confirmTimeoutMs

/** One AI confirm at a time; each one is answered exactly once. */
export function useAiConfirm(): AiConfirm {
  const [pending, setPending] = useState<PendingConfirm | null>(null)
  const openRef = useRef<PendingConfirm | null>(null)

  const confirm = useCallback<ConfirmAction>((request) => {
    if (openRef.current) return Promise.resolve('busy')

    return new Promise((resolve) => {
      const open: PendingConfirm = {
        request,
        answer(answer) {
          // A late click after the timeout must not run the change the AI was told did not happen.
          if (openRef.current !== open) return
          clearTimeout(timer)
          openRef.current = null
          releaseTitle()
          setPending(null)
          resolve(answer)
        },
      }
      const timer = setTimeout(
        () => open.answer(document.visibilityState === 'hidden' ? 'timeout-hidden' : 'timeout'),
        CONFIRM_TIMEOUT_MS,
      )
      const releaseTitle = awaitOkTitle()
      openRef.current = open
      setPending(open)
    })
  }, [])

  const dismiss = useCallback((): void => openRef.current?.answer('cancel'), [])

  useEffect(() => dismiss, [dismiss])

  return { pending, confirm, dismiss }
}
