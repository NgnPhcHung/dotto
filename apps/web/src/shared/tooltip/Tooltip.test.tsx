// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stubDialog } from '../dialog/test-dialog.ts'
import { Tooltip } from './Tooltip.tsx'

const rect = (top: number, left: number, width: number, height: number): DOMRect =>
  ({
    top,
    left,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  }) as DOMRect

const hover = (element: Element, pointerType = 'mouse') =>
  fireEvent.pointerEnter(element, { pointerType })

const queryTooltip = () => screen.queryByRole('tooltip')

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const DialogWithTooltip = () => (
  <dialog data-testid="dialog">
    <Tooltip content="Close" shortcut="Esc">
      <button type="button">x</button>
    </Tooltip>
  </dialog>
)

describe('Tooltip', () => {
  it('shows after 400 ms of mouse hover, not before', () => {
    render(
      <Tooltip content="Undo">
        <button type="button">u</button>
      </Tooltip>,
    )
    hover(screen.getByRole('button'))
    act(() => vi.advanceTimersByTime(399))
    expect(queryTooltip()).toBeNull()
    act(() => vi.advanceTimersByTime(1))
    expect(queryTooltip()?.textContent).toBe('Undo')
  })

  it('shows for pen hover too', () => {
    render(
      <Tooltip content="Undo">
        <button type="button">u</button>
      </Tooltip>,
    )
    hover(screen.getByRole('button'), 'pen')
    act(() => vi.advanceTimersByTime(400))
    expect(queryTooltip()).not.toBeNull()
  })

  it('hides on pointerleave and cancels a pending show', () => {
    render(
      <Tooltip content="Undo">
        <button type="button">u</button>
      </Tooltip>,
    )
    const button = screen.getByRole('button')
    hover(button)
    act(() => vi.advanceTimersByTime(400))
    expect(queryTooltip()).not.toBeNull()
    fireEvent.pointerLeave(button, { pointerType: 'mouse' })
    expect(queryTooltip()).toBeNull()

    hover(button)
    act(() => vi.advanceTimersByTime(200))
    fireEvent.pointerLeave(button, { pointerType: 'mouse' })
    act(() => vi.advanceTimersByTime(1000))
    expect(queryTooltip()).toBeNull()
  })

  it('never shows for touch', () => {
    render(
      <Tooltip content="Undo">
        <button type="button">u</button>
      </Tooltip>,
    )
    hover(screen.getByRole('button'), 'touch')
    act(() => vi.advanceTimersByTime(2000))
    expect(queryTooltip()).toBeNull()
  })

  it('hides on pointerdown, scroll and resize', () => {
    render(
      <Tooltip content="Undo">
        <button type="button">u</button>
      </Tooltip>,
    )
    const button = screen.getByRole('button')
    const open = () => {
      hover(button)
      act(() => vi.advanceTimersByTime(400))
      expect(queryTooltip()).not.toBeNull()
    }
    open()
    fireEvent.pointerDown(button, { pointerType: 'mouse' })
    expect(queryTooltip()).toBeNull()
    open()
    fireEvent.scroll(document.body)
    expect(queryTooltip()).toBeNull()
    open()
    fireEvent(window, new Event('resize'))
    expect(queryTooltip()).toBeNull()
  })

  it('cancels a pending show on unmount', () => {
    const view = render(
      <Tooltip content="Undo">
        <button type="button">u</button>
      </Tooltip>,
    )
    hover(screen.getByRole('button'))
    view.unmount()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('shows at once on keyboard focus and hides on blur', () => {
    render(
      <Tooltip content="Undo">
        <button type="button">u</button>
      </Tooltip>,
    )
    const button = screen.getByRole('button')
    act(() => button.focus())
    expect(queryTooltip()).not.toBeNull()
    act(() => button.blur())
    expect(queryTooltip()).toBeNull()
  })

  it('does not show on focus that is not focus-visible', () => {
    render(
      <Tooltip content="Undo">
        <button type="button">u</button>
      </Tooltip>,
    )
    fireEvent.focus(screen.getByRole('button'))
    expect(queryTooltip()).toBeNull()
  })

  it('does not show on the focus that follows a pointer press on a text input', () => {
    render(
      <Tooltip content="Size">
        <input type="text" aria-label="Size" />
      </Tooltip>,
    )
    const input = screen.getByRole('textbox')
    fireEvent.pointerDown(input, { pointerType: 'mouse' })
    act(() => input.focus())
    expect(queryTooltip()).toBeNull()
    act(() => input.blur())
    act(() => input.focus())
    expect(queryTooltip()).not.toBeNull()
  })

  it('does not show on the focus that follows a touch press on a number input', () => {
    render(
      <Tooltip content="Size">
        <input type="number" aria-label="Size" />
      </Tooltip>,
    )
    const input = screen.getByRole('spinbutton')
    fireEvent.pointerDown(input, { pointerType: 'touch' })
    act(() => input.focus())
    expect(queryTooltip()).toBeNull()
  })

  it('does not show on the focus that follows a pointer press on a button', () => {
    render(
      <Tooltip content="Undo">
        <button type="button">u</button>
      </Tooltip>,
    )
    const button = screen.getByRole('button')
    fireEvent.pointerDown(button, { pointerType: 'mouse' })
    act(() => button.focus())
    expect(queryTooltip()).toBeNull()
  })

  it('shows on keyboard focus after a stale press', () => {
    render(
      <Tooltip content="Undo">
        <button type="button">u</button>
      </Tooltip>,
    )
    const button = screen.getByRole('button')
    fireEvent.pointerDown(button, { pointerType: 'mouse' })
    act(() => vi.advanceTimersByTime(1500))
    act(() => button.focus())
    expect(queryTooltip()).not.toBeNull()
  })

  it('still shows on hover after a pointer press and focus', () => {
    render(
      <Tooltip content="Size">
        <input type="text" aria-label="Size" />
      </Tooltip>,
    )
    const input = screen.getByRole('textbox')
    fireEvent.pointerDown(input, { pointerType: 'mouse' })
    act(() => input.focus())
    hover(input)
    act(() => vi.advanceTimersByTime(400))
    expect(queryTooltip()).not.toBeNull()
  })

  it('hides on Escape', () => {
    render(
      <Tooltip content="Undo">
        <button type="button">u</button>
      </Tooltip>,
    )
    act(() => screen.getByRole('button').focus())
    expect(queryTooltip()).not.toBeNull()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(queryTooltip()).toBeNull()
  })

  it('sets aria-describedby only when content differs from aria-label', () => {
    render(
      <>
        <Tooltip content=" undo ">
          <button type="button" aria-label="Undo">
            u
          </button>
        </Tooltip>
        <Tooltip content="Pencil (draw pixels)">
          <button type="button" aria-label="Pencil">
            p
          </button>
        </Tooltip>
      </>,
    )
    const undo = screen.getByRole('button', { name: 'Undo' })
    act(() => undo.focus())
    expect(queryTooltip()).not.toBeNull()
    expect(undo.hasAttribute('aria-describedby')).toBe(false)
    act(() => undo.blur())

    const pencil = screen.getByRole('button', { name: 'Pencil' })
    expect(pencil.hasAttribute('aria-describedby')).toBe(false)
    act(() => pencil.focus())
    const tooltip = screen.getByRole('tooltip')
    expect(pencil.getAttribute('aria-describedby')).toBe(tooltip.id)
    expect(screen.getByRole('button', { description: 'Pencil (draw pixels)' })).toBe(pencil)
    act(() => pencil.blur())
    expect(pencil.hasAttribute('aria-describedby')).toBe(false)
  })

  it('sets aria-keyshortcuts and shows the shortcut in a kbd', () => {
    render(
      <Tooltip content="Undo" shortcut="Ctrl+Z">
        <button type="button" aria-label="Undo">
          u
        </button>
      </Tooltip>,
    )
    const button = screen.getByRole('button')
    expect(button.getAttribute('aria-keyshortcuts')).toBe('Control+Z Meta+Z')
    act(() => button.focus())
    const tooltip = screen.getByRole('tooltip')
    expect(tooltip.querySelector('kbd.tooltip__kbd')?.textContent).toBe('Ctrl+Z')
  })

  it('maps Ctrl to Control and Meta in aria-keyshortcuts only', () => {
    render(
      <>
        <Tooltip content="Redo" shortcut="Ctrl+Shift+Z">
          <button type="button">r</button>
        </Tooltip>
        <Tooltip content="Brush" shortcut="B">
          <button type="button">b</button>
        </Tooltip>
      </>,
    )
    expect(screen.getByRole('button', { name: 'r' }).getAttribute('aria-keyshortcuts')).toBe(
      'Control+Shift+Z Meta+Shift+Z',
    )
    expect(screen.getByRole('button', { name: 'b' }).getAttribute('aria-keyshortcuts')).toBe('B')
  })

  it('maps the plus key to Plus in aria-keyshortcuts and keeps the kbd text', () => {
    render(
      <>
        <Tooltip content="Zoom in" shortcut="+">
          <button type="button">in</button>
        </Tooltip>
        <Tooltip content="Zoom in" shortcut="Ctrl++">
          <button type="button">ctrl</button>
        </Tooltip>
      </>,
    )
    const bare = screen.getByRole('button', { name: 'in' })
    expect(bare.getAttribute('aria-keyshortcuts')).toBe('Plus')
    act(() => bare.focus())
    expect(screen.getByRole('tooltip').querySelector('kbd')?.textContent).toBe('+')
    act(() => bare.blur())

    const ctrl = screen.getByRole('button', { name: 'ctrl' })
    expect(ctrl.getAttribute('aria-keyshortcuts')).toBe('Control+Plus Meta+Plus')
    act(() => ctrl.focus())
    expect(screen.getByRole('tooltip').querySelector('kbd')?.textContent).toBe('Ctrl++')
  })

  it.each(['[', ']', ',', 'Esc', '-'])(
    'leaves the %s shortcut unchanged in aria-keyshortcuts',
    (key) => {
      render(
        <Tooltip content="x" shortcut={key}>
          <button type="button" aria-label={key}>
            k
          </button>
        </Tooltip>,
      )
      expect(screen.getByRole('button', { name: key }).getAttribute('aria-keyshortcuts')).toBe(key)
    },
  )

  it('hides an open tooltip when the child becomes disabled', () => {
    const view = render(
      <Tooltip content="Undo">
        <button type="button">u</button>
      </Tooltip>,
    )
    act(() => screen.getByRole('button').focus())
    expect(queryTooltip()).not.toBeNull()
    view.rerender(
      <Tooltip content="Undo">
        <button type="button" disabled>
          u
        </button>
      </Tooltip>,
    )
    expect(queryTooltip()).toBeNull()
  })

  it('does not open later when the child becomes disabled while the show timer is pending', () => {
    const view = render(
      <Tooltip content="Undo">
        <button type="button">u</button>
      </Tooltip>,
    )
    hover(screen.getByRole('button'))
    act(() => vi.advanceTimersByTime(200))
    view.rerender(
      <Tooltip content="Undo">
        <button type="button" disabled>
          u
        </button>
      </Tooltip>,
    )
    act(() => vi.advanceTimersByTime(400))
    expect(queryTooltip()).toBeNull()
  })

  it('keeps the tooltip open on a scroll of an unrelated element', () => {
    render(
      <>
        <div data-testid="other" />
        <Tooltip content="Undo">
          <button type="button">u</button>
        </Tooltip>
      </>,
    )
    act(() => screen.getByRole('button').focus())
    fireEvent.scroll(screen.getByTestId('other'))
    expect(queryTooltip()).not.toBeNull()
  })

  it('hides on a scroll of an ancestor of the trigger or of the document', () => {
    render(
      <div data-testid="scroller">
        <Tooltip content="Undo">
          <button type="button">u</button>
        </Tooltip>
      </div>,
    )
    const button = screen.getByRole('button')
    act(() => button.focus())
    fireEvent.scroll(screen.getByTestId('scroller'))
    expect(queryTooltip()).toBeNull()
    act(() => button.blur())
    act(() => button.focus())
    expect(queryTooltip()).not.toBeNull()
    fireEvent.scroll(document)
    expect(queryTooltip()).toBeNull()
  })

  it('shows one tooltip at a time', () => {
    render(
      <>
        <Tooltip content="Undo">
          <button type="button">u</button>
        </Tooltip>
        <Tooltip content="Redo">
          <button type="button">r</button>
        </Tooltip>
      </>,
    )
    act(() => screen.getByRole('button', { name: 'u' }).focus())
    expect(queryTooltip()?.textContent).toBe('Undo')
    hover(screen.getByRole('button', { name: 'r' }))
    act(() => vi.advanceTimersByTime(400))
    expect(screen.getAllByRole('tooltip')).toHaveLength(1)
    expect(queryTooltip()?.textContent).toBe('Redo')
  })

  it('still shows the tooltip on hover for a child that is disabled from the start', () => {
    render(
      <Tooltip content="Undo">
        <button type="button" disabled>
          u
        </button>
      </Tooltip>,
    )
    hover(screen.getByRole('button'))
    act(() => {
      vi.advanceTimersByTime(400)
    })
    expect(queryTooltip()).not.toBeNull()
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    expect(queryTooltip()).not.toBeNull()
  })

  it('keeps the child handlers and existing ref working', () => {
    const onClick = vi.fn()
    const onPointerEnter = vi.fn()
    const onFocus = vi.fn()
    const onBlur = vi.fn()
    const objectRef = createRef<HTMLButtonElement>()
    const callbackRef = vi.fn()
    const view = render(
      <>
        <Tooltip content="Undo">
          <button
            type="button"
            ref={objectRef}
            onClick={onClick}
            onPointerEnter={onPointerEnter}
            onFocus={onFocus}
            onBlur={onBlur}
          >
            u
          </button>
        </Tooltip>
        <Tooltip content="Redo">
          <button type="button" ref={callbackRef}>
            r
          </button>
        </Tooltip>
      </>,
    )
    const undo = screen.getByRole('button', { name: 'u' })
    expect(objectRef.current).toBe(undo)
    expect(callbackRef).toHaveBeenCalledWith(screen.getByRole('button', { name: 'r' }))

    fireEvent.click(undo)
    hover(undo)
    act(() => undo.focus())
    act(() => undo.blur())
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(onPointerEnter).toHaveBeenCalledTimes(1)
    expect(onFocus).toHaveBeenCalledTimes(1)
    expect(onBlur).toHaveBeenCalledTimes(1)

    view.unmount()
    expect(objectRef.current).toBeNull()
    expect(callbackRef).toHaveBeenLastCalledWith(null)
  })

  it('merges the child aria-describedby with the tooltip id while open', () => {
    render(
      <Tooltip content="Undo">
        <button type="button" aria-describedby="hint">
          u
        </button>
      </Tooltip>,
    )
    const button = screen.getByRole('button')
    expect(button.getAttribute('aria-describedby')).toBe('hint')
    act(() => button.focus())
    expect(button.getAttribute('aria-describedby')).toBe(`hint ${screen.getByRole('tooltip').id}`)
    act(() => button.blur())
    expect(button.getAttribute('aria-describedby')).toBe('hint')
  })

  it('does not add its id when the trigger already describes the text', () => {
    render(
      <Tooltip content="Locked" triggerDescribed>
        <button type="button" aria-describedby="reason">
          u
        </button>
      </Tooltip>,
    )
    const button = screen.getByRole('button')
    act(() => button.focus())
    expect(screen.getByRole('tooltip').textContent).toBe('Locked')
    expect(button.getAttribute('aria-describedby')).toBe('reason')
  })

  it.each([
    ['empty', ''],
    ['null', null],
  ])('renders only the child for %s content', (_, content) => {
    const onFocus = vi.fn()
    render(
      <Tooltip content={content} shortcut="Ctrl+Z">
        <button type="button" onFocus={onFocus}>
          u
        </button>
      </Tooltip>,
    )
    const button = screen.getByRole('button')
    hover(button)
    act(() => vi.advanceTimersByTime(400))
    act(() => button.focus())
    expect(queryTooltip()).toBeNull()
    expect(onFocus).toHaveBeenCalledOnce()
    expect(button.hasAttribute('aria-describedby')).toBe(false)
    expect(button.hasAttribute('aria-keyshortcuts')).toBe(false)
  })

  it('keeps the trigger and its focus when content turns empty and back', () => {
    const ref = createRef<HTMLButtonElement>()
    const view = render(
      <Tooltip content="Undo">
        <button type="button" ref={ref}>
          u
        </button>
      </Tooltip>,
    )
    const button = screen.getByRole('button')
    act(() => button.focus())
    expect(queryTooltip()).not.toBeNull()
    view.rerender(
      <Tooltip content={null}>
        <button type="button" ref={ref}>
          u
        </button>
      </Tooltip>,
    )
    expect(queryTooltip()).toBeNull()
    expect(screen.getByRole('button')).toBe(button)
    expect(document.activeElement).toBe(button)
    expect(ref.current).toBe(button)
    view.rerender(
      <Tooltip content="Undo">
        <button type="button" ref={ref}>
          u
        </button>
      </Tooltip>,
    )
    expect(queryTooltip()).toBeNull()
    expect(screen.getByRole('button')).toBe(button)
    expect(document.activeElement).toBe(button)
    expect(ref.current).toBe(button)
  })

  it('keeps the child onPointerLeave and onPointerDown working', () => {
    const onPointerLeave = vi.fn()
    const onPointerDown = vi.fn()
    render(
      <Tooltip content="Undo">
        <button type="button" onPointerLeave={onPointerLeave} onPointerDown={onPointerDown}>
          u
        </button>
      </Tooltip>,
    )
    const button = screen.getByRole('button')
    fireEvent.pointerLeave(button, { pointerType: 'mouse' })
    fireEvent.pointerDown(button, { pointerType: 'mouse' })
    expect(onPointerLeave).toHaveBeenCalledTimes(1)
    expect(onPointerDown).toHaveBeenCalledTimes(1)
  })

  it('runs a child callback ref cleanup on unmount without calling it with null', () => {
    const cleanup = vi.fn()
    const ref = vi.fn(() => cleanup)
    const view = render(
      <Tooltip content="Undo">
        <button type="button" ref={ref}>
          u
        </button>
      </Tooltip>,
    )
    expect(ref).toHaveBeenCalledTimes(1)
    expect(cleanup).not.toHaveBeenCalled()
    view.unmount()
    expect(cleanup).toHaveBeenCalledTimes(1)
    expect(ref).not.toHaveBeenCalledWith(null)
  })

  it('never sets a title attribute', () => {
    render(
      <Tooltip content="Undo" shortcut="Ctrl+Z">
        <button type="button">u</button>
      </Tooltip>,
    )
    const button = screen.getByRole('button')
    expect(button.hasAttribute('title')).toBe(false)
    act(() => button.focus())
    expect(button.hasAttribute('title')).toBe(false)
    expect(document.querySelector('[title]')).toBeNull()
  })

  it('renders role tooltip in document.body, flips and places itself', () => {
    vi.stubGlobal('innerWidth', 1024)
    vi.stubGlobal('innerHeight', 768)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.getAttribute('role') === 'tooltip' ? rect(0, 0, 60, 24) : rect(2, 100, 32, 32)
    })
    const view = render(
      <Tooltip content="Undo" placement="top">
        <button type="button">u</button>
      </Tooltip>,
    )
    act(() => screen.getByRole('button').focus())
    const tooltip = screen.getByRole('tooltip')
    expect(tooltip.parentElement).toBe(document.body)
    expect(view.container.contains(tooltip)).toBe(false)
    expect(tooltip.className).toBe('tooltip tooltip--bottom')
    expect(tooltip.style.top).toBe('42px')
    expect(tooltip.style.left).toBe('86px')
    expect(tooltip.style.getPropertyValue('--tooltip-arrow')).toBe('30px')
    expect(tooltip.style.visibility).toBe('')
  })

  it('adds no wrapper element around the trigger', () => {
    const view = render(
      <Tooltip content="Undo">
        <button type="button">u</button>
      </Tooltip>,
    )
    expect(view.container.firstElementChild).toBe(screen.getByRole('button'))
    expect(view.container.childElementCount).toBe(1)
  })

  describe('inside a modal dialog', () => {
    let restoreDialog: () => void

    beforeEach(() => {
      restoreDialog = stubDialog()
    })

    afterEach(() => {
      restoreDialog()
    })

    it('portals the tooltip into the open dialog', () => {
      render(<DialogWithTooltip />)
      const dialog = screen.getByTestId('dialog') as HTMLDialogElement
      dialog.showModal()
      act(() => screen.getByRole('button', { hidden: true }).focus())
      const tooltip = screen.getByRole('tooltip', { hidden: true })
      expect(tooltip.parentElement).toBe(dialog)
    })

    it('uses document.body when the dialog is not open', () => {
      render(<DialogWithTooltip />)
      hover(screen.getByRole('button', { hidden: true }))
      act(() => vi.advanceTimersByTime(400))
      expect(screen.getByRole('tooltip', { hidden: true }).parentElement).toBe(document.body)
    })

    it('recomputes the host on every show', () => {
      render(<DialogWithTooltip />)
      const dialog = screen.getByTestId('dialog') as HTMLDialogElement
      const button = screen.getByRole('button', { hidden: true })
      dialog.showModal()
      hover(button)
      act(() => vi.advanceTimersByTime(400))
      expect(screen.getByRole('tooltip', { hidden: true }).parentElement).toBe(dialog)
      fireEvent.pointerLeave(button, { pointerType: 'mouse' })
      expect(screen.queryByRole('tooltip', { hidden: true })).toBeNull()
      dialog.removeAttribute('open')
      hover(button)
      act(() => vi.advanceTimersByTime(400))
      expect(screen.getByRole('tooltip', { hidden: true }).parentElement).toBe(document.body)
    })

    it('hides on Escape and shows one tooltip at a time in a dialog', () => {
      render(
        <dialog data-testid="dialog">
          <Tooltip content="A">
            <button type="button">a</button>
          </Tooltip>
          <Tooltip content="B">
            <button type="button">b</button>
          </Tooltip>
        </dialog>,
      )
      ;(screen.getByTestId('dialog') as HTMLDialogElement).showModal()
      act(() => screen.getByRole('button', { name: 'a', hidden: true }).focus())
      act(() => screen.getByRole('button', { name: 'b', hidden: true }).focus())
      expect(screen.getAllByRole('tooltip', { hidden: true })).toHaveLength(1)
      fireEvent.keyDown(document, { key: 'Escape' })
      expect(screen.queryByRole('tooltip', { hidden: true })).toBeNull()
    })

    it('removes the tooltip when the dialog unmounts', () => {
      const view = render(<DialogWithTooltip />)
      ;(screen.getByTestId('dialog') as HTMLDialogElement).showModal()
      act(() => screen.getByRole('button', { hidden: true }).focus())
      expect(screen.queryByRole('tooltip', { hidden: true })).not.toBeNull()
      view.unmount()
      expect(document.querySelector('[role="tooltip"]')).toBeNull()
    })
  })
})
