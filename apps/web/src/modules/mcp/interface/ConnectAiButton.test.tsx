// @vitest-environment jsdom
import { Blob as NodeBlob } from 'node:buffer'
import {
  act,
  cleanup,
  fireEvent,
  type RenderOptions,
  render,
  screen,
  within,
} from '@testing-library/react'
import { createRef, type RefObject } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { APP_MENU_BUTTON_ID } from '../../../shared/app-menu.ts'
import { installAwayTitle } from '../../../shared/away-title.ts'
import { stubDialog } from '../../../shared/dialog/test-dialog.ts'
import { ok } from '../../../shared/result.ts'
import {
  CollabProvider,
  type CollabSession,
  type CollabState,
  type RoomController,
  type RoomState,
} from '../../collab/collab.public.ts'
import { toDocumentV2 } from '../../document/document.public.ts'
import { createEditorService, EditorProvider } from '../../editor/editor.public.ts'
import type { ViewControls } from '../mcp.public.ts'
import { ConnectAiButton } from './ConnectAiButton.tsx'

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

const COLLAB_IDLE: CollabState = { phase: 'idle', message: null }
const ROOM_OFF: RoomState = { phase: 'off' }

/** Draw together frozen in one state; the spies show which control the AI reached. */
const fakeCollab = (roomState: RoomState = ROOM_OFF, collabState: CollabState = COLLAB_IDLE) => {
  const session = {
    subscribe: () => () => undefined,
    getSnapshot: () => collabState,
    start: vi.fn(() => ok(undefined)),
    invite: vi.fn(async () => ok('INVITE-CODE')),
    acceptAnswer: vi.fn(async (_code: string) => ok(undefined)),
    join: vi.fn(async (_code: string) => ok('REPLY-CODE')),
    cancel: vi.fn(),
    end: vi.fn(),
    moveCursor: vi.fn(),
  } satisfies CollabSession
  const room = {
    subscribe: () => () => undefined,
    getSnapshot: () => roomState,
    host: vi.fn(async () => ok(undefined)),
    join: vi.fn(async (_code: string) => ok(undefined)),
    cancel: vi.fn(),
  } satisfies RoomController

  return { session, room }
}

