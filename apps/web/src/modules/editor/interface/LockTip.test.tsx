// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LOCKED_MESSAGE } from '../application/editor.service.ts'
import { LockTip } from './LockTip.tsx'

afterEach(cleanup)

/** Text of every element that `aria-describedby` on `element` points to. */
const descriptions = (element: Element): string[] =>
  (element.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent ?? '')

describe('LockTip', () => {
  it('keeps a locked button focusable and marks it aria-disabled', () => {
    render(
      <LockTip locked>
        <button type="button">New</button>
      </LockTip>,
    )
    const button = screen.getByRole('button', { name: 'New' })
    expect(button.hasAttribute('disabled')).toBe(false)
    expect(button.getAttribute('aria-disabled')).toBe('true')
    act(() => button.focus())
    expect(document.activeElement).toBe(button)
  })

  it('ignores click, Enter and Space on a locked button', async () => {
    const user = userEvent.setup()
    const onClick = vi.fn()
    const onKeyDown = vi.fn()
    render(
      <LockTip locked>
        <button type="button" onClick={onClick} onKeyDown={onKeyDown}>
          New
        </button>
      </LockTip>,
    )
    const button = screen.getByRole('button', { name: 'New' })
    await user.click(button)
    button.focus()
    await user.keyboard('{Enter}')
    await user.keyboard(' ')
    expect(onClick).not.toHaveBeenCalled()
    expect(onKeyDown).not.toHaveBeenCalled()
  })

  it('passes other keys to a locked control', async () => {
    const user = userEvent.setup()
    const onKeyDown = vi.fn()
    render(
      <LockTip locked>
        <button type="button" onKeyDown={onKeyDown}>
          New
        </button>
      </LockTip>,
    )
    screen.getByRole('button', { name: 'New' }).focus()
    await user.keyboard('{Escape}')
    expect(onKeyDown).toHaveBeenCalledOnce()
  })

  it('shows the lock reason on keyboard focus and describes the control with it once', () => {
    render(
      <LockTip locked>
        <button type="button">New</button>
      </LockTip>,
    )
    const button = screen.getByRole('button', { name: 'New' })
    act(() => button.focus())
    const tooltip = screen.getByRole('tooltip')
    expect(tooltip.textContent).toBe(LOCKED_MESSAGE)
    expect(button.getAttribute('aria-describedby')?.split(' ')).not.toContain(tooltip.id)
    expect(descriptions(button)).toEqual([LOCKED_MESSAGE])
  })

  it('describes a locked control with the lock reason while no tooltip is open', () => {
    render(
      <LockTip locked tooltip="New document">
        <button type="button">New</button>
      </LockTip>,
    )
    const button = screen.getByRole('button', { name: 'New' })
    expect(screen.queryByRole('tooltip')).toBeNull()
    expect(descriptions(button)).toEqual([LOCKED_MESSAGE])
    expect(screen.getByRole('button', { name: 'New', description: LOCKED_MESSAGE })).toBe(button)
  })

  it('keeps the child aria-describedby next to the lock reason', () => {
    render(
      <>
        <span id="hint">Starts a new canvas</span>
        <LockTip locked>
          <button type="button" aria-describedby="hint">
            New
          </button>
        </LockTip>
      </>,
    )
    const button = screen.getByRole('button', { name: 'New' })
    expect(descriptions(button)).toEqual(['Starts a new canvas', LOCKED_MESSAGE])
  })

  it('drops the lock description when the lock lifts', () => {
    const view = render(
      <LockTip locked>
        <button type="button">New</button>
      </LockTip>,
    )
    view.rerender(
      <LockTip locked={false}>
        <button type="button">New</button>
      </LockTip>,
    )
    const button = screen.getByRole('button', { name: 'New' })
    expect(button.hasAttribute('aria-describedby')).toBe(false)
    expect(screen.queryByText(LOCKED_MESSAGE)).toBeNull()
  })

  it('keeps the lock reason out of the name of a wrapping label', () => {
    render(
      <label>
        FPS
        <LockTip locked>
          <input type="number" value="12" onChange={() => undefined} />
        </LockTip>
      </label>,
    )
    const input = screen.getByRole('spinbutton', { name: 'FPS' })
    expect(descriptions(input)).toEqual([LOCKED_MESSAGE])
    expect(screen.getByRole('spinbutton', { name: 'FPS', description: LOCKED_MESSAGE })).toBe(input)
  })

  it.each([
    ['without a tooltip', undefined],
    ['with a tooltip', 'New document'],
  ])('keeps focus on the control when the lock starts and lifts, %s', (_, tooltip) => {
    const view = render(
      <LockTip locked={false} tooltip={tooltip}>
        <button type="button">New</button>
      </LockTip>,
    )
    const button = screen.getByRole('button', { name: 'New' })
    act(() => button.focus())
    view.rerender(
      <LockTip locked tooltip={tooltip}>
        <button type="button">New</button>
      </LockTip>,
    )
    expect(screen.getByRole('button', { name: 'New' })).toBe(button)
    expect(document.activeElement).toBe(button)
    view.rerender(
      <LockTip locked={false} tooltip={tooltip}>
        <button type="button">New</button>
      </LockTip>,
    )
    expect(screen.getByRole('button', { name: 'New' })).toBe(button)
    expect(document.activeElement).toBe(button)
  })

  it('keeps the child ref while locked', () => {
    const ref = createRef<HTMLButtonElement>()
    render(
      <LockTip locked>
        <button type="button" ref={ref}>
          New
        </button>
      </LockTip>,
    )
    expect(ref.current).toBe(screen.getByRole('button', { name: 'New' }))
  })

  it('makes a locked number input read-only and ignores its changes', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(
      <LockTip locked>
        <input type="number" aria-label="FPS" value="12" onChange={onChange} />
      </LockTip>,
    )
    const input = screen.getByRole('spinbutton', { name: 'FPS' })
    expect(input.hasAttribute('disabled')).toBe(false)
    expect(input.hasAttribute('readonly')).toBe(true)
    expect(input.getAttribute('aria-disabled')).toBe('true')
    await user.type(input, '3')
    fireEvent.change(input, { target: { value: '30' } })
    expect(onChange).not.toHaveBeenCalled()
    expect((input as HTMLInputElement).value).toBe('12')
  })

  it('keeps a locked checkbox unchanged without read-only', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(
      <LockTip locked>
        <input type="checkbox" aria-label="Snap" checked={false} onChange={onChange} />
      </LockTip>,
    )
    const checkbox = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Snap' })
    expect(checkbox.hasAttribute('readonly')).toBe(false)
    await user.click(checkbox)
    expect(onChange).not.toHaveBeenCalled()
    expect(checkbox.checked).toBe(false)
  })

  it('applies the lock instead of another disabled reason', () => {
    render(
      <LockTip locked>
        <button type="button" disabled>
          Delete
        </button>
      </LockTip>,
    )
    const button = screen.getByRole('button', { name: 'Delete' })
    expect(button.hasAttribute('disabled')).toBe(false)
    expect(button.getAttribute('aria-disabled')).toBe('true')
  })

  it('passes an unlocked control through untouched', async () => {
    const user = userEvent.setup()
    const onClick = vi.fn()
    render(
      <LockTip locked={false}>
        <button type="button" onClick={onClick}>
          New
        </button>
      </LockTip>,
    )
    const button = screen.getByRole('button', { name: 'New' })
    expect(button.hasAttribute('aria-disabled')).toBe(false)
    await user.click(button)
    expect(onClick).toHaveBeenCalledOnce()
    act(() => button.focus())
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('keeps another disabled reason while unlocked', () => {
    render(
      <LockTip locked={false}>
        <button type="button" disabled>
          Delete
        </button>
      </LockTip>,
    )
    const button = screen.getByRole('button', { name: 'Delete' })
    expect(button.hasAttribute('disabled')).toBe(true)
    expect(button.hasAttribute('aria-disabled')).toBe(false)
  })

  it('shows its own tooltip while unlocked and the lock reason while locked', () => {
    const view = render(
      <LockTip locked={false} tooltip="Add frame">
        <button type="button" aria-label="Add frame" />
      </LockTip>,
    )
    const button = screen.getByRole('button', { name: 'Add frame' })
    act(() => button.focus())
    expect(screen.getAllByRole('tooltip').map((t) => t.textContent)).toEqual(['Add frame'])
    view.rerender(
      <LockTip locked tooltip="Add frame">
        <button type="button" aria-label="Add frame" />
      </LockTip>,
    )
    expect(screen.getByRole('button', { name: 'Add frame' })).toBe(button)
    expect(screen.getAllByRole('tooltip').map((t) => t.textContent)).toEqual([LOCKED_MESSAGE])
  })
})
