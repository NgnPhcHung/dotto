// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NewDocumentDialog } from './NewDocumentDialog.tsx'

afterEach(cleanup)

const submit = (w: string, h: string) => {
  const onCreate = vi.fn()
  render(<NewDocumentDialog onCreate={onCreate} onCancel={() => undefined} />)
  fireEvent.change(screen.getByLabelText('Width'), { target: { value: w } })
  fireEvent.change(screen.getByLabelText('Height'), { target: { value: h } })
  fireEvent.click(screen.getByRole('button', { name: 'Create' }))
  return onCreate
}

describe('NewDocumentDialog', () => {
  it('rejects 0 and 2001', () => {
    expect(submit('0', '16')).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toContain('from 1 to 2000')
    cleanup()
    expect(submit('16', '2001')).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toContain('from 1 to 2000')
  })

  it('accepts 256', () => {
    expect(submit('256', '256')).toHaveBeenCalledWith(256, 256)
  })

  it('accepts 2000 x 200', () => {
    expect(submit('2000', '200')).toHaveBeenCalledWith(2000, 200)
  })

  it('always shows the replace note', () => {
    render(<NewDocumentDialog onCreate={() => undefined} onCancel={() => undefined} />)
    expect(screen.getByText(/will be replaced/)).toBeTruthy()
  })

  it('cancels on Escape', () => {
    const onCancel = vi.fn()
    render(<NewDocumentDialog onCreate={() => undefined} onCancel={onCancel} />)
    fireEvent.keyDown(screen.getByLabelText('Width'), { key: 'Escape' })
    expect(onCancel).toHaveBeenCalled()
  })

  it('creates on Enter in a field', () => {
    const onCreate = vi.fn()
    render(<NewDocumentDialog onCreate={onCreate} onCancel={() => undefined} />)
    fireEvent.submit(screen.getByLabelText('Width'))
    expect(onCreate).toHaveBeenCalledWith(32, 32)
  })

  it('traps Tab inside the dialog', () => {
    render(<NewDocumentDialog onCreate={() => undefined} onCancel={() => undefined} />)
    const first = screen.getByLabelText('Width')
    const last = screen.getByRole('button', { name: 'Create' })
    last.focus()
    fireEvent.keyDown(last, { key: 'Tab' })
    expect(document.activeElement).toBe(first)
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(last)
  })

  it('does not create when Cancel is clicked', () => {
    const onCreate = vi.fn()
    const onCancel = vi.fn()
    render(<NewDocumentDialog onCreate={onCreate} onCancel={onCancel} />)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onCancel).toHaveBeenCalled()
    expect(onCreate).not.toHaveBeenCalled()
  })

  it('prevents the browser Tab move at the edge', () => {
    render(<NewDocumentDialog onCreate={() => undefined} onCancel={() => undefined} />)
    const last = screen.getByRole('button', { name: 'Create' })
    expect(fireEvent.keyDown(last, { key: 'Tab' })).toBe(false)
  })

  it('keeps focus inside on a mouse down on the padding or backdrop', () => {
    render(<NewDocumentDialog onCreate={() => undefined} onCancel={() => undefined} />)
    const dialog = screen.getByRole('dialog')
    const backdrop = dialog.parentElement
    if (!backdrop) throw new Error('no backdrop')
    expect(fireEvent.mouseDown(dialog)).toBe(false)
    expect(fireEvent.mouseDown(backdrop)).toBe(false)
    expect(fireEvent.mouseDown(screen.getByLabelText('Width'))).toBe(true)
  })
})