const setup = (
  viewRef?: RefObject<ViewControls | null>,
  collab: ReturnType<typeof fakeCollab> = fakeCollab(),
  renderOptions: RenderOptions = {},
) => {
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
      <CollabProvider session={collab.session} room={collab.room}>
        <ConnectAiButton viewRef={viewRef} />
      </CollabProvider>
    </EditorProvider>,
    renderOptions,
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

let restore: () => void
const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard')

const stubClipboard = (writeText: () => Promise<void>): void => {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
}

beforeEach(() => {
  restore = stubDialog()
})

afterEach(() => {
  vi.useRealTimers()
  cleanup()
  localStorage.clear()
  sessionStorage.clear()
  sockets.length = 0
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  if (clipboardDescriptor) Object.defineProperty(navigator, 'clipboard', clipboardDescriptor)
  else Reflect.deleteProperty(navigator, 'clipboard')
  restore()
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

  it.each([
    { text: 'Waiting for AI', chooseBridge: () => undefined },
    { text: 'Connecting…', chooseBridge: useLocalHelper },
  ])('$text shows the toilet in place of the dot', ({ text, chooseBridge }) => {
    setup()
    const badge = screen.getByText('Not connected')
    const shown = () => [badge.querySelector('.toilet'), badge.querySelector('.connect-ai__dot')]
    expect(shown()).toEqual([null, expect.anything()])
    chooseBridge()

    act(() => screen.getByRole('button', { name: 'Connect AI' }).click())

    expect(badge.textContent).toBe(text)
    expect(badge.getAttribute('title')).toBe(text)
    expect(shown()).toEqual([expect.anything(), null])
    expect(badge.querySelector('.toilet')?.getAttribute('aria-hidden')).toBe('true')

    act(() => screen.getByRole('button', { name: 'Disconnect AI' }).click())

    expect(shown()).toEqual([null, expect.anything()])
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
    const help = screen.getByRole('button', { name: 'Help: connect AI' })
    help.focus()
    useLocalHelper()
    expect(screen.getByText(/running on port 7357/)).toBeTruthy()
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }))
    expect(screen.queryByText(/running on port/)).toBeNull()
    expect(document.activeElement).toBe(help)
  })

  it('returns focus to the ? button when the click did not focus it', () => {
    setup()
    const help = screen.getByRole('button', { name: 'Help: connect AI' })
    expect(document.activeElement).toBe(document.body)
    openHelp()
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(help)
  })

  it('returns focus to Connect AI when it opened the help and the click did not focus it', () => {
    setup()
    const connect = screen.getByRole('button', { name: 'Connect AI' })
    expect(document.activeElement).toBe(document.body)
    fireEvent.click(connect)
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Disconnect AI' }))
  })

  it('help opens a modal dialog with a name, moves focus to Close and locks the page scroll', () => {
    setup()
    const help = screen.getByRole('button', { name: 'Help: connect AI' })
    help.focus()
    expect(help.getAttribute('aria-haspopup')).toBe('dialog')
    expect(help.getAttribute('aria-expanded')).toBe('false')

    openHelp()

    const dialog = screen.getByRole('dialog', { name: 'Connect AI help' })
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(dialog.closest('.connect-ai')).toBeNull()
    expect(dialog.hasAttribute('open')).toBe(true)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }))
    expect(help.getAttribute('aria-expanded')).toBe('true')
    expect(document.body.style.overflow).toBe('hidden')
  })

  it('the Close button closes help, returns focus and unlocks the page scroll', () => {
    setup()
    const help = screen.getByRole('button', { name: 'Help: connect AI' })
    help.focus()
    openHelp()

    fireEvent.click(screen.getByRole('button', { name: 'Close' }))

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(help)
    expect(document.body.style.overflow).toBe('')
  })

  it('Close moves focus to the app menu button when the ? button cannot take focus', () => {
    const menuButton = document.createElement('button')
    menuButton.id = APP_MENU_BUTTON_ID
    document.body.append(menuButton)
    setup()
    const help = screen.getByRole('button', { name: 'Help: connect AI' })
    help.focus()
    openHelp()
    help.setAttribute('disabled', '')
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(document.activeElement).toBe(menuButton)
    menuButton.remove()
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

  it('Escape closes help', () => {
    setup()
    openHelp()

    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }))

    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('relay mode by default: Connect AI polls the relay and shows the connector link to copy', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    stubClipboard(writeText)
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
    stubClipboard(writeText)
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

  it('the copy button goes back to its label after 2 seconds and announces the result', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    stubClipboard(writeText)
    setup()
    openHelp()
    vi.useFakeTimers()
    const live = (): string =>
      [...document.querySelectorAll('[aria-live="polite"]')].map((el) => el.textContent).join('|')

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Copy link' })))
    act(() => vi.advanceTimersByTime(50))
    const afterCopy = live()
    act(() => vi.advanceTimersByTime(1949))
    const isStillCopied = screen.queryByRole('button', { name: 'Copied' }) !== null
    act(() => vi.advanceTimersByTime(1))

    expect(afterCopy).toContain('Copied')
    expect(isStillCopied).toBe(true)
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeTruthy()
    expect(live()).not.toContain('Copied')
  })

  it('a second copy within 2 seconds is announced again', async () => {
    stubClipboard(vi.fn(() => Promise.resolve()))
    setup()
    openHelp()
    vi.useFakeTimers()
    const region = (): Element => {
      const found = document.querySelector('.sr-only')
      if (!found) throw new Error('no live region')
      return found
    }

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Copy link' })))
    act(() => vi.advanceTimersByTime(50))
    const first = region().textContent
    act(() => vi.advanceTimersByTime(500))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Copied' })))
    const right = region().textContent
    act(() => vi.advanceTimersByTime(50))

    expect(first).toBe('Copied')
    expect(right).toBe('')
    expect(region().textContent).toBe('Copied')
  })

  it('a second click restarts the 2 second timer', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    stubClipboard(writeText)
    setup()
    openHelp()
    vi.useFakeTimers()

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Copy link' })))
    act(() => vi.advanceTimersByTime(1500))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Copied' })))
    act(() => vi.advanceTimersByTime(1500))
    const isStillCopied = screen.queryByRole('button', { name: 'Copied' }) !== null
    act(() => vi.advanceTimersByTime(500))

    expect(isStillCopied).toBe(true)
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeTruthy()
  })

  it('a failed copy is announced and resets after 2 seconds', async () => {
    const writeText = vi.fn(() => Promise.reject(new Error('denied')))
    stubClipboard(writeText)
    setup()
    openHelp()
    vi.useFakeTimers()

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Copy link' })))
    act(() => vi.advanceTimersByTime(50))
    const text = 'Copy failed. Select the link and copy it.'
    const announced = screen
      .getAllByText(text)
      .some((el) => el.getAttribute('aria-live') === 'polite')
    act(() => vi.advanceTimersByTime(1950))

    expect(announced).toBe(true)
    expect(screen.queryByText(text)).toBeNull()
  })

  it('closing help while the copy timer runs leaves no timer', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    stubClipboard(writeText)
    setup()
    openHelp()
    vi.useFakeTimers()

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Copy link' })))
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    // Returning focus to the ? button makes jsdom queue a one-shot task; it is not a copy timer.
    act(() => vi.advanceTimersByTime(0))
    expect(vi.getTimerCount()).toBe(0)
  })

  it('Use with Claude Code: a failed copy asks to copy the command by hand', async () => {
    const writeText = vi.fn(() => Promise.reject(new Error('denied')))
    stubClipboard(writeText)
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

  it('AI drawing: storage that throws shows Blast, and switching, Connect and Disconnect still work', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage blocked')
    })
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage blocked')
    })
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('storage blocked')
    })
    setup()
    openHelp()
    const isBlastFirst = isChecked('Blast')

    fireEvent.click(screen.getByRole('radio', { name: 'Realtime' }))
    const isRealtimeChecked = isChecked('Realtime')
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    const toggleLink = (): void => {
      act(() => screen.getByRole('button', { name: 'Connect AI' }).click())
      fireEvent.click(screen.getByRole('button', { name: 'Close' }))
      act(() => screen.getByRole('button', { name: 'Disconnect AI' }).click())
    }

    expect(toggleLink).not.toThrow()
    expect(isBlastFirst).toBe(true)
    expect(isRealtimeChecked).toBe(true)
    expect(setItem).toHaveBeenCalledWith('dotto.ai-draw-mode', 'realtime')
    expect(setItem).toHaveBeenCalledWith('dotto.ai-link', 'relay')
    expect(removeItem).toHaveBeenCalledWith('dotto.ai-link')
    expect(screen.getByRole('button', { name: 'Connect AI' })).toBeTruthy()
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

  it('switching from Realtime to Blast finishes the drawing at once', () => {
    const { service } = setup()
    act(() => screen.getByRole('button', { name: 'Connect AI' }).click())
    fireEvent.click(screen.getByRole('radio', { name: 'Realtime' }))
    const { revision } = service.getSnapshot()

    fireEvent.click(screen.getByRole('radio', { name: 'Blast' }))

    expect(service.getSnapshot()).toMatchObject({ revision: revision + 1, dirty: 'all' })
  })
})

