// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stubDialog } from '../../../shared/dialog/test-dialog.ts'
import { NewDocumentDialog } from './NewDocumentDialog.tsx'

let restore: () => void

beforeEach(() => {
  restore = stubDialog()
})

afterEach(() => {
  cleanup()
  restore()
})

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

  it('focuses Width when it opens', () => {
    render(<NewDocumentDialog onCreate={() => undefined} onCancel={() => undefined} />)
    expect(document.activeElement).toBe(screen.getByLabelText('Width'))
  })

  it('cancels on Escape', () => {
    const onCancel = vi.fn()
    const onCreate = vi.fn()
    render(<NewDocumentDialog onCreate={onCreate} onCancel={onCancel} />)
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }))
    expect(onCancel).toHaveBeenCalled()
    expect(onCreate).not.toHaveBeenCalled()
  })

  it('creates on Enter in a field', () => {
    const onCreate = vi.fn()
    render(<NewDocumentDialog onCreate={onCreate} onCancel={() => undefined} />)
    fireEvent.submit(screen.getByLabelText('Width'))
    expect(onCreate).toHaveBeenCalledWith(32, 32)
  })

  it('does not create when Cancel is clicked', () => {
    const onCreate = vi.fn()
    const onCancel = vi.fn()
    render(<NewDocumentDialog onCreate={onCreate} onCancel={onCancel} />)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onCancel).toHaveBeenCalled()
    expect(onCreate).not.toHaveBeenCalled()
  })

  it('sets numeric input attributes on both fields', () => {
    render(<NewDocumentDialog onCreate={() => undefined} onCancel={() => undefined} />)
    for (const name of ['width', 'height']) {
      const input = screen.getByLabelText(name === 'width' ? 'Width' : 'Height')
      expect(input.getAttribute('name')).toBe(name)
      expect(input.getAttribute('inputmode')).toBe('numeric')
      expect(input.getAttribute('autocomplete')).toBe('off')
    }
  })

  it('has no invalid marks before a bad submit', () => {
    render(<NewDocumentDialog onCreate={() => undefined} onCancel={() => undefined} />)
    const width = screen.getByLabelText('Width')
    expect(width.hasAttribute('aria-invalid')).toBe(false)
    expect(width.hasAttribute('aria-describedby')).toBe(false)
  })

  it('marks only the bad field and points it to the error text', () => {
    submit('16', '2001')
    const width = screen.getByLabelText('Width')
    const height = screen.getByLabelText('Height')
    const error = screen.getByRole('alert')
    expect(height.getAttribute('aria-invalid')).toBe('true')
    expect(height.getAttribute('aria-describedby')).toBe(error.id)
    expect(width.hasAttribute('aria-invalid')).toBe(false)
    expect(width.hasAttribute('aria-describedby')).toBe(false)
  })

  it('moves focus to the first bad field on submit', () => {
    render(<NewDocumentDialog onCreate={() => undefined} onCancel={() => undefined} />)
    fireEvent.change(screen.getByLabelText('Width'), { target: { value: '0' } })
    fireEvent.change(screen.getByLabelText('Height'), { target: { value: '2001' } })
    screen.getByLabelText('Height').focus()
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    expect(document.activeElement).toBe(screen.getByLabelText('Width'))
    cleanup()
    submit('16', '2001')
    expect(document.activeElement).toBe(screen.getByLabelText('Height'))
  })

  it('clears the error text once both values are valid again', () => {
    submit('0', '2001')
    expect(screen.getByRole('alert')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Width'), { target: { value: '16' } })
    expect(screen.queryByRole('alert')).not.toBeNull()
    fireEvent.change(screen.getByLabelText('Height'), { target: { value: '16' } })
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
