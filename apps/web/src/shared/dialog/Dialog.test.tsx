// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createRef, type RefObject, StrictMode, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { APP_MENU_BUTTON_ID } from '../app-menu.ts'
import { Dialog } from './Dialog.tsx'
import { stubDialog } from './test-dialog.ts'

let restoreDialog: () => void

beforeEach(() => {
  restoreDialog = stubDialog()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  restoreDialog()
  document.body.style.overflow = ''
})

const getDialog = (): HTMLDialogElement => screen.getByRole('dialog') as HTMLDialogElement

const pressAndRelease = (down: Element, up: Element, button = 0): void => {
  fireEvent.pointerDown(down, { button, isPrimary: true })
  fireEvent.pointerUp(up, { button, isPrimary: true })
}

/** The browser fires a cancelable `cancel` event on the open modal dialog when Escape is pressed. */
const pressEscape = (dialog: HTMLElement): Event => {
  const cancel = new Event('cancel', { cancelable: true })
  fireEvent(dialog, cancel)
  return cancel
}

const Harness = ({ open }: { open: boolean }) => (
  <>
    <button type="button">Opener</button>
    {open && (
      <Dialog title="Settings" onClose={() => {}}>
        <p>Body</p>
      </Dialog>
    )}
  </>
)

const TriggerPage = ({
  open,
  trigger,
}: {
  open: boolean
  trigger: RefObject<HTMLButtonElement | null>
}) => (
  <>
    <button ref={trigger} type="button">
      Trigger
    </button>
    {open && (
      <Dialog title="Settings" onClose={() => {}} returnFocus={trigger}>
        <p>Body</p>
      </Dialog>
    )}
  </>
)

const Nested = () => {
  const [inner, setInner] = useState(false)
  return (
    <Dialog title="Outer" onClose={() => {}}>
      <button type="button" onClick={() => setInner((v) => !v)}>
        Toggle inner
      </button>
      {inner && (
        <Dialog title="Inner" onClose={() => {}}>
          <p>Inner body</p>
        </Dialog>
      )}
    </Dialog>
  )
}