// -- AI new_document confirm --

const FREEDOM_KEY = 'dotto.ai-freedom'
const askMeFirst = (): void => localStorage.setItem(FREEDOM_KEY, 'ask')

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

const CANCEL_MESSAGE = 'The user did not allow it. Nothing changed.'

describe('ConnectAiButton: AI new_document confirm', () => {
  beforeEach(askMeFirst)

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
    const opener = screen.getByRole('button', { name: 'Disconnect AI' })
    opener.focus()
    askNewDocument(socket, 'n1')

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    await vi.waitFor(() => expect(repliesOf(socket)).toEqual([refusal('n1', CANCEL_MESSAGE)]))
    expect(service.getDocumentInfo().width).toBe(before)
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(document.activeElement).toBe(opener)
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

  it('Escape: cancels', async () => {
    setup()
    const socket = connectLocalHelper()
    askNewDocument(socket, 'n1')

    fireEvent(confirmDialog(), new Event('cancel', { cancelable: true }))

    await vi.waitFor(() => expect(repliesOf(socket)).toEqual([refusal('n1', CANCEL_MESSAGE)]))
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('has no Close button and a backdrop press does not cancel', () => {
    setup()
    const socket = connectLocalHelper()
    askNewDocument(socket, 'n1')
    const dialog = confirmDialog()

    fireEvent.pointerDown(dialog)
    fireEvent.pointerUp(dialog)

    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull()
    expect(confirmDialog()).toBeTruthy()
  })

  it('Replace is a danger button', () => {
    setup()
    const socket = connectLocalHelper()
    askNewDocument(socket, 'n1')

    expect(screen.getByRole('button', { name: 'Replace' }).className).toContain('btn--danger')
  })

  it('opened from the help dialog, it opens after it so it shows above it', () => {
    setup()
    const socket = connectLocalHelper()
    openHelp()
    askNewDocument(socket, 'n1')

    const dialogs = [...document.body.querySelectorAll('dialog')]

    expect(dialogs.map((el) => el.getAttribute('role'))).toEqual([null, 'alertdialog'])
    expect(dialogs.every((el) => el.hasAttribute('open'))).toBe(true)
  })

  it('no answer in 45 seconds: closes itself, answers an error and keeps the drawing', async () => {
    const { service } = setup()
    const socket = connectLocalHelper()
    const before = service.getDocumentInfo().width
    const opener = screen.getByRole('button', { name: 'Disconnect AI' })
    opener.focus()
    vi.useFakeTimers()
    askNewDocument(socket, 'n1')

    act(() => vi.advanceTimersByTime(44_999))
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
    expect(document.activeElement).toBe(opener)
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
        refusal('n2', 'Another call is still waiting for the user to confirm. Nothing changed.'),
      ]),
    )
    expect(confirmDialog()).toBeTruthy()
  })

  it('clear_palette while new_document waits: answers busy, keeps the palette and the open dialog', async () => {
    const { service } = setup()
    const socket = connectLocalHelper()
    askNewDocument(socket, 'n1')

    act(() => socket.onmessage?.({ data: JSON.stringify({ id: 'c1', tool: 'clear_palette' }) }))

    await vi.waitFor(() =>
      expect(repliesOf(socket)).toEqual([
        refusal('c1', 'Another call is still waiting for the user to confirm. Nothing changed.'),
      ]),
    )
    expect(confirmDialog()).toBeTruthy()
    expect(service.getDocumentInfo().palette).toHaveLength(8)
  })
})

