import {
  type JSX,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
  useId,
  useLayoutEffect,
  useRef,
} from 'react'
import { createPortal } from 'react-dom'
import { focusOrMenuButton } from '../app-menu.ts'
import { Tooltip } from '../tooltip/Tooltip.tsx'
import './dialog.css'

type FocusTarget = RefObject<HTMLElement | null>

type BaseProps = {
  /** Text of the heading; the dialog is labelled by it. */
  title: string
  /** Called on Escape, the Close button or a backdrop click. The caller unmounts the dialog. */
  onClose: () => void
  /** Content of the scrolling body. */
  children: ReactNode
  /** Width: `sm` is 360px, `md` is 480px. Both shrink to fit the screen. Default `md`. */
  size?: 'sm' | 'md'
  /** Actions row under the body (for example Cancel and Create). It does not scroll. */
  footer?: ReactNode
  /** Space-separated ids of the elements that describe the dialog (`aria-describedby`). */
  describedBy?: string
  /** Extra class on the `<dialog>` element. */
  className?: string
  /**
   * The trigger that opened the dialog. On close, focus goes back to it. Pass it when a click
   * may not focus the trigger (Safari and Firefox on macOS), because the element active at open
   * is then `body`. Default: the element that was active at open. A `body` opener counts as
   * none: focus then goes to the menu button fallback.
   */
  returnFocus?: FocusTarget
}

type ModalProps = BaseProps & {
  alert?: false
  /** Control focused on open. Default: the Close button. */
  initialFocus?: FocusTarget
}

type AlertProps = BaseProps & {
  /**
   * Makes it an `alertdialog`: no Close button and no backdrop close, so the user must pick an
   * action. Escape still calls `onClose`.
   */
  alert: true
  /** Control focused on open, usually the safe choice such as Cancel. Required: there is no Close button. */
  initialFocus: FocusTarget
}

export type DialogProps = ModalProps | AlertProps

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

/**
 * Modal on a native `<dialog>` opened with `showModal()`, portaled to `document.body`.
 *
 * The browser makes the page behind inert and keeps Tab inside. The dialog closes only by
 * unmounting: Escape, the Close button and a full press-and-release on the backdrop call
 * `onClose`, and React state stays the source of truth. On unmount, focus goes back to the
 * `returnFocus` or, without it, the element that had it on open, else to the phone menu button.
 */
export function Dialog({
  title,
  onClose,
  children,
  size = 'md',
  footer,
  describedBy,
  className,
  alert = false,
  initialFocus,
  returnFocus,
}: DialogProps): JSX.Element {
  const titleId = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const pressedBackdrop = useRef(false)
  const firstFocus = useRef(initialFocus)
  const trigger = useRef(returnFocus)

  /**
   * A browser may close the dialog by itself, for example on a second Escape without user
   * activation. Then the caller must still unmount it. On unmount the listener is already
   * removed, and after a StrictMode remount `el.open` is true again, so `onClose` is not called.
   */
  useLayoutEffect(() => {
    const el = dialog.current
    if (!el) return
    const onNativeClose = (): void => {
      if (!el.open) onClose()
    }
    el.addEventListener('close', onNativeClose)
    return () => el.removeEventListener('close', onNativeClose)
  }, [onClose])

  useLayoutEffect(() => {
    const el = dialog.current
    if (!el) return
    const active = document.activeElement
    const opener = active instanceof HTMLElement && active !== document.body ? active : null
    const { overflow } = document.body.style
    document.body.style.overflow = 'hidden'
    if (!el.open) el.showModal()
    ;(firstFocus.current?.current ?? closeButton.current)?.focus()
    return () => {
      el.close()
      document.body.style.overflow = overflow
      focusOrMenuButton(trigger.current?.current ?? opener)
    }
  }, [])

  const onCancel = (e: SyntheticEvent): void => {
    e.preventDefault()
    onClose()
  }

  /** A press on the backdrop keeps focus where it was, so Tab goes on from there. */
  const keepFocus = (e: MouseEvent): void => {
    if (e.target === e.currentTarget) e.preventDefault()
  }

  /**
   * The panel fills the whole `<dialog>` box, so only the backdrop targets the `<dialog>`
   * itself. A text drag that starts in the panel and ends on the backdrop does not close it.
   */
  const onPointerDown = (e: PointerEvent): void => {
    pressedBackdrop.current =
      !alert && e.button === 0 && e.isPrimary && e.target === e.currentTarget
  }

  const onPointerUp = (e: PointerEvent): void => {
    if (pressedBackdrop.current && e.target === e.currentTarget) onClose()
    pressedBackdrop.current = false
  }

  const onPointerCancel = (): void => {
    pressedBackdrop.current = false
  }

  return createPortal(
    <dialog
      ref={dialog}
      role={alert ? 'alertdialog' : undefined}
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={describedBy}
      className={['dialog', `dialog--${size}`, className].filter(Boolean).join(' ')}
      onCancel={onCancel}
      onMouseDown={keepFocus}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
    >
      <div className="dialog__panel">
        <header className="dialog__header">
          <h2 id={titleId} className="dialog__title">
            {title}
          </h2>
          {!alert && (
            <Tooltip content="Close" shortcut="Esc" placement="bottom-end">
              <button
                ref={closeButton}
                type="button"
                className="btn dialog__close"
                aria-label="Close"
                onClick={onClose}
              >
                <CloseIcon />
              </button>
            </Tooltip>
          )}
        </header>
        <div className="dialog__body">{children}</div>
        {footer !== undefined && <div className="dialog__footer">{footer}</div>}
      </div>
    </dialog>,
    document.body,
  )
}
