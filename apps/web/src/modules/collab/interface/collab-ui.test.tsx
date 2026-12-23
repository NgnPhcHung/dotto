// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { Profiler, StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { APP_MENU_BUTTON_ID } from '../../../shared/app-menu.ts'
import { stubDialog } from '../../../shared/dialog/test-dialog.ts'
import { err, ok } from '../../../shared/result.ts'
import {
  type CollabSession,
  type CollabState,
  DIRECT_LINK_FAILED_MESSAGE,
  HOST_LEFT_MESSAGE,
} from '../application/collab-session.ts'
import type { RoomController, RoomState } from '../application/room-controller.ts'
import { CollabProvider } from './CollabContext.tsx'
import { SessionButton } from './SessionButton.tsx'
import { useCursorMarkers } from './use-cursor-markers.ts'

const ALICE = { slot: 0, name: 'Alice', color: '#e6194b' }
const BOB = { slot: 1, name: 'Bob', color: '#4363d8' }
const BOB2 = { slot: 2, name: 'Bob', color: '#3cb44b' }

const IDLE: CollabState = { phase: 'idle', message: null }
const hosting = (
  over: Partial<Extract<CollabState, { phase: 'hosting' | 'joined' }>> = {},
): CollabState => ({
  phase: 'hosting',
  you: 0,
  peers: [ALICE, BOB],
  connecting: [],
  cursors: [],
  message: null,
  ...over,
})

const fakeSession = (initial: CollabState) => {
  let state = initial
  const listeners = new Set<() => void>()
  const session = {
    subscribe: (l: () => void) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    getSnapshot: () => state,
    start: vi.fn(() => ok(undefined)),
    invite: vi.fn(async () => ok('INVITE-CODE')),
    acceptAnswer: vi.fn(async (_code: string) => ok(undefined)),
    join: vi.fn(async (_code: string) => ok('REPLY-CODE')),
    cancel: vi.fn(),
    end: vi.fn(),
    moveCursor: vi.fn(),
  } satisfies CollabSession
  const set = (next: CollabState): void => {
    state = next
    act(() => {
      for (const l of listeners) l()
    })
  }
  return { session, set }
}

const fakeRoom = (session: CollabSession) => {
  let state: RoomState = { phase: 'off' }
  const listeners = new Set<() => void>()
  const room = {
    subscribe: (l: () => void) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    getSnapshot: () => state,
    host: vi.fn(async () => session.start()),
    join: vi.fn(async (_text: string) => ok(undefined)),
    cancel: vi.fn(),
  } satisfies RoomController
  const setRoom = (next: RoomState): void => {
    state = next
    act(() => {
      for (const l of listeners) l()
    })
  }
  return { room, setRoom }
}

const setup = (initial: CollabState) => {
  const fake = fakeSession(initial)
  const { room, setRoom } = fakeRoom(fake.session)
  const onRender = vi.fn()
  render(
    <CollabProvider session={fake.session} room={room}>
      <Profiler id="button" onRender={onRender}>
        <SessionButton />
      </Profiler>
    </CollabProvider>,
  )
  return { ...fake, room, setRoom, onRender }
}

const open = (): void => {
  fireEvent.click(screen.getByRole('button', { name: /Share|Sharing|Joined|Joining|Connecting/ }))
}

let restore: () => void

beforeEach(() => {
  restore = stubDialog()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  restore()
})

const cancelDialog = (): void => {
  fireEvent(
    screen.getByRole('dialog', { name: 'Draw together' }),
    new Event('cancel', { cancelable: true }),
  )
}

