import {
  type JSX,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
} from 'react'
import { createPortal } from 'react-dom'
import { Tooltip } from '../../../shared/tooltip/Tooltip.tsx'

type Props = {
  title: string
  onClose: () => void
  children: ReactNode
}

/** What Tab reaches: it skips hidden content, tabIndex -1 items and unchecked radios. */
const FOCUSABLE = [
  'button:not(:disabled)',
  'input:not(:disabled):not([type="hidden"]):not([type="radio"])',
  'input[type="radio"]:checked:not(:disabled)',
  'select:not(:disabled)',
  'textarea:not(:disabled)',
  'a[href]',
  '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]',
]
  .map((selector) => `${selector}:not([tabindex="-1"])`)
  .join(', ')

const focusableIn = (root: HTMLElement): HTMLElement[] =>
  [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.closest('[hidden]') === null)

const CloseIcon = (): JSX.Element => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    aria-hidden="true"
  >
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
)

/** Modal on document.body: closes on Escape, the Close button or a full click on the backdrop. */
export function HelpDialog({ title, onClose, children }: Props): JSX.Element {
  const titleId = useId()
  const dialog = useRef<HTMLDivElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const pressedBackdrop = useRef(false)

  useEffect(() => {
    closeButton.current?.focus()
    const { overflow } = document.body.style
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = overflow
    }
  }, [])

  /**
   * Listens on `document`, not on the dialog: a click on dialog text moves focus to body, and
   * Escape and the Tab trap must still work from there.
   */
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      const root = dialog.current
      if (!root) return
      if (e.key === 'Escape') {
        onClose()
        return
      }
      if (e.key !== 'Tab') return
      const items = focusableIn(root)
      const first = items[0]
      const last = items.at(-1)
      const isInside = e.target instanceof Node && root.contains(e.target)
      if (isInside && e.target !== (e.shiftKey ? first : last)) return
      e.preventDefault()
      if (e.shiftKey) last?.focus()
      else first?.focus()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  /** A click on padding or backdrop keeps focus where it was, so Tab goes on from there. */
  const keepFocus = (e: MouseEvent): void => {
    if (e.target === e.currentTarget) e.preventDefault()
  }

  /** A text drag that starts in the dialog and ends on the backdrop must not close it. */
  const onBackdropPointerDown = (e: PointerEvent): void => {
    pressedBackdrop.current = e.target === e.currentTarget
  }

  const onBackdropPointerUp = (e: PointerEvent): void => {
    if (pressedBackdrop.current && e.target === e.currentTarget) onClose()
    pressedBackdrop.current = false
  }

  return createPortal(
    // biome-ignore lint/a11y/noStaticElementInteractions: a pointer-only close; Escape and the Close button cover the keyboard
    <div
      role="presentation"
      className="connect-ai-dialog__backdrop"
      onMouseDown={keepFocus}
      onPointerDown={onBackdropPointerDown}
      onPointerUp={onBackdropPointerUp}
    >
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="connect-ai-dialog"
        onMouseDown={keepFocus}
      >
        <header className="connect-ai-dialog__header">
          <h2 id={titleId} className="connect-ai-dialog__title">
            {title}
          </h2>
          <Tooltip content="Close" shortcut="Esc" placement="bottom-end">
            <button
              ref={closeButton}
              type="button"
              className="btn connect-ai-dialog__close"
              aria-label="Close"
              onClick={onClose}
            >
              <CloseIcon />
            </button>
          </Tooltip>
        </header>
        <div className="connect-ai-dialog__body">{children}</div>
      </div>
    </div>,
    document.body,
  )
}
