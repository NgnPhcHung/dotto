import type { NewDocumentArgs } from '@pixel-drawer/contract'
import { useCallback, useRef, useState } from 'react'
import type { ConfirmNewDocument, NewDocumentAnswer } from '../mcp.public.ts'

export type PendingNewDocument = {
  readonly size: NewDocumentArgs
  answer(answer: NewDocumentAnswer): void
}

export type NewDocumentConfirm = {
  readonly pending: PendingNewDocument | null
  readonly confirm: ConfirmNewDocument
  /** Closes an open confirm as cancelled, for example when the bridge goes down. */
  readonly dismiss: () => void
}

// The servers give up 20 s after they send the call; closing earlier leaves time for the reply.
export const CONFIRM_TIMEOUT_MS = 15_000

/** One new_document confirm at a time; each one is answered exactly once. */
export function useNewDocumentConfirm(): NewDocumentConfirm {
  const [pending, setPending] = useState<PendingNewDocument | null>(null)
  const openRef = useRef<PendingNewDocument | null>(null)

  const confirm = useCallback<ConfirmNewDocument>((size) => {
    if (openRef.current) return Promise.resolve('busy')

    return new Promise((resolve) => {
      const request: PendingNewDocument = {
        size,
        answer(answer) {
          // A late click after the timeout must not replace the drawing the AI was told is kept.
          if (openRef.current !== request) return
          clearTimeout(timer)
          openRef.current = null
          setPending(null)
          resolve(answer)
        },
      }
      const timer = setTimeout(() => request.answer('timeout'), CONFIRM_TIMEOUT_MS)
      openRef.current = request
      setPending(request)
    })
  }, [])

  const dismiss = useCallback((): void => openRef.current?.answer('cancel'), [])

  return { pending, confirm, dismiss }
}