describe('SessionButton', () => {
  it('shows the status and the people count', () => {
    const { set } = setup(hosting())
    expect(screen.getByRole('button', { name: 'Sharing 2/4' })).toBeTruthy()
    set({
      phase: 'joined',
      you: 0,
      peers: [ALICE, BOB, BOB2],
      connecting: [],
      cursors: [],
      message: null,
    })
    expect(screen.getByRole('button', { name: 'Joined 3/4' })).toBeTruthy()
  })

  it('does not re-render on a cursor-only change', () => {
    const { set, onRender } = setup(hosting())
    const before = onRender.mock.calls.length
    set(hosting({ cursors: [{ slot: 1, x: 3, y: 4 }] }))
    set(hosting({ cursors: [{ slot: 1, x: 5, y: 6 }] }))
    expect(onRender.mock.calls.length).toBe(before)
    set(hosting({ peers: [ALICE] }))
    expect(onRender.mock.calls.length).toBeGreaterThan(before)
  })

  it('moves focus into the dialog, closes on Escape and returns focus to the button', () => {
    setup(IDLE)
    const button = screen.getByRole('button', { name: 'Share' })
    button.focus()
    open()
    const dialog = screen.getByRole('dialog', { name: 'Draw together' })
    expect(dialog.contains(document.activeElement)).toBe(true)
    cancelDialog()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(button)
  })

  it('returns focus to the button when the click did not focus it', () => {
    setup(IDLE)
    const button = screen.getByRole('button', { name: 'Share' })
    expect(document.activeElement).toBe(document.body)
    open()
    cancelDialog()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(button)
  })

  it('returns focus to the app menu button when the button cannot take focus', () => {
    const menu = document.createElement('button')
    menu.id = APP_MENU_BUTTON_ID
    document.body.append(menu)
    setup(IDLE)
    const button = screen.getByRole('button', { name: 'Share' })
    button.focus()
    open()
    button.setAttribute('disabled', '')
    cancelDialog()
    expect(document.activeElement).toBe(menu)
    menu.remove()
  })
})

describe('host flow', () => {
  it('start, invite, copy, accept the reply, end', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const { session, set } = setup(IDLE)
    open()

    fireEvent.click(screen.getByRole('button', { name: 'Start sharing' }))
    expect(session.start).toHaveBeenCalledTimes(1)
    set(hosting())

    fireEvent.click(screen.getByRole('button', { name: 'Invite a person' }))
    const invite = await screen.findByLabelText(/Invite code/)
    expect(invite instanceof HTMLTextAreaElement && invite.readOnly).toBe(true)
    expect(invite instanceof HTMLTextAreaElement && invite.value).toBe('INVITE-CODE')

    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy()
    expect(writeText).toHaveBeenCalledWith('INVITE-CODE')

    fireEvent.change(screen.getByLabelText(/Reply code/), { target: { value: ' REPLY ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await vi.waitFor(() => expect(session.acceptAnswer).toHaveBeenCalledWith('REPLY'))

    fireEvent.click(screen.getByRole('button', { name: 'End session' }))
    expect(session.end).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'End session' }))
    expect(session.end).toHaveBeenCalledTimes(1)
  })

  it('lists the guests by name with a swatch, and marks you', () => {
    setup(hosting())
    open()
    const list = screen.getByRole('list', { name: 'People' })
    expect(list.textContent).toContain('Alice (you)')
    expect(list.textContent).toContain('Bob')
  })

  it('a failed copy selects the code for a hand copy', async () => {
    const writeText = vi.fn(() => Promise.reject(new Error('denied')))
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    setup(hosting())
    open()
    fireEvent.click(screen.getByRole('button', { name: 'Invite a person' }))
    await screen.findByLabelText(/Invite code/)
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    expect(await screen.findByText(/Copy failed/)).toBeTruthy()
  })

  it('keeps the copy status mounted and empty until a copy fails', async () => {
    const writeText = vi.fn(() => Promise.reject(new Error('denied')))
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    setup(hosting())
    open()
    fireEvent.click(screen.getByRole('button', { name: 'Invite a person' }))
    await screen.findByLabelText(/Invite code/)
    const status = document.querySelector('.collab-copy-status')
    expect(status?.textContent).toBe('')
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    await screen.findByText(/Copy failed/)
    expect(document.querySelector('.collab-copy-status')).toBe(status)
  })
})

describe('invite across close', () => {
  it('keeps the invite code and the reply field after close and reopen', async () => {
    setup(hosting())
    open()
    fireEvent.click(screen.getByRole('button', { name: 'Invite a person' }))
    await screen.findByLabelText(/Invite code/)
    cancelDialog()
    expect(screen.queryByRole('dialog')).toBeNull()
    open()
    const invite = screen.getByLabelText(/Invite code/)
    expect(invite instanceof HTMLTextAreaElement && invite.value).toBe('INVITE-CODE')
    expect(screen.getByLabelText(/Reply code/)).toBeTruthy()
  })
})