// -- AI view tools --

const askZoom = (socket: FakeSocket): Promise<void> =>
  act(async () => {
    socket.onmessage?.({ data: JSON.stringify({ id: 'z1', tool: 'set_zoom', args: { zoom: 4 } }) })
  })

describe('ConnectAiButton: AI view tools', () => {
  it('set_zoom: reaches the canvas view that is on screen when the call comes', async () => {
    const viewRef = createRef<ViewControls>()
    setup(viewRef)
    const socket = connectLocalHelper()
    const setZoom = vi.fn()
    // Filled after the bridge connects, as CanvasView does after its own mount.
    viewRef.current = { zoom: () => 4, setZoom, panBy: vi.fn(), reset: vi.fn() }

    await askZoom(socket)

    expect(setZoom).toHaveBeenCalledWith(4)
    expect(repliesOf(socket)).toEqual([{ id: 'z1', ok: true, result: { zoom: 4 } }])
  })

  it('set_zoom with no canvas view: answers that the canvas is not on screen', async () => {
    setup()
    const socket = connectLocalHelper()

    await askZoom(socket)

    expect(repliesOf(socket)).toEqual([
      refusal('z1', 'The canvas is not on screen. Keep the Dotto tab open.'),
    ])
  })
})

// -- AI Draw together --

const askTool = (socket: FakeSocket, tool: string, args?: object): Promise<void> =>
  act(async () => {
    socket.onmessage?.({ data: JSON.stringify({ id: 's1', tool, args }) })
  })

const HOSTING: CollabState = {
  phase: 'hosting',
  you: 0,
  peers: [],
  connecting: [],
  cursors: [],
  message: null,
}

