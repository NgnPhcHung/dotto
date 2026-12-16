// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { APP_MENU_BUTTON_ID } from '../../../shared/app-menu.ts'
import { createEditorService, EditorProvider } from '../../editor/editor.public.ts'
import { ConnectAiButton } from './ConnectAiButton.tsx'
import { HelpDialog } from './HelpDialog.tsx'

type FakeSocket = {
  onopen: (() => void) | null
  onclose: ((e: { code: number }) => void) | null
  onmessage: ((e: { data: string }) => void) | null
  send: ReturnType<typeof vi.fn>
  close: ReturnType<typeof vi.fn>
}
const sockets: FakeSocket[] = []

class FakeWebSocket {
  onopen = null
  onclose = null
  onerror = null
  onmessage = null
  send = vi.fn()
  close = vi.fn()
  constructor() {
    sockets.push(this)
  }
}

const setup = () => {
  vi.stubGlobal('WebSocket', FakeWebSocket)
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise(() => undefined)),
  )
  const service = createEditorService({
    now: () => new Date('2026-11-28T10:00:00.000Z'),
    newId: () => 'a',
    setTimer: () => 0,
    clearTimer: () => undefined,
  })
  const view = render(
    <EditorProvider service={service}>
      <ConnectAiButton />
    </EditorProvider>,
  )
  return { ...view, service }
}

// The hosted relay is the default; these tests cover the local helper path.
const useLocalHelper = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Help: connect AI' }))
  fireEvent.click(screen.getByRole('checkbox', { name: /Use the local helper app/ }))
}

const openHelp = () => fireEvent.click(screen.getByRole('button', { name: 'Help: connect AI' }))

const isSelected = (name: string): boolean =>
  screen.getByRole('tab', { name }).getAttribute('aria-selected') === 'true'

const isChecked = (name: string): boolean => {
  const radio = screen.getByRole('radio', { name })
  return radio instanceof HTMLInputElement && radio.checked
}

