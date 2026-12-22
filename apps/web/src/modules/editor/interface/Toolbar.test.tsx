// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { APP_MENU_BUTTON_ID } from '../../../shared/app-menu.ts'
import { stubDialog } from '../../../shared/dialog/test-dialog.ts'
import { exportDocumentFile } from '../../document/document.public.ts'
import { exportPngFile, exportSpriteSheetFile } from '../../export/export.public.ts'
import { createEditorService } from '../application/editor.service.ts'
import { EditorProvider } from './EditorContext.tsx'
import { Toolbar } from './Toolbar.tsx'
import { ToolRail } from './ToolRail.tsx'

vi.mock('../../document/document.public.ts', () => ({
  exportDocumentFile: vi.fn(),
  importDocumentFile: vi.fn(async () => ({ ok: false, error: 'Not a pixel drawing file.' })),
}))

vi.mock('../../export/export.public.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../export/export.public.ts')>()),
  exportPngFile: vi.fn(),
  exportSpriteSheetFile: vi.fn(),
}))

const setup = (width = 32, height = 32) => {
  let nextId = 0
  const service = createEditorService(
    {
      now: () => new Date('2026-11-28T10:00:00.000Z'),
      newId: () => `layer${++nextId}`,
      setTimer: () => 0,
      clearTimer: () => undefined,
    },
    { width, height },
  )
  render(
    <EditorProvider service={service}>
      <ToolRail />
      <Toolbar />
    </EditorProvider>,
  )
  return service
}

let restoreDialog: () => void

beforeEach(() => {
  restoreDialog = stubDialog()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  restoreDialog()
})