describe('ConnectAiButton: AI Draw together', () => {
  it.each([
    ['no room', ROOM_OFF, COLLAB_IDLE, { phase: 'off', roomCode: null, message: null }],
    [
      'a hosted room with a code',
      { phase: 'hosting', code: 'K7Q4PX', message: null },
      HOSTING,
      { phase: 'hosting', roomCode: 'K7Q4PX', message: null },
    ],
    [
      'a hosted room that was lost',
      { phase: 'hosting', code: null, message: 'Sharing is not available, try again' },
      HOSTING,
      { phase: 'hosting', roomCode: null, message: 'Sharing is not available, try again' },
    ],
    [
      'a room that opens',
      { phase: 'opening' },
      COLLAB_IDLE,
      { phase: 'hosting', roomCode: null, message: null },
    ],
    [
      'a room that could not open',
      { phase: 'failed', message: 'Sharing is not available, try again' },
      COLLAB_IDLE,
      { phase: 'off', roomCode: null, message: null },
    ],
    [
      'a room that is joining',
      { phase: 'joining', code: 'K7Q4PX' },
      COLLAB_IDLE,
      { phase: 'joining', roomCode: null, message: null },
    ],
    [
      'a joined session',
      ROOM_OFF,
      { ...HOSTING, phase: 'joined' },
      { phase: 'joined', roomCode: null, message: null },
    ],
  ] as const)(
    'get_document_info with %s: reports the session',
    async (_name, room, state, info) => {
      setup(undefined, fakeCollab(room, state))
      const socket = connectLocalHelper()

      await askTool(socket, 'get_document_info')

      expect(repliesOf(socket)).toEqual([
        { id: 's1', ok: true, result: expect.objectContaining({ session: info }) },
      ])
    },
  )

  it('end_session while joining a room: cancels the join, not the session', async () => {
    const collab = fakeCollab({ phase: 'joining', code: 'K7Q4PX' })
    setup(undefined, collab)
    const socket = connectLocalHelper()

    await askTool(socket, 'end_session')

    expect(collab.room.cancel).toHaveBeenCalledOnce()
    expect(collab.session.end).not.toHaveBeenCalled()
  })

  it('end_session while the room opens: cancels the opening', async () => {
    const collab = fakeCollab({ phase: 'opening' })
    setup(undefined, collab)
    const socket = connectLocalHelper()

    await askTool(socket, 'end_session')

    expect(collab.room.cancel).toHaveBeenCalledOnce()
    expect(collab.session.end).not.toHaveBeenCalled()
  })

  it('end_session while hosting: ends the session', async () => {
    const collab = fakeCollab({ phase: 'hosting', code: 'K7Q4PX', message: null }, HOSTING)
    setup(undefined, collab)
    const socket = connectLocalHelper()

    await askTool(socket, 'end_session')

    expect(collab.session.end).toHaveBeenCalledOnce()
    expect(collab.room.cancel).not.toHaveBeenCalled()
  })
})

// -- Link comes back by itself --

const LINK_KEY = 'dotto.ai-link'
const RELAY_TOKEN = '0123456789abcdef0123456789abcdef'
const DROPPED = 1006

const relayPolls = (): Array<RequestInit | undefined> =>
  vi
    .mocked(fetch)
    .mock.calls.filter(([url]) => String(url).startsWith('/api/relay/poll'))
    .map(([, init]) => init)

const clickConnect = (): void =>
  act(() => screen.getByRole('button', { name: 'Connect AI' }).click())

const clickDisconnect = (): void =>
  act(() => screen.getByRole('button', { name: 'Disconnect AI' }).click())