describe('Dialog', () => {
  it('opens a labelled modal <dialog> on document.body on mount and focuses Close', () => {
    const showModal = vi.spyOn(HTMLDialogElement.prototype, 'showModal')
    const { container } = render(
      <Dialog title="Settings" onClose={() => {}}>
        <p>Body</p>
      </Dialog>,
    )

    const dialog = screen.getByRole('dialog', { name: 'Settings' })
    expect(dialog.tagName).toBe('DIALOG')
    expect(dialog).toHaveProperty('open', true)
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(showModal).toHaveBeenCalledTimes(1)
    expect(container.contains(dialog)).toBe(false)
    expect(dialog.parentElement).toBe(document.body)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }))
  })

  it('uses the size class and renders the footer', () => {
    render(
      <Dialog title="New" size="sm" onClose={() => {}} footer={<button type="button">Ok</button>}>
        <p>Body</p>
      </Dialog>,
    )

    expect(getDialog().classList.contains('dialog--sm')).toBe(true)
    expect(screen.getByRole('button', { name: 'Ok' }).closest('.dialog__footer')).not.toBeNull()
  })

  it('calls onClose on the Close button', () => {
    const onClose = vi.fn()
    render(
      <Dialog title="Settings" onClose={onClose}>
        <p>Body</p>
      </Dialog>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('calls onClose on Escape and stops the browser from closing it', () => {
    const onClose = vi.fn()
    render(
      <Dialog title="Settings" onClose={onClose}>
        <p>Body</p>
      </Dialog>,
    )

    const dialog = getDialog()
    const cancel = pressEscape(dialog)

    expect(onClose).toHaveBeenCalledTimes(1)
    expect(cancel.defaultPrevented).toBe(true)
    expect(dialog.open).toBe(true)
  })

  it('calls onClose when the browser closes the dialog by itself', () => {
    const onClose = vi.fn()
    render(
      <Dialog title="Settings" onClose={onClose}>
        <p>Body</p>
      </Dialog>,
    )

    const dialog = getDialog()
    dialog.close()
    fireEvent(dialog, new Event('close'))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('closes on a full press and release on the backdrop', () => {
    const onClose = vi.fn()
    render(
      <Dialog title="Settings" onClose={onClose}>
        <p>Body</p>
      </Dialog>,
    )

    const dialog = getDialog()
    pressAndRelease(dialog, dialog)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('does not close on a right or middle click on the backdrop', () => {
    const onClose = vi.fn()
    render(
      <Dialog title="Settings" onClose={onClose}>
        <p>Body</p>
      </Dialog>,
    )

    const dialog = getDialog()
    pressAndRelease(dialog, dialog, 2)
    pressAndRelease(dialog, dialog, 1)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('does not close on a drag between the content and the backdrop', () => {
    const onClose = vi.fn()
    render(
      <Dialog title="Settings" onClose={onClose}>
        <p>Body text</p>
      </Dialog>,
    )

    const dialog = getDialog()
    const text = screen.getByText('Body text')
    pressAndRelease(text, dialog)
    pressAndRelease(dialog, text)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('does not close on a press on the content', () => {
    const onClose = vi.fn()
    render(
      <Dialog title="Settings" onClose={onClose}>
        <p>Body text</p>
      </Dialog>,
    )

    const text = screen.getByText('Body text')
    pressAndRelease(text, text)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('prevents the default of a mousedown on the backdrop but not on a control', () => {
    render(
      <Dialog title="Settings" onClose={() => {}}>
        <input aria-label="Width" />
      </Dialog>,
    )

    expect(fireEvent.mouseDown(getDialog())).toBe(false)
    expect(fireEvent.mouseDown(screen.getByRole('textbox', { name: 'Width' }))).toBe(true)
  })

  it('focuses initialFocus instead of Close', () => {
    const field = createRef<HTMLInputElement>()
    render(
      <Dialog title="New" onClose={() => {}} initialFocus={field}>
        <input ref={field} aria-label="Width" />
      </Dialog>,
    )

    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Width' }))
  })

  describe('alert mode', () => {
    const renderAlert = (onClose = vi.fn()) => {
      const cancel = createRef<HTMLButtonElement>()
      render(
        <Dialog
          title="Replace drawing?"
          alert
          initialFocus={cancel}
          describedBy="alert-text"
          onClose={onClose}
          footer={
            <>
              <button ref={cancel} type="button">
                Cancel
              </button>
              <button type="button">Replace</button>
            </>
          }
        >
          <p id="alert-text">The current drawing will be replaced.</p>
        </Dialog>,
      )
      return onClose
    }

    it('is an alertdialog with a description and no Close button', () => {
      renderAlert()

      const dialog = screen.getByRole('alertdialog', { name: 'Replace drawing?' })
      expect(dialog.tagName).toBe('DIALOG')
      expect(dialog.getAttribute('aria-modal')).toBe('true')
      expect(dialog.getAttribute('aria-describedby')).toBe('alert-text')
      expect(screen.queryByRole('button', { name: 'Close' })).toBeNull()
    })

    it('focuses initialFocus', () => {
      renderAlert()
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }))
    })

    it('does not close on the backdrop but closes on Escape', () => {
      const onClose = renderAlert()
      const dialog = screen.getByRole('alertdialog')

      pressAndRelease(dialog, dialog)
      expect(onClose).not.toHaveBeenCalled()

      pressEscape(dialog)
      expect(onClose).toHaveBeenCalledTimes(1)
    })
  })

  describe('on unmount', () => {
    it('closes the dialog and gives focus back to the opener', () => {
      const close = vi.spyOn(HTMLDialogElement.prototype, 'close')
      const { rerender } = render(<Harness open={false} />)
      const opener = screen.getByRole('button', { name: 'Opener' })
      opener.focus()

      rerender(<Harness open />)
      const dialog = getDialog()
      expect(document.activeElement).not.toBe(opener)

      rerender(<Harness open={false} />)
      expect(close).toHaveBeenCalledTimes(1)
      expect(dialog.open).toBe(false)
      expect(document.activeElement).toBe(opener)
    })

    it('gives focus back to returnFocus when body was active at open', () => {
      const trigger = createRef<HTMLButtonElement>()
      const { rerender } = render(
        <StrictMode>
          <TriggerPage open={false} trigger={trigger} />
        </StrictMode>,
      )
      ;(document.activeElement as HTMLElement | null)?.blur()
      expect(document.activeElement).toBe(document.body)

      rerender(
        <StrictMode>
          <TriggerPage open trigger={trigger} />
        </StrictMode>,
      )
      expect(document.activeElement).not.toBe(trigger.current)

      rerender(
        <StrictMode>
          <TriggerPage open={false} trigger={trigger} />
        </StrictMode>,
      )
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Trigger' }))
    })

    it('does not call onClose when it closes the dialog itself', () => {
      const onClose = vi.fn()
      const { unmount } = render(
        <Dialog title="Settings" onClose={onClose}>
          <p>Body</p>
        </Dialog>,
      )
      const dialog = getDialog()

      unmount()
      fireEvent(dialog, new Event('close'))
      expect(onClose).not.toHaveBeenCalled()
    })

    it('focuses the menu button when the opener is gone', () => {
      const menuButton = document.createElement('button')
      menuButton.id = APP_MENU_BUTTON_ID
      document.body.append(menuButton)
      const opener = document.createElement('button')
      document.body.append(opener)
      opener.focus()

      try {
        const { unmount } = render(
          <Dialog title="Settings" onClose={() => {}}>
            <p>Body</p>
          </Dialog>,
        )
        opener.remove()
        unmount()

        expect(document.activeElement).toBe(menuButton)
      } finally {
        opener.remove()
        menuButton.remove()
      }
    })

    it('focuses the menu button when body was active at open and there is no returnFocus', () => {
      const menuButton = document.createElement('button')
      menuButton.id = APP_MENU_BUTTON_ID
      document.body.append(menuButton)
      ;(document.activeElement as HTMLElement | null)?.blur()
      expect(document.activeElement).toBe(document.body)

      try {
        const { unmount } = render(
          <Dialog title="Settings" onClose={() => {}}>
            <p>Body</p>
          </Dialog>,
        )
        unmount()

        expect(document.activeElement).toBe(menuButton)
      } finally {
        menuButton.remove()
      }
    })

    it('focuses the menu button when returnFocus is empty and body was active at open', () => {
      const menuButton = document.createElement('button')
      menuButton.id = APP_MENU_BUTTON_ID
      document.body.append(menuButton)
      ;(document.activeElement as HTMLElement | null)?.blur()

      try {
        const { unmount } = render(
          <Dialog title="Settings" onClose={() => {}} returnFocus={createRef<HTMLElement>()}>
            <p>Body</p>
          </Dialog>,
        )
        unmount()

        expect(document.activeElement).toBe(menuButton)
      } finally {
        menuButton.remove()
      }
    })

    it('restores focus, scroll and onClose state under StrictMode', () => {
      const showModal = vi.spyOn(HTMLDialogElement.prototype, 'showModal')
      const onClose = vi.fn()
      document.body.style.overflow = 'scroll'
      const opener = document.createElement('button')
      document.body.append(opener)
      opener.focus()

      try {
        const { unmount } = render(
          <StrictMode>
            <Dialog title="Settings" onClose={onClose}>
              <p>Body</p>
            </Dialog>
          </StrictMode>,
        )
        const dialog = getDialog()
        expect(showModal).toHaveBeenCalled()
        expect(dialog.open).toBe(true)
        expect(document.body.style.overflow).toBe('hidden')

        fireEvent(dialog, new Event('close'))
        expect(onClose).not.toHaveBeenCalled()

        unmount()
        expect(dialog.open).toBe(false)
        expect(document.activeElement).toBe(opener)
        expect(document.body.style.overflow).toBe('scroll')
        expect(onClose).not.toHaveBeenCalled()
      } finally {
        opener.remove()
      }
    })

    it('keeps the outer dialog open and locked when only the inner one unmounts', () => {
      render(<Nested />)
      const toggle = screen.getByRole('button', { name: 'Toggle inner' })
      act(() => toggle.focus())
      fireEvent.click(toggle)
      expect(screen.getAllByRole('dialog')).toHaveLength(2)

      fireEvent.click(toggle)
      const dialogs = screen.getAllByRole('dialog')
      expect(dialogs).toHaveLength(1)
      expect(dialogs[0]).toHaveProperty('open', true)
      expect(dialogs[0]?.getAttribute('aria-labelledby')).toBe(
        screen.getByRole('heading', { name: 'Outer' }).id,
      )
      expect(document.body.style.overflow).toBe('hidden')
      expect(document.activeElement).toBe(toggle)
    })

    it('locks the page scroll while open and restores it after', () => {
      document.body.style.overflow = 'scroll'
      const { rerender } = render(<Harness open />)
      expect(document.body.style.overflow).toBe('hidden')

      rerender(<Harness open={false} />)
      expect(document.body.style.overflow).toBe('scroll')
    })
  })
})