describe('Toolbar', () => {
  it('shows a tooltip with the label and shortcut on Undo hover', () => {
    vi.useFakeTimers()
    setup()
    const undo = screen.getByRole('button', { name: 'Undo' })
    expect(undo.hasAttribute('title')).toBe(false)
    fireEvent.pointerEnter(undo, { pointerType: 'mouse' })
    act(() => vi.advanceTimersByTime(400))
    const tip = screen.getByRole('tooltip')
    expect(tip.textContent).toContain('Undo')
    expect(tip.textContent).toContain('Ctrl+Z')
    expect(undo.getAttribute('aria-keyshortcuts')).toBe('Control+Z Meta+Z')
  })

  it('sets the rect tool on R', () => {
    const service = setup()
    fireEvent.keyDown(window, { key: 'r' })
    expect(service.getSnapshot().activeTool).toBe('rect')
    expect(screen.getByRole('button', { name: /rectangle/i }).getAttribute('aria-pressed')).toBe(
      'true',
    )
  })

  it('ignores shortcuts pressed inside an open modal', () => {
    const service = setup()
    const modal = render(
      <div role="dialog" aria-modal="true">
        <button type="button">inside</button>
      </div>,
    )
    const inside = screen.getByRole('button', { name: 'inside' })
    inside.focus()
    fireEvent.keyDown(inside, { key: 'r' })
    expect(service.getSnapshot().activeTool).toBe('pencil')

    modal.unmount()
    fireEvent.keyDown(window, { key: 'r' })
    expect(service.getSnapshot().activeTool).toBe('rect')
  })

  it('ignores shortcuts while a modal is open and focus is on body', () => {
    const service = setup()
    const modal = render(
      <div role="dialog" aria-modal="true">
        <p>text</p>
      </div>,
    )
    act(() => document.body.focus())

    fireEvent.keyDown(document.body, { key: 'r' })
    expect(service.getSnapshot().activeTool).toBe('pencil')

    modal.unmount()
    fireEvent.keyDown(document.body, { key: 'r' })
    expect(service.getSnapshot().activeTool).toBe('rect')
  })

  it('ignores Ctrl+R and leaves the browser default', () => {
    const service = setup()
    expect(fireEvent.keyDown(window, { key: 'r', ctrlKey: true })).toBe(true)
    expect(service.getSnapshot().activeTool).toBe('pencil')
  })

  it('offers every scale for a 256 wide document', () => {
    setup(256, 256)
    const select = screen.getByLabelText('Scale')
    const values = [...select.querySelectorAll('option')].map((o) => o.value)
    expect(values).toEqual(['1', '2', '4', '8', '16'])
    expect([...select.querySelectorAll('option')].map((o) => o.textContent)).toEqual([
      '1×',
      '2×',
      '4×',
      '8×',
      '16×',
    ])
  })

  it('disables scales over the PNG limit for a 2000 wide document', () => {
    setup(2000, 200)
    const options = [...screen.getByLabelText('Scale').querySelectorAll('option')]
    expect(options.map((o) => [o.value, o.disabled])).toEqual([
      ['1', false],
      ['2', false],
      ['4', true],
      ['8', true],
      ['16', true],
    ])
  })

  it('keeps the default scale of 1 on a fresh 32x32 document', () => {
    setup()
    expect(screen.getByLabelText<HTMLSelectElement>('Scale').value).toBe('1')
  })

  it('falls back to the largest allowed scale when the document grows', () => {
    const service = setup()
    const select = screen.getByLabelText<HTMLSelectElement>('Scale')
    fireEvent.change(select, { target: { value: '16' } })
    act(() => service.newDocument(2000, 2000))
    expect(select.value).toBe('2')
    fireEvent.click(screen.getByRole('button', { name: /export png/i }))
    expect(vi.mocked(exportPngFile).mock.calls.at(-1)?.[1]).toBe(2)
  })

  it('shows an import error in the alert', async () => {
    setup()
    const input = document.querySelector('input[type="file"]')
    if (!input) throw new Error('no file input')
    fireEvent.change(input, {
      target: { files: [new File(['x'], 'a.json', { type: 'application/json' })] },
    })
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('Not a pixel drawing file.'),
    )
  })

  const draw = (service: ReturnType<typeof setup>) => {
    service.beginStroke({ x: 0, y: 0 })
    service.endStroke()
  }

  it('keeps the tool when R is typed in an input', () => {
    const service = setup()
    const input = document.body.appendChild(document.createElement('input'))
    fireEvent.keyDown(input, { key: 'r' })
    input.remove()
    expect(service.getSnapshot().activeTool).toBe('pencil')
  })

  it('undoes on Ctrl+Z and redoes on Ctrl+Shift+Z', () => {
    const service = setup()
    draw(service)
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true })
    expect(service.getSnapshot().canRedo).toBe(true)
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true, shiftKey: true })
    expect(service.getSnapshot().canUndo).toBe(true)
  })

  it('prevents the browser default on Ctrl+Z', () => {
    setup()
    expect(fireEvent.keyDown(window, { key: 'z', ctrlKey: true })).toBe(false)
  })

  it('disables Undo on a fresh document', () => {
    setup()
    expect(screen.getByRole('button', { name: 'Undo' }).hasAttribute('disabled')).toBe(true)
  })

  it('returns focus to New after Cancel', () => {
    setup()
    const newButton = screen.getByRole('button', { name: 'New' })
    fireEvent.click(newButton)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(newButton)
  })

  it('returns focus to New after Cancel when the click did not focus it', () => {
    setup()
    const newButton = screen.getByRole('button', { name: 'New' })
    expect(document.activeElement).toBe(document.body)
    fireEvent.click(newButton)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(newButton)
  })

  it('moves focus to the app menu button after Cancel when New cannot take focus', () => {
    const menuButton = document.createElement('button')
    menuButton.id = APP_MENU_BUTTON_ID
    document.body.append(menuButton)
    setup()
    const newButton = screen.getByRole('button', { name: 'New' })
    fireEvent.click(newButton)
    newButton.setAttribute('disabled', '')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(document.activeElement).toBe(menuButton)
    menuButton.remove()
  })

  it('closes the dialog on Escape', () => {
    setup()
    fireEvent.click(screen.getByRole('button', { name: 'New' }))
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('ignores shortcuts while the dialog is open', () => {
    const service = setup()
    draw(service)
    fireEvent.click(screen.getByRole('button', { name: 'New' }))
    const cancel = screen.getByRole('button', { name: 'Cancel' })
    fireEvent.keyDown(cancel, { key: 'z', ctrlKey: true })
    fireEvent.keyDown(cancel, { key: 'r' })
    expect(service.getSnapshot().canUndo).toBe(true)
    expect(service.getSnapshot().activeTool).toBe('pencil')
  })

  it('shows an alert when Save fails', async () => {
    vi.mocked(exportDocumentFile).mockRejectedValueOnce(new Error('x'))
    setup()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('Could not create the file. Try again.'),
    )
  })

  it('shows an alert when Export PNG rejects', async () => {
    vi.mocked(exportPngFile).mockRejectedValueOnce(new Error('x'))
    setup()
    fireEvent.click(screen.getByRole('button', { name: 'Export PNG' }))
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        'Could not create the file. Try again, or try a smaller scale.',
      ),
    )
  })

  it('clears an old alert after a successful Save', async () => {
    setup()
    const input = document.querySelector('input[type="file"]')
    if (!input) throw new Error('no file input')
    fireEvent.change(input, {
      target: { files: [new File(['x'], 'a.json', { type: 'application/json' })] },
    })
    await screen.findByRole('alert')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })

  it('steps frames with . and , and wraps both ways', () => {
    const service = setup()
    act(() => {
      service.addFrame()
      service.addFrame()
    })
    expect(service.getSnapshot().activeFrame).toBe(2)
    fireEvent.keyDown(window, { key: '.' })
    expect(service.getSnapshot().activeFrame).toBe(0)
    fireEvent.keyDown(window, { key: ',' })
    expect(service.getSnapshot().activeFrame).toBe(2)
    fireEvent.keyDown(window, { key: ',' })
    expect(service.getSnapshot().activeFrame).toBe(1)
    fireEvent.keyDown(window, { key: '.' })
    expect(service.getSnapshot().activeFrame).toBe(2)
  })

  it('ignores . while typing in an input and with Ctrl', () => {
    const service = setup()
    act(() => {
      service.addFrame()
    })
    const input = document.body.appendChild(document.createElement('input'))
    fireEvent.keyDown(input, { key: '.' })
    input.remove()
    fireEvent.keyDown(window, { key: '.', ctrlKey: true })
    expect(service.getSnapshot().activeFrame).toBe(1)
  })

  it('ignores [ while typing in an input', () => {
    const service = setup()
    act(() => service.setBrushSize(5))
    const input = document.body.appendChild(document.createElement('input'))
    fireEvent.keyDown(input, { key: '[' })
    input.remove()
    expect(service.getSnapshot().brushSize).toBe(5)
  })

  it('exports the active frame as PNG', () => {
    const service = setup()
    act(() => {
      service.addFrame()
    })
    fireEvent.click(screen.getByRole('button', { name: 'Export PNG' }))
    expect(vi.mocked(exportPngFile).mock.calls.at(-1)?.[2]).toBe(1)
  })

  it('exports the sheet with the chosen scale', () => {
    setup()
    fireEvent.change(screen.getByLabelText('Scale'), { target: { value: '2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Export sheet' }))
    expect(vi.mocked(exportSpriteSheetFile).mock.calls.at(-1)?.[1]).toBe(2)
  })

  it('shows the sheet size error as is', async () => {
    vi.mocked(exportSpriteSheetFile).mockResolvedValueOnce({ ok: false, error: 'Sheet too big.' })
    setup()
    fireEvent.click(screen.getByRole('button', { name: 'Export sheet' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Sheet too big.'))
  })

  it('locks New and Open with a lock tooltip during a shared session', () => {
    vi.useFakeTimers()
    const service = setup()
    act(() => service.setSessionLock(true))
    const locked = screen.getByRole('button', { name: 'New' })
    expect(locked.hasAttribute('disabled')).toBe(false)
    expect(locked.getAttribute('aria-disabled')).toBe('true')
    fireEvent.pointerEnter(locked, { pointerType: 'mouse' })
    act(() => vi.advanceTimersByTime(400))
    expect(screen.getByRole('tooltip').textContent).toBe('Locked during a shared session')
    expect(screen.getByRole('button', { name: 'Open' }).getAttribute('aria-disabled')).toBe('true')
    expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('aria-disabled')).toBe(false)
  })

  it('ignores New and Open while locked and tells why on keyboard focus', () => {
    const pick = vi.spyOn(HTMLInputElement.prototype, 'click')
    const service = setup()
    act(() => service.setSessionLock(true))
    const newButton = screen.getByRole('button', { name: 'New' })
    fireEvent.click(newButton)
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect(pick).not.toHaveBeenCalled()
    act(() => newButton.focus())
    expect(screen.getByRole('tooltip').textContent).toBe('Locked during a shared session')
  })

  it('changes the brush size with [ and ] and clamps at 1 and 32', () => {
    const service = setup()
    fireEvent.keyDown(window, { key: '[' })
    expect(service.getSnapshot().brushSize).toBe(1)
    fireEvent.keyDown(window, { key: ']' })
    expect(service.getSnapshot().brushSize).toBe(2)
    service.setBrushSize(32)
    fireEvent.keyDown(window, { key: ']' })
    expect(service.getSnapshot().brushSize).toBe(32)
  })
})
