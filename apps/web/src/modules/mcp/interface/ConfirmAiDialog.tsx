import { type JSX, useId, useRef } from 'react'
import { Dialog } from '../../../shared/dialog/Dialog.tsx'
import type { ConfirmRequest } from '../mcp.public.ts'
import { CONFIRM_TIMEOUT_MS } from './use-ai-confirm.ts'
import './confirm-new-document-dialog.css'

type Props = {
  request: ConfirmRequest
  onConfirm: () => void
  onCancel: () => void
}

/** Asks the user before an AI tool call replaces or removes work. Cancel is the default. */
export function ConfirmAiDialog({ request, onConfirm, onCancel }: Props): JSX.Element {
  const messageId = useId()
  const noteId = useId()
  const cancelButton = useRef<HTMLButtonElement>(null)

  return (
    <Dialog
      alert
      size="sm"
      title={request.title}
      onClose={onCancel}
      initialFocus={cancelButton}
      describedBy={`${messageId} ${noteId}`}
      footer={
        <>
          <button ref={cancelButton} type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="btn btn--danger" onClick={onConfirm}>
            {request.action}
          </button>
        </>
      }
    >
      <div className="confirm-new">
        <p id={messageId}>{request.message}</p>
        <p id={noteId} className="confirm-new__note">
          {request.note}
        </p>
        <p className="confirm-new__hint">
          This closes by itself after {CONFIRM_TIMEOUT_MS / 1000} seconds.
        </p>
      </div>
    </Dialog>
  )
}
