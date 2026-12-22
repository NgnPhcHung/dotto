import type { NewDocumentArgs } from '@dotto/contract'
import { type JSX, useId, useRef } from 'react'
import { Dialog } from '../../../shared/dialog/Dialog.tsx'
import { CONFIRM_TIMEOUT_MS } from './use-new-document-confirm.ts'
import './confirm-new-document-dialog.css'

type Props = {
  size: NewDocumentArgs
  onReplace: () => void
  onCancel: () => void
}

/** Asks the user before an AI new_document call replaces the drawing. Cancel is the default. */
export function ConfirmNewDocumentDialog({ size, onReplace, onCancel }: Props): JSX.Element {
  const sizeId = useId()
  const noteId = useId()
  const cancelButton = useRef<HTMLButtonElement>(null)

  return (
    <Dialog
      alert
      size="sm"
      title="New drawing from AI"
      onClose={onCancel}
      initialFocus={cancelButton}
      describedBy={`${sizeId} ${noteId}`}
      footer={
        <>
          <button ref={cancelButton} type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="btn btn--danger" onClick={onReplace}>
            Replace
          </button>
        </>
      }
    >
      <div className="confirm-new">
        <p id={sizeId}>
          The AI wants to start a new drawing of {size.width} × {size.height} pixels.
        </p>
        <p id={noteId} className="confirm-new__note">
          The current drawing will be replaced. Autosave keeps only one drawing.
        </p>
        <p className="confirm-new__hint">
          This closes by itself after {CONFIRM_TIMEOUT_MS / 1000} seconds.
        </p>
      </div>
    </Dialog>
  )
}