describe('ConnectAiButton: the AI link comes back by itself', () => {
  it.each([
    { mode: 'relay', chooseBridge: () => undefined },
    { mode: 'local', chooseBridge: useLocalHelper },
  ])('Connect AI in $mode mode: keeps the mode for this tab', ({ mode, chooseBridge }) => {
    setup()
    chooseBridge()

    clickConnect()

    expect(sessionStorage.getItem(LINK_KEY)).toBe(mode)
  })

  it('a reload after Connect AI (relay), under StrictMode: one poll loop starts by itself with the same token and no help', () => {
    localStorage.setItem('dotto.relay-token', RELAY_TOKEN)
    const first = setup()
    clickConnect()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    first.unmount()

    setup(undefined, fakeCollab(), { reactStrictMode: true })

    const livePolls = relayPolls().filter((init) => init?.signal?.aborted === false)
    expect(livePolls).toHaveLength(1)
    expect(fetch).toHaveBeenCalledWith(`/api/relay/poll?token=${RELAY_TOKEN}`, expect.anything())
    expect(screen.getByText('Waiting for AI')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Disconnect AI' })).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(sessionStorage.getItem(LINK_KEY)).toBe('relay')
  })

  it('a reload after Connect AI (local helper): opens the socket by itself in local mode', () => {
    sessionStorage.setItem(LINK_KEY, 'local')
    setup()

    act(() => sockets[0]?.onopen?.())

    expect(sockets).toHaveLength(1)
    expect(fetch).not.toHaveBeenCalled()
    expect(screen.getByText('AI connected')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
    openHelp()
    expect(screen.getByRole('checkbox', { name: /Use the local helper app/ })).toHaveProperty(
      'checked',
      true,
    )
  })

  it('a reload where the link cannot connect: shows the normal not-connected state', () => {
    sessionStorage.setItem(LINK_KEY, 'local')
    setup()

    act(() => sockets[0]?.onclose?.({ code: DROPPED }))

    expect(screen.getByText('Not connected')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Connect AI' })).toBeTruthy()
  })

  it('a new tab: does not start the link', () => {
    setup()

    expect(fetch).not.toHaveBeenCalled()
    expect(sockets).toHaveLength(0)
    expect(screen.getByText('Not connected')).toBeTruthy()
  })

  it('a reload after Disconnect AI: does not start the link', () => {
    const first = setup()
    clickConnect()
    clickDisconnect()
    first.unmount()

    setup()

    expect(sessionStorage.getItem(LINK_KEY)).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
    expect(screen.getByText('Not connected')).toBeTruthy()
  })

  it('a replaced tab: forgets the link, so a reload does not start it', () => {
    const first = setup()
    useLocalHelper()
    clickConnect()
    act(() => sockets[0]?.onopen?.())

    act(() => sockets[0]?.onclose?.({ code: 4001 }))
    first.unmount()
    setup()

    expect(sessionStorage.getItem(LINK_KEY)).toBeNull()
    expect(sockets).toHaveLength(1)
  })

  it('a mode change: forgets the link, so a reload starts it in neither mode', () => {
    const first = setup()
    clickConnect()

    fireEvent.click(screen.getByRole('checkbox', { name: /Use the local helper app/ }))
    first.unmount()
    setup()

    expect(sessionStorage.getItem(LINK_KEY)).toBeNull()
    expect(relayPolls()).toHaveLength(0)
    expect(sockets).toHaveLength(0)
  })

  it('local helper drop with a confirm open: the confirm closes as cancelled and a new socket opens after 1 s', async () => {
    askMeFirst()
    const { service } = setup()
    const socket = connectLocalHelper()
    const before = service.getDocumentInfo().width
    vi.useFakeTimers()
    askNewDocument(socket, 'n1')

    act(() => socket.onclose?.({ code: DROPPED }))

    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(screen.getByText('Connecting…')).toBeTruthy()
    act(() => vi.advanceTimersByTime(999))
    expect(sockets).toHaveLength(1)
    act(() => vi.advanceTimersByTime(1))
    const next = sockets[1]
    if (!next) throw new Error('no new socket was created')
    act(() => next.onopen?.())
    await askTool(next, 'get_document_info')

    expect(screen.getByText('AI connected')).toBeTruthy()
    expect(repliesOf(socket)).toEqual([])
    expect(repliesOf(next)).toEqual([{ id: 's1', ok: true, result: expect.anything() }])
    expect(service.getDocumentInfo().width).toBe(before)
  })

  it('Disconnect AI while it waits to reconnect: stops reconnecting', () => {
    setup()
    const socket = connectLocalHelper()
    vi.useFakeTimers()
    act(() => socket.onclose?.({ code: DROPPED }))

    clickDisconnect()
    act(() => vi.advanceTimersByTime(60_000))

    expect(sockets).toHaveLength(1)
    expect(screen.getByText('Not connected')).toBeTruthy()
    expect(sessionStorage.getItem(LINK_KEY)).toBeNull()
  })

  it('unmount while it waits to reconnect: no socket opens after it', () => {
    const view = setup()
    const socket = connectLocalHelper()
    vi.useFakeTimers()
    act(() => socket.onclose?.({ code: DROPPED }))

    view.unmount()
    vi.advanceTimersByTime(60_000)

    expect(sockets).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('relay connected: a failed poll does not close a waiting confirm, and Replace still posts the reply', async () => {
    askMeFirst()
    setup()
    const replies: Array<unknown> = []
    const polls = [
      Response.json({ id: 'i1', tool: 'get_document_info' }),
      Response.json({ id: 'n1', tool: 'new_document', args: { width: 16, height: 4 } }),
      new Response('down', { status: 500 }),
    ]
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init: RequestInit) => {
        if (url.startsWith('/api/relay/reply')) {
          replies.push(JSON.parse(String(init.body)))

          return Promise.resolve(new Response(null, { status: 200 }))
        }

        return polls.shift() ?? new Promise(() => undefined)
      }),
    )
    clickConnect()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    await screen.findByRole('alertdialog', { name: 'New drawing from AI' })
    await vi.waitFor(() => expect(relayPolls()).toHaveLength(3))
    await act(async () => undefined)

    expect(confirmDialog()).toBeTruthy()
    expect(screen.getByText('Waiting for AI')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }))

    await vi.waitFor(() => expect(replies).toHaveLength(2))
    expect(replies[1]).toEqual({ id: 'n1', ok: true, result: null })
    expect(await screen.findByText('AI connected')).toBeTruthy()
  })
})