afterEach(() => {
  vi.useRealTimers()
  cleanup()
  localStorage.clear()
  sockets.length = 0
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('ConnectAiButton', () => {
  it('shows the replaced message', () => {
    setup()
    useLocalHelper()
    act(() => screen.getByRole('button', { name: 'Connect AI' }).click())
    act(() => sockets[0]?.onclose?.({ code: 4001 }))
    expect(screen.getByText('Another tab took over the AI connection')).toBeTruthy()
  })

  it('the badge title equals the shown status text', () => {
    setup()
    expect(screen.getByText('Not connected').getAttribute('title')).toBe('Not connected')
    useLocalHelper()
    act(() => screen.getByRole('button', { name: 'Connect AI' }).click())
    act(() => sockets[0]?.onclose?.({ code: 4001 }))
    const text = 'Another tab took over the AI connection'
    expect(screen.getByText(text).getAttribute('title')).toBe(text)
  })

  it('disconnects on unmount', () => {
    const view = setup()
    useLocalHelper()
    act(() => screen.getByRole('button', { name: 'Connect AI' }).click())
    view.unmount()
    expect(sockets[0]?.close).toHaveBeenCalled()
  })

  it('closes help on Escape and returns focus to the ? button', () => {
    setup()
    useLocalHelper()
    const help = screen.getByRole('button', { name: 'Help: connect AI' })
    expect(screen.getByText(/running on port 7357/)).toBeTruthy()
    fireEvent.keyDown(screen.getByText(/running on port/), { key: 'Escape' })
    expect(screen.queryByText(/running on port/)).toBeNull()
    expect(document.activeElement).toBe(help)
  })

  it('help opens a modal dialog with a name, moves focus to Close and locks the page scroll', () => {
    setup()
    const help = screen.getByRole('button', { name: 'Help: connect AI' })
    expect(help.getAttribute('aria-haspopup')).toBe('dialog')
    expect(help.getAttribute('aria-expanded')).toBe('false')

    openHelp()

    const dialog = screen.getByRole('dialog', { name: 'Connect AI help' })
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(dialog.closest('.connect-ai')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }))
    expect(help.getAttribute('aria-expanded')).toBe('true')
    expect(document.body.style.overflow).toBe('hidden')
  })

  it('the Close button closes help, returns focus and unlocks the page scroll', () => {
    setup()
    openHelp()

    fireEvent.click(screen.getByRole('button', { name: 'Close' }))

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Help: connect AI' }))
    expect(document.body.style.overflow).toBe('')
  })

  it('Close moves focus to the app menu button when the ? button cannot take focus', () => {
    const menuButton = document.createElement('button')
    menuButton.id = APP_MENU_BUTTON_ID
    document.body.append(menuButton)
    setup()
    const help = screen.getByRole('button', { name: 'Help: connect AI' })
    openHelp()
    help.setAttribute('disabled', '')
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(document.activeElement).toBe(menuButton)
    menuButton.remove()
  })

  it('a click on the backdrop closes help', () => {
    setup()
    openHelp()
    const backdrop = screen.getByRole('dialog').parentElement as HTMLElement

    fireEvent.pointerDown(backdrop)
    fireEvent.pointerUp(backdrop)

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Help: connect AI' }))
  })

  it('a click inside, or a drag from inside to the backdrop, keeps help open', () => {
    setup()
    openHelp()
    const dialog = screen.getByRole('dialog')
    const backdrop = dialog.parentElement as HTMLElement

    fireEvent.pointerDown(dialog)
    fireEvent.pointerUp(dialog)
    fireEvent.click(dialog)
    fireEvent.pointerDown(dialog)
    fireEvent.pointerUp(backdrop)

    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('keyboard focus on Close shows a Close tooltip with the Esc shortcut', () => {
    setup()
    openHelp()
    const close = screen.getByRole('button', { name: 'Close' })

    act(() => close.blur())
    act(() => close.focus())

    const tip = screen.getByRole('tooltip')
    expect(tip.textContent).toContain('Close')
    expect(tip.textContent).toContain('Esc')
  })

  it('Tab and Shift+Tab stay inside the dialog', () => {
    setup()
    openHelp()
    const close = screen.getByRole('button', { name: 'Close' })
    const blast = screen.getByRole('radio', { name: 'Blast' })

    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(blast)

    fireEvent.keyDown(blast, { key: 'Tab' })
    expect(document.activeElement).toBe(close)
  })

  it('after a click on dialog text moves focus to body, Escape closes help', () => {
    setup()
    openHelp()
    const help = screen.getByRole('button', { name: 'Help: connect AI' })
    const text = screen.getByText(/Keep the link private/)

    const isDefaultKept = fireEvent.mouseDown(text)
    fireEvent.click(text)
    act(() => screen.getByRole('button', { name: 'Close' }).blur())
    expect(document.activeElement).toBe(document.body)
    fireEvent.keyDown(document, { key: 'Escape' })

    expect(isDefaultKept).toBe(true)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(help)
  })

  it('with focus on body, Tab moves to the first dialog item and Shift+Tab to the last', () => {
    setup()
    openHelp()
    const close = screen.getByRole('button', { name: 'Close' })

    act(() => close.blur())
    expect(fireEvent.keyDown(document.body, { key: 'Tab' })).toBe(false)
    expect(document.activeElement).toBe(close)

    act(() => close.blur())
    expect(fireEvent.keyDown(document.body, { key: 'Tab', shiftKey: true })).toBe(false)
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Blast' }))
  })

  it('Escape with the Close tooltip open closes help and the tooltip', () => {
    setup()
    openHelp()
    const close = screen.getByRole('button', { name: 'Close' })
    act(() => close.blur())
    act(() => close.focus())
    expect(screen.getByRole('tooltip')).toBeTruthy()

    fireEvent.keyDown(close, { key: 'Escape' })

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('HelpDialog calls onClose once per Escape', () => {
    const onClose = vi.fn()
    render(
      <HelpDialog title="Help" onClose={onClose}>
        <p>text</p>
      </HelpDialog>,
    )

    fireEvent.keyDown(screen.getByRole('button', { name: 'Close' }), { key: 'Escape' })

    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('relay mode by default: Connect AI polls the relay and shows the connector link to copy', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    setup()

    act(() => screen.getByRole('button', { name: 'Connect AI' }).click())
    const link = screen.getByText(/^http.*\/api\/mcp\/[0-9a-f]{32}$/).textContent ?? ''
    fireEvent.click(screen.getByRole('button', { name: 'Copy link' }))

    expect(screen.getByText('Waiting for AI')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Disconnect AI' })).toBeTruthy()
    expect(link).toBe(
      `${window.location.origin}/api/mcp/${localStorage.getItem('dotto.relay-token')}`,
    )
    expect(fetch).toHaveBeenCalledWith(
      expect.stringMatching(/^\/api\/relay\/poll\?token=/),
      expect.anything(),
    )
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy()
    expect(writeText).toHaveBeenCalledWith(link)
  })

  it('Use with: Claude app tab by default, with the connector steps', () => {
    setup()
    openHelp()

    expect(screen.getByRole('tablist', { name: 'Use with' })).toBeTruthy()
    expect(isSelected('Claude app')).toBe(true)
    expect(isSelected('Claude Code')).toBe(false)
    const panel = screen.getByRole('tabpanel', { name: 'Claude app' })
    expect(screen.getByRole('tab', { name: 'Claude app' }).getAttribute('aria-controls')).toBe(
      panel.id,
    )
    expect(screen.getByText(/after you click Connect AI/)).toBeTruthy()
    expect(
      within(panel).getByText(/Open Customize > Connectors > \+ Add > Add custom connector/),
    ).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Copy command' })).toBeNull()
  })

  it('Use with tabs: arrows and Home/End move and select, only the selected tab is in the Tab order', () => {
    setup()
    openHelp()
    const app = screen.getByRole('tab', { name: 'Claude app' })
    const code = screen.getByRole('tab', { name: 'Claude Code' })

    fireEvent.keyDown(app, { key: 'ArrowRight' })
    expect(isSelected('Claude Code')).toBe(true)
    expect(document.activeElement).toBe(code)
    expect(code.tabIndex).toBe(0)
    expect(app.tabIndex).toBe(-1)
    expect(screen.getByRole('tabpanel', { name: 'Claude Code' })).toBeTruthy()
    expect(screen.queryByRole('tabpanel', { name: 'Claude app' })).toBeNull()

    fireEvent.keyDown(code, { key: 'Home' })
    expect(isSelected('Claude app')).toBe(true)
    expect(document.activeElement).toBe(app)

    fireEvent.keyDown(app, { key: 'ArrowLeft' })
    expect(isSelected('Claude Code')).toBe(true)

    fireEvent.keyDown(code, { key: 'ArrowRight' })
    expect(isSelected('Claude app')).toBe(true)

    fireEvent.keyDown(app, { key: 'End' })
    expect(isSelected('Claude Code')).toBe(true)
  })

  it('Use with Claude Code: shows the command with the link and copies it', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    setup()
    openHelp()
    const link = `${window.location.origin}/api/mcp/${localStorage.getItem('dotto.relay-token')}`
    const command = `claude mcp add --transport http --scope user dotto ${link}`

    fireEvent.click(screen.getByRole('tab', { name: 'Claude Code' }))
    fireEvent.click(screen.getByRole('button', { name: 'Copy command' }))

    expect(
      within(screen.getByRole('tabpanel', { name: 'Claude Code' })).getByText(command),
    ).toBeTruthy()
    expect(screen.queryByRole('tabpanel', { name: 'Claude app' })).toBeNull()
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy()
    expect(writeText).toHaveBeenCalledWith(command)
  })

  it('Use with Claude Code: a failed copy asks to copy the command by hand', async () => {
    const writeText = vi.fn(() => Promise.reject(new Error('denied')))
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    setup()
    openHelp()

    fireEvent.click(screen.getByRole('tab', { name: 'Claude Code' }))
    fireEvent.click(screen.getByRole('button', { name: 'Copy command' }))

    expect(
      await screen.findByRole('button', { name: 'Copy failed. Select the command and copy it.' }),
    ).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeTruthy()
  })

  it('the local helper checkbox says it is the advanced choice', () => {
    setup()
    openHelp()

    expect(
      screen.getByRole('checkbox', { name: 'Use the local helper app instead (advanced)' }),
    ).toBeTruthy()
  })

  it('AI drawing: Blast by default', () => {
    setup()
    openHelp()

    expect(screen.getByRole('group', { name: 'AI drawing' })).toBeTruthy()
    expect(isChecked('Blast')).toBe(true)
    expect(isChecked('Realtime')).toBe(false)
  })

  it('AI drawing: an unknown stored value shows Blast', () => {
    localStorage.setItem('dotto.ai-draw-mode', 'REALTIME')
    setup()
    openHelp()

    expect(isChecked('Blast')).toBe(true)
    expect(isChecked('Realtime')).toBe(false)
  })

  it('AI drawing: the choice is kept after a remount', () => {
    setup()
    openHelp()
    fireEvent.click(screen.getByRole('radio', { name: 'Realtime' }))
    cleanup()

    setup()
    openHelp()

    expect(localStorage.getItem('dotto.ai-draw-mode')).toBe('realtime')
    expect(isChecked('Realtime')).toBe(true)
  })

  it('AI drawing: storage that throws shows Blast and switching still works', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage blocked')
    })
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage blocked')
    })
    setup()
    openHelp()
    const isBlastFirst = isChecked('Blast')

    fireEvent.click(screen.getByRole('radio', { name: 'Realtime' }))

    expect(isBlastFirst).toBe(true)
    expect(isChecked('Realtime')).toBe(true)
    expect(setItem).toHaveBeenCalledWith('dotto.ai-draw-mode', 'realtime')
  })

  it('AI drawing: switching the mode does not reconnect the bridge', () => {
    setup()
    useLocalHelper()
    act(() => screen.getByRole('button', { name: 'Connect AI' }).click())

    fireEvent.click(screen.getByRole('radio', { name: 'Realtime' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Blast' }))

    expect(sockets).toHaveLength(1)
    expect(sockets[0]?.close).not.toHaveBeenCalled()
  })

  it.each([
    { drawMode: 'Blast', isRevealed: false },
    { drawMode: 'Realtime', isRevealed: true },
  ])(
    'AI drawing $drawMode: a bridge apply_ops is revealed: $isRevealed',
    ({ drawMode, isRevealed }) => {
      const { service } = setup()
      useLocalHelper()
      act(() => screen.getByRole('button', { name: 'Connect AI' }).click())
      fireEvent.click(screen.getByRole('radio', { name: drawMode }))
      const ops = [{ op: 'pixels', layer: 'a', color: '#ff0000', points: [{ x: 1, y: 1 }] }]

      act(() =>
        sockets[0]?.onmessage?.({
          data: JSON.stringify({ id: 'r1', tool: 'apply_ops', args: { ops } }),
        }),
      )

      expect(service.getSnapshot().revision).toBe(1)
      expect(service.getSnapshot().reveal !== undefined).toBe(isRevealed)
    },
  )
})

// -- AI new_document confirm --

/** Local helper connected and help closed, so the confirm is the only dialog. */
const connectLocalHelper = (): FakeSocket => {
  useLocalHelper()
  act(() => screen.getByRole('button', { name: 'Connect AI' }).click())
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  const socket = sockets[0]
  if (!socket) throw new Error('no socket was created')
  act(() => socket.onopen?.())

  return socket
}

const askNewDocument = (socket: FakeSocket, id: string): void =>
  act(() =>
    socket.onmessage?.({
      data: JSON.stringify({ id, tool: 'new_document', args: { width: 16, height: 4 } }),
    }),
  )

const repliesOf = (socket: FakeSocket): Array<unknown> =>
  socket.send.mock.calls.map(([text]) => JSON.parse(String(text)))

const confirmDialog = (): HTMLElement =>
  screen.getByRole('alertdialog', { name: 'New drawing from AI' })

const refusal = (id: string, message: string): unknown => ({
  id,
  ok: false,
  errors: [{ path: '', message }],
})

const CANCEL_MESSAGE = 'The user did not allow the new drawing. Nothing changed.'

describe('ConnectAiButton: AI new_document confirm', () => {
  it('shows the asked size, says the drawing will be replaced and focuses Cancel', () => {
    setup()
    const socket = connectLocalHelper()

    askNewDocument(socket, 'n1')

    const dialog = confirmDialog()
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(within(dialog).getByText(/16 × 4 pixels/)).toBeTruthy()
    expect(within(dialog).getByText(/current drawing will be replaced/)).toBeTruthy()
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(repliesOf(socket)).toEqual([])
  })

  it('Replace: creates the drawing with the asked size and answers ok', async () => {
    const { service } = setup()
    const socket = connectLocalHelper()
    askNewDocument(socket, 'n1')

    fireEvent.click(screen.getByRole('button', { name: 'Replace' }))

    await vi.waitFor(() =>
      expect(repliesOf(socket)).toEqual([{ id: 'n1', ok: true, result: null }]),
    )
    expect(service.getDocumentInfo()).toMatchObject({ width: 16, height: 4 })
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('Cancel: keeps the drawing, answers an error and gives focus back', async () => {
    const { service } = setup()
    const socket = connectLocalHelper()
    const before = service.getDocumentInfo().width
    const focused = document.activeElement
    askNewDocument(socket, 'n1')

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    await vi.waitFor(() => expect(repliesOf(socket)).toEqual([refusal('n1', CANCEL_MESSAGE)]))
    expect(service.getDocumentInfo().width).toBe(before)
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(document.activeElement).toBe(focused)
  })

  it('Cancel: moves focus to the app menu button when the focused button cannot take focus', async () => {
    const menuButton = document.createElement('button')
    menuButton.id = APP_MENU_BUTTON_ID
    document.body.append(menuButton)
    setup()
    const socket = connectLocalHelper()
    const help = screen.getByRole('button', { name: 'Help: connect AI' })
    help.focus()
    askNewDocument(socket, 'n1')
    help.setAttribute('disabled', '')

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    await vi.waitFor(() => expect(repliesOf(socket)).toEqual([refusal('n1', CANCEL_MESSAGE)]))
    expect(document.activeElement).toBe(menuButton)
    menuButton.remove()
  })

  it('Escape: cancels and does not reach the page shortcuts', async () => {
    setup()
    const socket = connectLocalHelper()
    const onPageKey = vi.fn()
    window.addEventListener('keydown', onPageKey)
    askNewDocument(socket, 'n1')

    fireEvent.keyDown(screen.getByRole('button', { name: 'Cancel' }), { key: 'Escape' })
    window.removeEventListener('keydown', onPageKey)

    await vi.waitFor(() => expect(repliesOf(socket)).toEqual([refusal('n1', CANCEL_MESSAGE)]))
    expect(onPageKey).not.toHaveBeenCalled()
  })

  it('Escape works with the dialog element focused', async () => {
    setup()
    const socket = connectLocalHelper()
    askNewDocument(socket, 'n1')
    const dialog = screen.getByRole('alertdialog')
    dialog.focus()
    expect(document.activeElement).toBe(dialog)

    fireEvent.keyDown(dialog, { key: 'Escape' })

    await vi.waitFor(() => expect(repliesOf(socket)).toEqual([refusal('n1', CANCEL_MESSAGE)]))
  })

  it('Shift+Tab and Tab from the dialog element land on Replace and Cancel', () => {
    setup()
    const socket = connectLocalHelper()
    askNewDocument(socket, 'n1')
    const dialog = screen.getByRole('alertdialog')

    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true })
    const afterShiftTab = document.activeElement
    fireEvent.keyDown(dialog, { key: 'Tab' })

    expect(afterShiftTab).toBe(screen.getByRole('button', { name: 'Replace' }))
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }))
  })

  it('Tab and Shift+Tab stay on the two buttons', () => {
    setup()
    const socket = connectLocalHelper()
    askNewDocument(socket, 'n1')
    const cancel = screen.getByRole('button', { name: 'Cancel' })
    const replace = screen.getByRole('button', { name: 'Replace' })

    fireEvent.keyDown(cancel, { key: 'Tab', shiftKey: true })
    const afterShiftTab = document.activeElement
    fireEvent.keyDown(replace, { key: 'Tab' })

    expect(afterShiftTab).toBe(replace)
    expect(document.activeElement).toBe(cancel)
  })

  it('no answer in 15 seconds: closes itself, answers an error and keeps the drawing', async () => {
    const { service } = setup()
    const socket = connectLocalHelper()
    const before = service.getDocumentInfo().width
    vi.useFakeTimers()
    askNewDocument(socket, 'n1')

    act(() => vi.advanceTimersByTime(14_999))
    const isOpenBefore = screen.queryByRole('alertdialog') !== null
    act(() => vi.advanceTimersByTime(1))
    vi.useRealTimers()

    expect(isOpenBefore).toBe(true)
    expect(screen.queryByRole('alertdialog')).toBeNull()
    await vi.waitFor(() =>
      expect(repliesOf(socket)).toEqual([
        refusal('n1', 'The user did not answer in time. Nothing changed.'),
      ]),
    )
    expect(service.getDocumentInfo().width).toBe(before)
  })

  it('Disconnect AI: closes the dialog and sends nothing on the closed socket', async () => {
    const { service } = setup()
    const socket = connectLocalHelper()
    const before = service.getDocumentInfo().width
    askNewDocument(socket, 'n1')

    act(() => screen.getByRole('button', { name: 'Disconnect AI' }).click())
    await act(async () => undefined)

    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(repliesOf(socket)).toEqual([])
    expect(service.getDocumentInfo().width).toBe(before)
  })

  it('the connection drops: closes the dialog', () => {
    setup()
    const socket = connectLocalHelper()
    askNewDocument(socket, 'n1')

    act(() => socket.onclose?.({ code: 1006 }))

    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('a second new_document while one is open: answers busy and keeps the first open', async () => {
    setup()
    const socket = connectLocalHelper()
    askNewDocument(socket, 'n1')

    askNewDocument(socket, 'n2')

    await vi.waitFor(() =>
      expect(repliesOf(socket)).toEqual([
        refusal('n2', 'Another new_document call is still waiting for the user. Nothing changed.'),
      ]),
    )
    expect(confirmDialog()).toBeTruthy()
  })
})
