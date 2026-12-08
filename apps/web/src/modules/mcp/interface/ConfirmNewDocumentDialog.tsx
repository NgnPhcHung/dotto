import type { NewDocumentArgs } from '@pixel-drawer/contract'
import { type JSX, type KeyboardEvent, type MouseEvent, useEffect, useId, useRef } from 'react'
import { createPortal } from 'react-dom'
import { focusOrMenuButton } from '../../../shared/app-menu.ts'
import { CONFIRM_TIMEOUT_MS } from './use-new-document-confirm.ts'
import './confirm-new-document-dialog.css'

type Props = {
  size: NewDocumentArgs
  onReplace: () => void
  onCancel: () => void
}

/** Asks the user before an AI new_document call replaces the drawing. Cancel is the default. */
export function ConfirmNewDocumentDialog({ size, onReplace, onCancel }: Props): JSX.Element {
  const titleId = useId()
  const sizeId = useId()
  const noteId = useId()
  const cancelButton = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const previous = document.activeElement
    cancelButton.current?.focus()
    return () => {
      if (previous instanceof HTMLElement) focusOrMenuButton(previous)
    }
  }, [])

  // Stops the keys here: the editor shortcuts and an open help dialog must not react under it.
  const onKeyDown = (e: KeyboardEvent): void => {
    e.stopPropagation()
    if (e.key === 'Escape') onCancel()
    if (e.key !== 'Tab') return
    const items = e.currentTarget.querySelectorAll<HTMLElement>('button')
    const edge = e.shiftKey ? items[0] : items[items.length - 1]
    if (e.target === edge || e.target === e.currentTarget) {
      e.preventDefault()
      items[e.shiftKey ? items.length - 1 : 0]?.focus()
    }
  }

  // A click on the backdrop must not move focus to body: the key trap would stop. Padding clicks focus the dialog (tabIndex -1).
  const keepFocus = (e: MouseEvent): void => {
    if (e.target === e.currentTarget) e.preventDefault()
  }

  return createPortal(
    // biome-ignore lint/a11y/noStaticElementInteractions: only stops focus loss, not an action
    <div role="presentation" className="confirm-new__backdrop" onMouseDown={keepFocus}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={`${sizeId} ${noteId}`}
        tabIndex={-1}
        className="confirm-new"
        onKeyDown={onKeyDown}
      >
        <h2 id={titleId} className="confirm-new__title">
          New drawing from AI
        </h2>
        <p id={sizeId}>
          The AI wants to start a new drawing of {size.width} × {size.height} pixels.
        </p>
        <p id={noteId} className="confirm-new__note">
          The current drawing will be replaced. Autosave keeps only one drawing.
        </p>
        <p className="confirm-new__hint">
          This closes by itself after {CONFIRM_TIMEOUT_MS / 1000} seconds.
        </p>
        <div className="confirm-new__actions">
          <button ref={cancelButton} type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="btn btn--primary" onClick={onReplace}>
            Replace
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