// -- AI freedom --

type FreedomCase = {
  readonly tool: string
  readonly args: (service: ReturnType<typeof setup>['service']) => Promise<object | undefined>
  readonly result: unknown
  readonly expectRan: (
    service: ReturnType<typeof setup>['service'],
    collab: ReturnType<typeof fakeCollab>,
  ) => void
}

const FREEDOM_CASES: ReadonlyArray<FreedomCase> = [
  {
    tool: 'new_document',
    args: async () => ({ width: 16, height: 4 }),
    result: null,
    expectRan: (service) =>
      expect(service.getDocumentInfo()).toMatchObject({ width: 16, height: 4 }),
  },
  {
    tool: 'open_document',
    args: async (service) => {
      // jsdom's Blob has no stream(), which the file decoder reads.
      vi.stubGlobal('Blob', NodeBlob)
      service.newDocument(12, 5)
      const document = JSON.stringify(await toDocumentV2(service.getSnapshot().document))
      service.newDocument(8, 8)

      return { document }
    },
    result: null,
    expectRan: (service) =>
      expect(service.getDocumentInfo()).toMatchObject({ width: 12, height: 5 }),
  },
  {
    tool: 'clear_palette',
    args: async () => undefined,
    result: null,
    expectRan: (service) => expect(service.getSnapshot().document.palette).toEqual([]),
  },
  {
    tool: 'start_session',
    args: async () => undefined,
    result: expect.objectContaining({ note: expect.any(String) }),
    expectRan: (_service, collab) => expect(collab.room.host).toHaveBeenCalledOnce(),
  },
  {
    tool: 'join_session',
    args: async () => ({ code: 'ABC123' }),
    result: expect.objectContaining({ phase: 'joining' }),
    expectRan: (_service, collab) => expect(collab.room.join).toHaveBeenCalledOnce(),
  },
]

const chooseInHelp = (choice: string): void => {
  openHelp()
  fireEvent.click(screen.getByRole('radio', { name: choice }))
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
}