describe('invite reset', () => {
  it('drops the invite when the session leaves hosting, even with the dialog closed', async () => {
    const { set } = setup(hosting())
    open()
    fireEvent.click(screen.getByRole('button', { name: 'Invite a person' }))
    await screen.findByLabelText(/Invite code/)
    cancelDialog()
    set(IDLE)
    set(hosting())
    open()
    expect(screen.queryByLabelText(/Invite code/)).toBeNull()
  })

  it('drops the invite when Connect succeeds', async () => {
    const { session } = setup(hosting())
    open()
    fireEvent.click(screen.getByRole('button', { name: 'Invite a person' }))
    await screen.findByLabelText(/Invite code/)
    fireEvent.change(screen.getByLabelText(/Reply code/), { target: { value: 'R' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await vi.waitFor(() => expect(session.acceptAnswer).toHaveBeenCalled())
    await vi.waitFor(() => expect(screen.queryByLabelText(/Invite code/)).toBeNull())
  })
})

describe('guest flow', () => {
  it('shows the warning before join, then the reply code, and Cancel calls cancel()', async () => {
    const { session, set } = setup(IDLE)
    open()
    expect(
      screen.getByText('Joining replaces your current drawing. Save it first to keep it.'),
    ).toBeTruthy()

    fireEvent.change(screen.getByLabelText(/Room code from the host/), {
      target: { value: 'pd1.abc' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Join' }))
    await vi.waitFor(() => expect(session.join).toHaveBeenCalledWith('pd1.abc'))
    set({ phase: 'waiting', answerCode: 'REPLY-CODE' })

    const reply = screen.getByLabelText(/Reply code/)
    expect(reply instanceof HTMLTextAreaElement && reply.value).toBe('REPLY-CODE')
    expect(screen.getByText(/Waiting for the host/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(session.cancel).toHaveBeenCalledTimes(1)
  })
})

describe('stale reply code', () => {
  it('shows no old code while the new one is being made', async () => {
    const { session, set } = setup(IDLE)
    open()
    const join = async (): Promise<void> => {
      fireEvent.change(screen.getByLabelText(/Room code from the host/), {
        target: { value: 'pd1.abc' },
      })
      fireEvent.click(screen.getByRole('button', { name: 'Join' }))
      await vi.waitFor(() => expect(session.join).toHaveBeenCalled())
    }
    await join()
    set({ phase: 'waiting', answerCode: 'OLD-CODE' })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    set(IDLE)
    await join()
    set({ phase: 'waiting', answerCode: null })
    expect(screen.queryByDisplayValue('OLD-CODE')).toBeNull()
    expect(screen.getByText('Making your reply code…')).toBeTruthy()
  })
})

describe('messages', () => {
  it('shows state.message in the live region', () => {
    setup({ phase: 'idle', message: HOST_LEFT_MESSAGE })
    open()
    expect(screen.getByText(HOST_LEFT_MESSAGE).getAttribute('role')).toBe('status')
  })

  it('shows an acceptAnswer error by the reply field', async () => {
    const { session } = setup(hosting())
    session.acceptAnswer.mockResolvedValueOnce(err('This code is not valid'))
    open()
    fireEvent.click(screen.getByRole('button', { name: 'Invite a person' }))
    await screen.findByLabelText(/Invite code/)
    fireEvent.change(screen.getByLabelText(/Reply code/), { target: { value: 'bad' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    const error = await screen.findByText('This code is not valid')
    const field = screen.getByLabelText(/Reply code/)
    expect(field.parentElement?.contains(error)).toBe(true)
    expect(field.getAttribute('aria-describedby')).toBe(error.id)
    expect(field.getAttribute('aria-invalid')).toBe('true')
  })

  it('shows a join error', async () => {
    const { session } = setup(IDLE)
    session.join.mockResolvedValueOnce(err('This code is not valid'))
    open()
    fireEvent.change(screen.getByLabelText(/Room code from the host/), {
      target: { value: 'bad' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Join' }))
    const error = await screen.findByText('This code is not valid')
    const field = screen.getByLabelText(/Room code from the host/)
    expect(field.parentElement?.contains(error)).toBe(true)
    expect(field.getAttribute('aria-describedby')).toBe(error.id)
    expect(field.getAttribute('aria-invalid')).toBe('true')
  })
})

describe('lock line', () => {
  const LINE = 'Layers, frames, palette, New and Open are locked while sharing.'

  it('shows while hosting and joined, not while idle or waiting', () => {
    const { set } = setup(IDLE)
    open()
    expect(screen.queryByText(LINE)).toBeNull()
    set({ phase: 'waiting', answerCode: 'x' })
    expect(screen.queryByText(LINE)).toBeNull()
    set(hosting())
    expect(screen.getByText(LINE)).toBeTruthy()
    set({
      phase: 'joined',
      you: 0,
      peers: [ALICE, BOB],
      connecting: [],
      cursors: [],
      message: null,
    })
    expect(screen.getByText(LINE)).toBeTruthy()
  })
})

describe('useCursorMarkers', () => {
  it('skips your own slot and unknown slots, and keeps same-name peers distinct', () => {
    const { session } = fakeSession(
      hosting({
        peers: [ALICE, BOB, BOB2],
        cursors: [
          { slot: 0, x: 9, y: 9 },
          { slot: 3, x: 8, y: 8 },
          { slot: 1, x: 1, y: 2 },
          { slot: 2, x: 3, y: 4 },
        ],
      }),
    )
    const { result } = renderHook(() => useCursorMarkers(), {
      wrapper: ({ children }) => (
        <CollabProvider session={session} room={fakeRoom(session).room}>
          {children}
        </CollabProvider>
      ),
    })
    expect(result.current).toEqual([
      { x: 1, y: 2, color: BOB.color, label: 'Bob' },
      { x: 3, y: 4, color: BOB2.color, label: 'Bob' },
    ])
    expect(new Set(result.current.map((m) => `${m.label}:${m.color}`)).size).toBe(2)
  })
})

describe('room code: host', () => {
  it('Start sharing opens a room', () => {
    const { room } = setup(IDLE)
    open()
    fireEvent.click(screen.getByRole('button', { name: 'Start sharing' }))
    expect(room.host).toHaveBeenCalledTimes(1)
  })

  it('shows the room code with a dash, copies it, and hides the invite by hand', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const { setRoom } = setup(hosting())
    setRoom({ phase: 'hosting', code: 'K7Q4PX', message: null })
    open()

    expect(screen.getByText('K7Q-4PX')).toBeTruthy()
    expect(screen.getByText('Waiting for guests…')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Invite a person' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith('K7Q-4PX'))
  })

  it('while the room opens: no invite button yet', () => {
    const { setRoom } = setup(hosting())
    setRoom({ phase: 'hosting', code: null, message: null })
    open()

    expect(screen.getByText('Opening a room…')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Invite a person' })).toBeNull()
  })

  it('when room codes are not available: the message and the invite by hand', () => {
    const { setRoom } = setup(hosting())
    setRoom({ phase: 'hosting', code: null, message: 'Room codes are not available right now.' })
    open()

    expect(screen.getByText('Room codes are not available right now.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Invite a person' })).toBeTruthy()
  })
})

describe('room code: guest', () => {
  it('a short code joins through the room, not by hand', async () => {
    const { session, room } = setup(IDLE)
    open()
    fireEvent.change(screen.getByLabelText(/Room code from the host/), {
      target: { value: 'k7q-4px' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Join' }))

    await vi.waitFor(() => expect(room.join).toHaveBeenCalledWith('k7q-4px'))
    expect(session.join).not.toHaveBeenCalled()
  })

  it('shows a room join error by the field', async () => {
    const { room } = setup(IDLE)
    room.join.mockResolvedValueOnce(err('This room is full.'))
    open()
    fireEvent.change(screen.getByLabelText(/Room code from the host/), {
      target: { value: 'K7Q4PX' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Join' }))

    expect(await screen.findByText('This room is full.')).toBeTruthy()
  })

  it('while knocking: the button says Joining, and Cancel stops the room join', () => {
    const { room, setRoom } = setup(IDLE)
    setRoom({ phase: 'joining', code: 'K7Q4PX' })
    expect(screen.getByRole('button', { name: 'Joining…' })).toBeTruthy()
    open()

    expect(screen.getByText(/Joining room K7Q-4PX/)).toBeTruthy()
    expect(screen.queryByLabelText(/Room code from the host/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(room.cancel).toHaveBeenCalledTimes(1)
  })

  it('connecting through the room: no reply code to copy', () => {
    const { set, setRoom } = setup(IDLE)
    setRoom({ phase: 'connecting' })
    set({ phase: 'waiting', answerCode: 'REPLY-CODE' })
    open()

    expect(screen.getByText('Connecting to the host…')).toBeTruthy()
    expect(screen.queryByDisplayValue('REPLY-CODE')).toBeNull()
  })

  const expectConnectingOnly = (room: { cancel: () => void }): void => {
    expect(screen.getByText('Connecting to the host…')).toBeTruthy()
    expect(screen.queryByLabelText(/Reply code/)).toBeNull()
    expect(screen.queryByText(/paste your reply code/)).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Cancel' })).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(room.cancel).toHaveBeenCalledTimes(1)
  }

  it('answering while still joining: one connecting view, no reply code', () => {
    const { set, room, setRoom } = setup(IDLE)
    setRoom({ phase: 'joining', code: 'K7Q4PX' })
    open()
    set({ phase: 'waiting', answerCode: 'REPLY-CODE' })

    expectConnectingOnly(room)
  })

  it('joining to connecting keeps the same status line', () => {
    const { set, room, setRoom } = setup(IDLE)
    setRoom({ phase: 'joining', code: 'K7Q4PX' })
    open()
    const status = screen.getByText(/Joining room K7Q-4PX/)
    set({ phase: 'waiting', answerCode: 'REPLY-CODE' })
    setRoom({ phase: 'connecting' })

    expect(screen.getByText('Connecting to the host…')).toBe(status)
    expectConnectingOnly(room)
  })

  it('joining by hand still shows the reply code', () => {
    const { set } = setup(IDLE)
    open()
    set({ phase: 'waiting', answerCode: 'REPLY-CODE' })

    expect(screen.getByLabelText(/Reply code/)).toBeTruthy()
    expect(screen.getByText(/paste your reply code/)).toBeTruthy()
  })
})

describe('paste form', () => {
  const roomField = (): HTMLElement => screen.getByLabelText(/Room code from the host/)

  it('has a placeholder example that ends with an ellipsis', () => {
    setup(IDLE)
    open()
    expect(roomField().getAttribute('placeholder')).toBe('e.g. K7Q-4PX…')
  })

  it('submits on Enter in the field', async () => {
    const { room } = setup(IDLE)
    open()
    fireEvent.change(roomField(), { target: { value: 'K7Q4PX' } })
    const form = roomField().closest('form') as HTMLFormElement
    const submitters = form.querySelectorAll('button[type="submit"], input[type="submit"]')
    expect(submitters).toHaveLength(1)
    expect(submitters[0]).toBe(screen.getByRole('button', { name: 'Join' }))
    fireEvent.submit(form)
    await vi.waitFor(() => expect(room.join).toHaveBeenCalledWith('K7Q4PX'))
  })

  it('clears a server error and aria-invalid when the field is edited', async () => {
    const { room } = setup(IDLE)
    room.join.mockResolvedValueOnce(err('This room is full.'))
    open()
    fireEvent.change(roomField(), { target: { value: 'K7Q4PX' } })
    fireEvent.click(screen.getByRole('button', { name: 'Join' }))
    await screen.findByText('This room is full.')
    expect(roomField().getAttribute('aria-invalid')).toBe('true')
    fireEvent.change(roomField(), { target: { value: 'K7Q4P' } })
    expect(screen.queryByText('This room is full.')).toBeNull()
    expect(roomField().getAttribute('aria-invalid')).toBe('false')
  })

  it('keeps the button enabled and shows an error for an empty value', () => {
    const { room } = setup(IDLE)
    open()
    const join = screen.getByRole('button', { name: 'Join' })
    expect(join.getAttribute('aria-disabled')).not.toBe('true')
    expect(join.hasAttribute('disabled')).toBe(false)
    fireEvent.click(join)
    const error = screen.getByText('Enter a code first.')
    expect(roomField().getAttribute('aria-invalid')).toBe('true')
    expect(roomField().getAttribute('aria-describedby')).toBe(error.id)
    expect(document.activeElement).toBe(roomField())
    expect(room.join).not.toHaveBeenCalled()
    fireEvent.change(roomField(), { target: { value: 'K' } })
    expect(screen.queryByText('Enter a code first.')).toBeNull()
  })

  it('shows Joining… while busy and does not submit twice', async () => {
    const { room } = setup(IDLE)
    let finish: (value: ReturnType<typeof ok<undefined>>) => void = () => {}
    room.join.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    open()
    fireEvent.change(roomField(), { target: { value: 'K7Q4PX' } })
    const form = roomField().closest('form') as HTMLFormElement
    fireEvent.submit(form)
    const busy = await screen.findByRole('button', { name: 'Joining…' })
    expect(busy.getAttribute('aria-busy')).toBe('true')
    expect(busy.nextElementSibling?.getAttribute('aria-live')).toBe('polite')
    expect(busy.nextElementSibling?.textContent).toBe('Joining…')
    fireEvent.submit(form)
    fireEvent.click(busy)
    expect(room.join).toHaveBeenCalledTimes(1)
    await act(async () => finish(ok(undefined)))
    const join = screen.getByRole('button', { name: 'Join' })
    expect(join.getAttribute('aria-busy')).toBe('false')
    expect(join.nextElementSibling?.textContent).toBe('')
  })

  it('shows Connecting… while the reply code is accepted', async () => {
    const { session } = setup(hosting())
    let finish: (value: ReturnType<typeof ok<undefined>>) => void = () => {}
    session.acceptAnswer.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    open()
    fireEvent.click(screen.getByRole('button', { name: 'Invite a person' }))
    await screen.findByLabelText(/Invite code/)
    fireEvent.change(screen.getByLabelText(/Reply code/), { target: { value: 'R' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    const busy = await screen.findByRole('button', { name: 'Connecting…' })
    fireEvent.click(busy)
    expect(session.acceptAnswer).toHaveBeenCalledTimes(1)
    await act(async () => finish(ok(undefined)))
  })
})

describe('waiting toilet', () => {
  const toiletBy = (text: string): boolean =>
    screen.getByText(text).querySelector('.toilet') !== null
  const MAKING = 'Making your reply code…'
  const WAITING = 'Waiting for the host to paste your reply code…'

  const submitCode = (): void => {
    fireEvent.change(screen.getByLabelText(/Room code from the host/), {
      target: { value: 'K7Q4PX' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Join' }))
  }

  it('moves from making the reply code to waiting for the host', () => {
    const { set } = setup(IDLE)
    open()
    set({ phase: 'waiting', answerCode: null })
    const header = screen.getByRole('button', { name: 'Joining…' })
    expect(header.querySelector('.toilet')).not.toBeNull()
    expect(toiletBy(MAKING)).toBe(true)
    expect(toiletBy(WAITING)).toBe(false)

    set({ phase: 'waiting', answerCode: 'REPLY-CODE' })
    expect(screen.queryByText(MAKING)).toBeNull()
    expect(toiletBy(WAITING)).toBe(true)
  })

  it('after Cancel the form says Join at once, while the old request is still pending', () => {
    const { room, setRoom } = setup(IDLE)
    room.join.mockImplementationOnce(() => new Promise(() => {}))
    open()
    submitCode()
    setRoom({ phase: 'joining', code: 'K7Q4PX' })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    setRoom({ phase: 'off' })

    const join = screen.getByRole('button', { name: 'Join' })
    expect(join.getAttribute('aria-busy')).toBe('false')
    expect(document.querySelector('.toilet')).toBeNull()
  })

  it('a late result from an older join does not show on the newer one', async () => {
    const { room, setRoom } = setup(IDLE)
    let finishFirst: (value: Awaited<ReturnType<typeof room.join>>) => void = () => {}
    room.join.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishFirst = resolve
        }),
    )
    room.join.mockImplementationOnce(() => new Promise(() => {}))
    open()
    submitCode()
    setRoom({ phase: 'joining', code: 'K7Q4PX' })
    setRoom({ phase: 'off' })
    submitCode()
    await act(async () => finishFirst(err('Joining was cancelled')))

    expect(screen.queryByText('Joining was cancelled')).toBeNull()
    const pending = screen.getByRole('button', { name: 'Joining…' })
    expect(pending.getAttribute('aria-busy')).toBe('true')
    expect(pending.querySelector('.toilet')).not.toBeNull()
  })
})

describe('confirms', () => {
  it('End session asks first, and Cancel keeps the session and returns focus', () => {
    const { session } = setup(hosting())
    open()
    fireEvent.click(screen.getByRole('button', { name: 'End session' }))
    expect(screen.getByRole('group', { name: 'End the session for everyone?' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'End session' }).className).toContain('btn--danger')
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(session.end).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'End session' }))
  })

  it('Leave session asks first, then leaves on confirm', () => {
    const { session } = setup({
      phase: 'joined',
      you: 1,
      peers: [ALICE, BOB],
      connecting: [],
      cursors: [],
      message: null,
    })
    open()
    fireEvent.click(screen.getByRole('button', { name: 'Leave session' }))
    expect(session.end).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(session.end).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Leave session' }))
    const leave = screen.getByRole('button', { name: 'Leave' })
    expect(leave.className).toContain('btn--danger')
    fireEvent.click(leave)
    expect(session.end).toHaveBeenCalledTimes(1)
  })

  it('moves focus to Start sharing when a confirm ends the session', () => {
    const { set } = setup(hosting())
    open()
    fireEvent.click(screen.getByRole('button', { name: 'End session' }))
    fireEvent.click(screen.getByRole('button', { name: 'End session' }))
    set(IDLE)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Start sharing' }))
  })

  it('moves focus to Start sharing when Leave ends the session', () => {
    const { set } = setup({
      phase: 'joined',
      you: 1,
      peers: [ALICE, BOB],
      connecting: [],
      cursors: [],
      message: null,
    })
    open()
    fireEvent.click(screen.getByRole('button', { name: 'Leave session' }))
    fireEvent.click(screen.getByRole('button', { name: 'Leave' }))
    set(IDLE)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Start sharing' }))
  })
})

describe('copy reset', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  const flush = async (): Promise<void> => {
    await act(async () => {
      await Promise.resolve()
    })
  }

  it('goes back to Copy after 2s, announces, and restarts on a new click', async () => {
    vi.useFakeTimers()
    const writeText = vi.fn(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const { setRoom } = setup(hosting())
    setRoom({ phase: 'hosting', code: 'K7Q4PX', message: null })
    open()

    const click = async (): Promise<void> => {
      fireEvent.click(screen.getByRole('button', { name: /^Cop(y|ied)$/ }))
      await flush()
    }
    await click()
    const button = screen.getByRole('button', { name: 'Copied' })
    const region = button.nextElementSibling
    expect(region?.getAttribute('aria-live')).toBe('polite')
    act(() => {
      vi.advanceTimersToNextFrame()
    })
    expect(region?.textContent).toBe('Copied')

    act(() => {
      vi.advanceTimersByTime(1450)
    })
    await click()
    act(() => {
      vi.advanceTimersByTime(1999)
    })
    expect(screen.queryByRole('button', { name: 'Copy' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Copied' })).toBeTruthy()
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(screen.getByRole('button', { name: 'Copy' })).toBeTruthy()
    expect(region?.textContent).toBe('')
  })

  it('clears the timer on unmount', async () => {
    vi.useFakeTimers()
    const writeText = vi.fn(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const { setRoom } = setup(hosting())
    setRoom({ phase: 'hosting', code: 'K7Q4PX', message: null })
    open()
    const before = vi.getTimerCount()
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    await flush()
    expect(vi.getTimerCount()).toBeGreaterThan(before)
    cleanup()
    expect(vi.getTimerCount()).toBe(before)
  })

  it('shows Copied under StrictMode and resets after 2s', async () => {
    vi.useFakeTimers()
    const writeText = vi.fn(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const fake = fakeSession(hosting())
    const { room, setRoom } = fakeRoom(fake.session)
    render(
      <StrictMode>
        <CollabProvider session={fake.session} room={room}>
          <SessionButton />
        </CollabProvider>
      </StrictMode>,
    )
    setRoom({ phase: 'hosting', code: 'K7Q4PX', message: null })
    open()
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    await flush()
    expect(screen.getByRole('button', { name: 'Copied' })).toBeTruthy()
    act(() => {
      vi.advanceTimersByTime(2000)
    })
    expect(screen.getByRole('button', { name: 'Copy' })).toBeTruthy()
  })
})

describe('host connecting', () => {
  const GUEST = { slot: 1, name: 'Guest 1', color: '#4363d8' }

  it('shows the connecting line, hides the invite controls, keeps End session', () => {
    setup(hosting({ peers: [ALICE], connecting: [GUEST] }))
    expect(screen.getByRole('button', { name: 'Connecting…' })).toBeTruthy()
    open()
    const line = screen.getByText('Connecting Guest 1…')
    expect(line.getAttribute('role')).toBe('status')
    expect(line.querySelector('.toilet')).not.toBeNull()
    expect(screen.queryByRole('button', { name: 'Invite a person' })).toBeNull()
    expect(screen.getByRole('button', { name: 'End session' })).toBeTruthy()
  })

  it('shows the normal host panel when nothing is connecting, with the live region mounted empty', () => {
    const { set } = setup(hosting({ connecting: [GUEST] }))
    open()
    const line = screen.getByText('Connecting Guest 1…')

    set(hosting())

    expect(screen.getByRole('button', { name: 'Invite a person' })).toBeTruthy()
    expect(screen.queryByText(/Connecting/)).toBeNull()
    expect(screen.getAllByRole('status')).toContain(line)
    expect(line.textContent).toBe('')
  })

  it('room code: keeps the room code and swaps Waiting for guests for the connecting line', () => {
    const { setRoom, set } = setup(hosting({ peers: [ALICE] }))
    setRoom({ phase: 'hosting', code: 'K7Q4PX', message: null })
    open()
    expect(screen.getByText('Waiting for guests…')).toBeTruthy()

    set(hosting({ peers: [ALICE], connecting: [GUEST] }))

    expect(screen.getByText('K7Q-4PX')).toBeTruthy()
    expect(screen.getByText('Connecting Guest 1…')).toBeTruthy()
    expect(screen.queryByText('Waiting for guests…')).toBeNull()
  })

  it('hides invite and reply fields while connecting, then restores them on failure', async () => {
    const { session, set } = setup(hosting())
    open()
    fireEvent.click(screen.getByRole('button', { name: 'Invite a person' }))
    await screen.findByLabelText(/Invite code/)
    fireEvent.change(screen.getByLabelText(/Reply code/), { target: { value: 'REPLY' } })
    session.acceptAnswer.mockImplementationOnce(async () => {
      set(hosting({ connecting: [GUEST] }))
      return ok(undefined)
    })
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))

    expect(await screen.findByText('Connecting Guest 1…')).toBeTruthy()
    expect(screen.queryByLabelText(/Invite code/)).toBeNull()
    expect(screen.queryByLabelText(/Reply code/)).toBeNull()

    set(hosting({ message: DIRECT_LINK_FAILED_MESSAGE }))
    expect(screen.getByRole('button', { name: 'Invite a person' })).toBeTruthy()
    expect(screen.getByText(DIRECT_LINK_FAILED_MESSAGE)).toBeTruthy()
  })

  it('keeps code fields hidden while a guest is connecting and the reply is still pending', async () => {
    const { session, set } = setup(hosting())
    open()
    fireEvent.click(screen.getByRole('button', { name: 'Invite a person' }))
    await screen.findByLabelText(/Invite code/)
    fireEvent.change(screen.getByLabelText(/Reply code/), { target: { value: 'REPLY' } })
    session.acceptAnswer.mockImplementationOnce(() => new Promise(() => {}))
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    set(hosting({ connecting: [GUEST] }))

    expect(await screen.findByText('Connecting Guest 1…')).toBeTruthy()
    expect(screen.queryByLabelText(/Invite code/)).toBeNull()
    expect(screen.queryByLabelText(/Reply code/)).toBeNull()
  })
})
