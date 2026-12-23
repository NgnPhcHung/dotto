// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { APP_MENU_BUTTON_ID } from '../../../shared/app-menu.ts'
import { stubDialog } from '../../../shared/dialog/test-dialog.ts'
import { exportDocumentFile } from '../../document/document.public.ts'
import { exportPngFile } from '../../export/export.public.ts'
import { createEditorService, type EditorService } from '../application/editor.service.ts'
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
  exportPngBytes: vi.fn(async () => ({ ok: false, error: 'no preview' })),
  exportSpriteSheetBytes: vi.fn(async () => ({ ok: false, error: 'no preview' })),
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

/** Stands in for the canvas: placing its floating move commits a new document. */
const floatToPlace = (service: EditorService): void => {
  service.setMovePlace(() =>
    service.applyOps(
      [{ op: 'pixels', layer: 'layer1', color: '#ff0000ff', points: [{ x: 1, y: 1 }] }],
      'user',
    ),
  )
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

  it('sets the select tool on M', () => {
    const service = setup()
    fireEvent.keyDown(window, { key: 'm' })
    expect(service.getSnapshot().activeTool).toBe('select')
    expect(screen.getByRole('button', { name: 'Select' }).getAttribute('aria-pressed')).toBe('true')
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
    act(() => {
      service.beginStroke({ x: 0, y: 0 })
      service.endStroke()
    })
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

  it('places a floating move before Save reads the document', async () => {
    const service = setup()
    floatToPlace(service)
    const before = service.getSnapshot().document
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(exportDocumentFile).toHaveBeenCalled())
    expect(exportDocumentFile).toHaveBeenLastCalledWith(service.getSnapshot().document)
    expect(service.getSnapshot().document).not.toBe(before)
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

  it('opens the Export dialog from the Export button', () => {
    setup()
    expect(screen.queryByRole('button', { name: 'Export PNG' })).toBeNull()
    expect(screen.queryByLabelText('Scale')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Export' }))
    expect(screen.getByRole('dialog', { name: 'Export PNG' })).toBeTruthy()
  })

  it('places a floating move before the Export dialog reads the document', async () => {
    const service = setup()
    floatToPlace(service)
    const before = service.getSnapshot().document
    fireEvent.click(screen.getByRole('button', { name: 'Export' }))
    const dialog = screen.getByRole('dialog', { name: 'Export PNG' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Export' }))
    await waitFor(() => expect(exportPngFile).toHaveBeenCalled())
    const [exported] = vi.mocked(exportPngFile).mock.lastCall ?? []
    expect(exported).toBe(service.getSnapshot().document)
    expect(exported).not.toBe(before)
  })

  it('returns focus to Export after Cancel', () => {
    setup()
    const exportButton = screen.getByRole('button', { name: 'Export' })
    expect(document.activeElement).toBe(document.body)
    fireEvent.click(exportButton)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(exportButton)
  })

  it('ignores shortcuts while the Export dialog is open', () => {
    const service = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Export' }))
    fireEvent.keyDown(window, { key: 'r' })
    expect(service.getSnapshot().activeTool).toBe('pencil')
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
    act(() => service.setBrushSize(32))
    fireEvent.keyDown(window, { key: ']' })
    expect(service.getSnapshot().brushSize).toBe(32)
  })
})