describe('ConnectAiButton: AI freedom', () => {
  it.each([
    { saved: null, label: 'never chosen' },
    { saved: 'always', label: 'unknown' },
  ])('AI decides is selected when the choice is $label', ({ saved }) => {
    if (saved !== null) localStorage.setItem(FREEDOM_KEY, saved)
    setup()
    openHelp()

    expect(isChecked('AI decides')).toBe(true)
    expect(isChecked('Ask me first')).toBe(false)
  })

  it('the choice is kept after a reload', () => {
    const first = setup()
    chooseInHelp('Ask me first')
    first.unmount()

    setup()
    openHelp()

    expect(isChecked('Ask me first')).toBe(true)
  })

  it('blocked storage: AI decides is selected and a change still works', () => {
    const blocked = (): never => {
      throw new Error('blocked')
    }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked)
    setup()
    const socket = connectLocalHelper()
    openHelp()
    expect(isChecked('AI decides')).toBe(true)

    fireEvent.click(screen.getByRole('radio', { name: 'Ask me first' }))
    expect(isChecked('Ask me first')).toBe(true)
    askNewDocument(socket, 'n1')

    expect(confirmDialog()).toBeTruthy()
  })

  it.each([
    { link: 'hosted link', chooseLink: openHelp, linkWarnings: 1 },
    { link: 'local helper', chooseLink: useLocalHelper, linkWarnings: 0 },
  ])(
    '$link: a named group with a description of the five actions',
    ({ chooseLink, linkWarnings }) => {
      setup()
      chooseLink()

      const group = screen.getByRole('group', { name: 'AI freedom' })
      const help = document.getElementById(group.getAttribute('aria-describedby') ?? '')

      expect(within(group).getAllByRole('radio')).toHaveLength(2)
      expect(help?.textContent).toContain(
        'new canvas, open a drawing, clear the palette, start a Draw together room, join a room',
      )
      expect(help?.textContent).toContain(
        'Anyone with the room code can see and change the drawing.',
      )
      expect(help?.textContent).toContain(
        'Joining a room replaces your drawing for good: undo cannot bring it back.',
      )
      expect(
        screen.queryAllByText(
          'Keep the link private: anyone who has it can draw on this page. With "AI decides", they can also do the five actions listed under AI freedom without your OK.',
        ),
      ).toHaveLength(linkWarnings)
    },
  )

  it.each(FREEDOM_CASES)(
    'AI decides: $tool runs at once, also in a hidden tab',
    async ({ tool, args, result, expectRan }) => {
      const collab = fakeCollab()
      const { service } = setup(undefined, collab)
      const socket = connectLocalHelper()
      const toolArgs = await args(service)
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
      const uninstall = installAwayTitle()
      const title = document.title

      await askTool(socket, tool, toolArgs)

      await vi.waitFor(() => expect(repliesOf(socket)).toEqual([{ id: 's1', ok: true, result }]))
      expect(screen.queryByRole('alertdialog')).toBeNull()
      expect(document.title).toBe(title)
      expectRan(service, collab)
      uninstall()
    },
  )

  it('AI decides: undo brings the old drawing back after new_document', async () => {
    const { service } = setup()
    const socket = connectLocalHelper()
    const before = service.getDocumentInfo()

    await askTool(socket, 'new_document', { width: 16, height: 4 })
    act(() => service.undo())

    expect(service.getDocumentInfo()).toMatchObject({
      width: before.width,
      height: before.height,
    })
  })

  it('a changed choice is used by the next call, on the same socket', async () => {
    setup()
    const socket = connectLocalHelper()

    chooseInHelp('Ask me first')
    askNewDocument(socket, 'n1')

    expect(confirmDialog()).toBeTruthy()
    expect(sockets).toHaveLength(1)
    expect(socket.close).not.toHaveBeenCalled()
  })

  it.each([
    { button: 'Replace', reply: { id: 'n1', ok: true, result: null } },
    { button: 'Cancel', reply: refusal('n1', CANCEL_MESSAGE) },
  ])(
    'a dialog that is open when the choice changes waits for $button',
    async ({ button, reply }) => {
      askMeFirst()
      setup()
      const socket = connectLocalHelper()
      askNewDocument(socket, 'n1')

      chooseInHelp('AI decides')
      expect(confirmDialog()).toBeTruthy()
      expect(repliesOf(socket)).toEqual([])
      fireEvent.click(screen.getByRole('button', { name: button }))

      await vi.waitFor(() => expect(repliesOf(socket)).toEqual([reply]))
    },
  )
})
