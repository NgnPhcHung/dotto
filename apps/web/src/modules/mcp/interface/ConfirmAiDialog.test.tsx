// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stubDialog } from '../../../shared/dialog/test-dialog.ts'
import { ConfirmAiDialog } from './ConfirmAiDialog.tsx'

const CLEAR_PALETTE = {
  title: 'Clear palette from AI',
  message: 'The AI wants to remove every colour from the palette.',
  note: 'Your drawing is not changed.',
  action: 'Clear',
}

let restore: () => void

beforeEach(() => {
  restore = stubDialog()
})

afterEach(() => {
  cleanup()
  restore()
})

describe('ConfirmAiDialog', () => {
  it('given the clear_palette request, shows its copy, focuses Cancel and confirms with Clear', () => {
    const onConfirm = vi.fn()
    const onCancel = vi.fn()

    render(<ConfirmAiDialog request={CLEAR_PALETTE} onConfirm={onConfirm} onCancel={onCancel} />)
    const dialog = screen.getByRole('alertdialog', { name: 'Clear palette from AI' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Clear' }))

    expect(within(dialog).getByText(CLEAR_PALETTE.message)).toBeTruthy()
    expect(within(dialog).getByText(CLEAR_PALETTE.note)).toBeTruthy()
    expect(within(dialog).getByText(/closes by itself after 45 seconds/)).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Clear' }).className).toContain('btn--danger')
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(onConfirm).toHaveBeenCalledOnce()
    expect(onCancel).not.toHaveBeenCalled()
  })
})
