// @vitest-environment jsdom
import 'vitest-canvas-mock'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { expect, it, vi } from 'vitest'
import { App, formatZoom } from './App.tsx'
import { restoreEditor } from './main.tsx'
import {
  CollabProvider,
  type CollabSession,
  type CollabState,
  type RoomController,
  type RoomState,
} from './modules/collab/collab.public.ts'
import { createEditorService } from './modules/editor/editor.public.ts'
import { EditorProvider } from './modules/editor/interface/EditorContext.tsx'
import { stubDialog } from './shared/dialog/test-dialog.ts'
import { ok } from './shared/result.ts'

// App re-renders its non-memo children, so a render of this stub means App rendered.
const appRenders = vi.hoisted(() => ({ count: 0 }))
vi.mock('./modules/changelog/interface/WhatsNewButton.tsx', () => ({
  WhatsNewButton: () => {
    appRenders.count += 1
    return null
  },
}))

vi.stubGlobal(
  'ResizeObserver',
  class {
    observe(): void {}
    disconnect(): void {}
  },
)

Element.prototype.scrollIntoView = vi.fn()

const IDLE: CollabState = { phase: 'idle', message: null }

const fakeSession = (): { session: CollabSession; set: (next: CollabState) => void } => {
  let state: CollabState = IDLE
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

const ROOM_OFF: RoomState = { phase: 'off' }

const fakeRoom = (session: CollabSession): RoomController => ({
  subscribe: () => () => {},
  getSnapshot: () => ROOM_OFF,
  host: async () => session.start(),
  join: async () => ok(undefined),
  cancel: () => {},
})

const Providers = ({
  service,
  session = fakeSession().session,
  children,
}: {
  service: ReturnType<typeof createEditorService>
  session?: CollabSession
  children: ReactNode
}) => (
  <EditorProvider service={service}>
    <CollabProvider session={session} room={fakeRoom(session)}>
      {children}
    </CollabProvider>
  </EditorProvider>
)

const createService = () => {
  let nextId = 0
  return createEditorService({
    now: () => new Date('2026-11-28T10:00:00.000Z'),
    newId: () => `layer${++nextId}`,
    setTimer: () => 0,
    clearTimer: () => undefined,
  })
}

it('App: renders the tools, document, canvas, palette, layers, timeline and AI connection regions', () => {
  render(
    <Providers service={createService()}>
      <App startupWarning={null} />
    </Providers>,
  )

  for (const label of [
    'Tools',
    'Document',
    'Canvas',
    'Color',
    'Layers',
    'Timeline',
    'AI connection',
  ]) {
    expect(screen.getByLabelText(label)).toBeTruthy()
  }
})

it('App: puts the Color panel in its own column, before the tools and outside the Layers aside', () => {
  render(
    <Providers service={createService()}>
      <App startupWarning={null} />
    </Providers>,
  )

  const color = screen.getByLabelText('Color')
  const layersAside = screen.getByLabelText('Layers').closest('aside')
  const tools = screen.getByLabelText('Tools')

  expect(layersAside).not.toBeNull()
  expect(layersAside?.contains(color)).toBe(false)
  expect(color.compareDocumentPosition(tools) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
})

it('App: the status bar links to the GitHub repo in a new tab', () => {
  render(
    <Providers service={createService()}>
      <App startupWarning={null} />
    </Providers>,
  )
  const link = screen.getByRole('link', { name: 'Star on GitHub (opens in a new tab)' })
  expect(link.getAttribute('href')).toBe('https://github.com/NgnPhcHung/dotto')
  expect(link.getAttribute('target')).toBe('_blank')
  expect(link.getAttribute('rel')).toBe('noopener')
})

// -- App menu --

const renderApp = (): HTMLElement => {
  render(
    <Providers service={createService()}>
      <App startupWarning={null} />
    </Providers>,
  )
  return screen.getByRole('button', { name: 'Menu' })
}

it('App menu: starts closed and opens on a click of the menu button', () => {
  const menuButton = renderApp()

  expect(menuButton.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(menuButton)

  expect(menuButton.getAttribute('aria-expanded')).toBe('true')
  expect(menuButton.getAttribute('aria-controls')).toBe(menuButton.closest('header')?.id)
})

it('App menu: Escape closes it and puts focus back on the menu button', () => {
  const menuButton = renderApp()
  fireEvent.click(menuButton)
  screen.getByRole('button', { name: 'Open' }).focus()

  fireEvent.keyDown(document.activeElement ?? document, { key: 'Escape' })

  expect(menuButton.getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(menuButton)
})

it('App menu: a click on an item in the menu closes it', () => {
  const menuButton = renderApp()
  fireEvent.click(menuButton)

  fireEvent.click(screen.getByRole('button', { name: 'Open' }))

  expect(menuButton.getAttribute('aria-expanded')).toBe('false')
})

it('App menu: a second click on the menu button closes it', () => {
  const menuButton = renderApp()
  fireEvent.click(menuButton)

  fireEvent.click(menuButton)

  expect(menuButton.getAttribute('aria-expanded')).toBe('false')
})

it('App menu: a click on the scrim outside the header closes it', () => {
  const menuButton = renderApp()
  fireEvent.click(menuButton)

  fireEvent.click(document.querySelector('.app__menu-scrim') ?? document)

  expect(menuButton.getAttribute('aria-expanded')).toBe('false')
})

it('App menu: the scrim exists only while the menu is open', () => {
  const menuButton = renderApp()
  expect(document.querySelector('.app__menu-scrim')).toBeNull()

  fireEvent.click(menuButton)
  expect(document.querySelector('.app__menu-scrim')).not.toBeNull()

  fireEvent.click(menuButton)
  expect(document.querySelector('.app__menu-scrim')).toBeNull()
})

it('App menu: after a click on an item that opens no dialog, focus goes to the menu button', () => {
  const menuButton = renderApp()
  fireEvent.click(menuButton)
  const save = screen.getByRole('button', { name: 'Save' })
  act(() => save.focus())

  fireEvent.click(save)

  expect(document.activeElement).toBe(menuButton)
})

it('App menu: focus moving out of the header closes it', () => {
  const menuButton = renderApp()
  fireEvent.click(menuButton)

  act(() => screen.getByRole('button', { name: 'Pencil' }).focus())

  expect(menuButton.getAttribute('aria-expanded')).toBe('false')
})

it('App menu: the Export item closes it and leaves the focus in the dialog it opened', () => {
  const restoreDialog = stubDialog()
  try {
    const menuButton = renderApp()
    fireEvent.click(menuButton)

    const exportButton = screen.getByRole('button', { name: 'Export' })
    act(() => exportButton.focus())
    fireEvent.click(exportButton)

    const dialog = screen.getByRole('dialog', { name: 'Export PNG' })
    expect(menuButton.getAttribute('aria-expanded')).toBe('false')
    expect(dialog.contains(document.activeElement)).toBe(true)
  } finally {
    cleanup()
    restoreDialog()
  }
})

// -- Panel sheets --

const renderSheets = (): { colors: HTMLElement; layers: HTMLElement } => {
  renderApp()
  return {
    colors: screen.getByRole('button', { name: 'Color panel' }),
    layers: screen.getByRole('button', { name: 'Layers panel' }),
  }
}

const scrim = (): Element => document.querySelector('.app__sheet-scrim') ?? document.body

it('App sheets: each button toggles aria-expanded and controls its panel', () => {
  const { colors, layers } = renderSheets()
  expect(colors.getAttribute('aria-expanded')).toBe('false')
  expect(layers.getAttribute('aria-expanded')).toBe('false')

  fireEvent.click(colors)

  expect(colors.getAttribute('aria-expanded')).toBe('true')
  expect(colors.getAttribute('aria-controls')).toBe(
    screen.getByLabelText('Color').parentElement?.id,
  )
  expect(layers.getAttribute('aria-controls')).toBe(
    screen.getByLabelText('Layers').closest('aside')?.id,
  )
  fireEvent.click(colors)
  expect(colors.getAttribute('aria-expanded')).toBe('false')
})

it('App sheets: only one sheet is open at a time', () => {
  const { colors, layers } = renderSheets()
  fireEvent.click(colors)

  fireEvent.click(layers)

  expect(colors.getAttribute('aria-expanded')).toBe('false')
  expect(layers.getAttribute('aria-expanded')).toBe('true')
})

it('App sheets: opening moves focus to the sheet and the scrim shows only while open', () => {
  const { colors } = renderSheets()
  expect(document.querySelector('.app__sheet-scrim')).toBeNull()

  fireEvent.click(colors)

  expect(document.activeElement?.id).toBe(colors.getAttribute('aria-controls'))
  expect(document.querySelector('.app__sheet-scrim')).not.toBeNull()
})

it('App sheets: Escape closes the sheet and puts focus back on its button', () => {
  const { layers } = renderSheets()
  fireEvent.click(layers)

  fireEvent.keyDown(document.activeElement ?? document, { key: 'Escape' })

  expect(layers.getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(layers)
})

it('App sheets: a click on the scrim closes the sheet and puts focus back on its button', () => {
  const { colors } = renderSheets()
  fireEvent.click(colors)

  fireEvent.click(scrim())

  expect(colors.getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(colors)
})

it('App sheets: focus leaving the sheet closes it', () => {
  const { colors } = renderSheets()
  fireEvent.click(colors)

  act(() => screen.getByRole('button', { name: 'Pencil' }).focus())

  expect(colors.getAttribute('aria-expanded')).toBe('false')
})

it('App sheets: a click inside the sheet keeps it open', () => {
  const { colors } = renderSheets()
  fireEvent.click(colors)
  const clear = screen.getByRole('button', { name: 'Clear' })
  act(() => clear.focus())

  fireEvent.click(clear)

  expect(colors.getAttribute('aria-expanded')).toBe('true')
})

it('App sheets: Escape on an inner confirm leaves the sheet open', () => {
  const { colors } = renderSheets()
  fireEvent.click(colors)
  fireEvent.click(screen.getByRole('button', { name: 'Clear' }))

  fireEvent.keyDown(document.activeElement ?? document, { key: 'Escape' })

  expect(screen.queryByRole('group', { name: /Clear palette/ })).toBeNull()
  expect(colors.getAttribute('aria-expanded')).toBe('true')
})

it('App sheets: the Color button swatch shows the active color and follows a change', () => {
  const service = createService()
  render(
    <Providers service={service}>
      <App startupWarning={null} />
    </Providers>,
  )
  const swatch = (): HTMLElement | null =>
    screen.getByRole('button', { name: 'Color panel' }).querySelector('.app__sheet-swatch')
  const before = swatch()?.style.background

  act(() => service.setActiveColor('#00ff00ff'))

  expect(swatch()?.style.background).not.toBe(before)
  expect(swatch()?.style.background).toContain('0, 255, 0')

  act(() => service.setActiveColor('#00ff0080'))

  expect(swatch()?.style.background).toContain('linear-gradient')
})

// -- Tools sheet --

const toolButton = (): HTMLElement => screen.getByRole('button', { name: 'Tools panel' })

it('App tools sheet: the button toggles aria-expanded and controls the tools sheet', () => {
  renderApp()
  expect(toolButton().getAttribute('aria-expanded')).toBe('false')
  expect(toolButton().getAttribute('aria-controls')).toBe(
    screen.getByLabelText('Tools').parentElement?.id,
  )

  fireEvent.click(toolButton())

  expect(toolButton().getAttribute('aria-expanded')).toBe('true')
})

it('App tools sheet: picking a tool sets it, closes the sheet and focuses the button', () => {
  const service = createService()
  render(
    <Providers service={service}>
      <App startupWarning={null} />
    </Providers>,
  )
  fireEvent.click(toolButton())
  const eraser = screen.getByRole('button', { name: 'Eraser' })
  act(() => eraser.focus())

  fireEvent.click(eraser)

  expect(service.getSnapshot().activeTool).toBe('eraser')
  expect(toolButton().getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(toolButton())
})

it('App tools sheet: Escape closes it', () => {
  renderApp()
  fireEvent.click(toolButton())

  fireEvent.keyDown(document.activeElement ?? document, { key: 'Escape' })

  expect(toolButton().getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(toolButton())
})

it('App tools sheet: opening Color closes it', () => {
  renderApp()
  fireEvent.click(toolButton())

  fireEvent.click(screen.getByRole('button', { name: 'Color panel' }))

  expect(toolButton().getAttribute('aria-expanded')).toBe('false')
})

it('App tools sheet: the button shows the active tool icon and follows a change', () => {
  const service = createService()
  render(
    <Providers service={service}>
      <App startupWarning={null} />
    </Providers>,
  )
  expect(toolButton().innerHTML).toBe(screen.getByRole('button', { name: 'Pencil' }).innerHTML)

  act(() => service.setActiveTool('eraser'))

  expect(toolButton().innerHTML).toBe(screen.getByRole('button', { name: 'Eraser' }).innerHTML)
})

it('App: shows the Share button in the header', () => {
  renderApp()

  expect(screen.getByRole('banner').contains(screen.getByRole('button', { name: 'Share' }))).toBe(
    true,
  )
})

const ALICE = { slot: 0, name: 'Alice', color: '#e6194b' }
const BOB = { slot: 1, name: 'Bob', color: '#4363d8' }
const hostingWith = (cursors: { slot: number; x: number; y: number }[]): CollabState => ({
  phase: 'hosting',
  you: 0,
  peers: [ALICE, BOB],
  connecting: [],
  cursors,
  message: null,
})

it('App: a cursor change does not re-render App', () => {
  const { session, set } = fakeSession()
  set(hostingWith([]))
  render(
    <Providers service={createService()} session={session}>
      <App startupWarning={null} />
    </Providers>,
  )
  const before = appRenders.count

  set(hostingWith([{ slot: 1, x: 3, y: 4 }]))

  expect(appRenders.count).toBe(before)
})

it('App: the canvas gets the cursor markers of the other peers', () => {
  const { session, set } = fakeSession()
  const { container } = render(
    <Providers service={createService()} session={session}>
      <App startupWarning={null} />
    </Providers>,
  )

  set(hostingWith([{ slot: 1, x: 3, y: 4 }]))

  expect(container.querySelector('.canvas-markers')?.children.length).toBe(1)
})

it('formatZoom: shows zoom below 1 as a fraction', () => {
  expect(formatZoom(0.25)).toBe('1/4×')
  expect(formatZoom(2)).toBe('2×')
})

it('App: shows the startup warning as an alert until it is dismissed', () => {
  render(
    <Providers service={createService()}>
      <App startupWarning="Autosave is not available" />
    </Providers>,
  )

  expect(screen.getByRole('alert').textContent).toContain('Autosave is not available')
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss warning' }))

  expect(screen.queryByRole('alert')).toBeNull()
})

it('App: tells the user what to do when autosave fails', async () => {
  const service = createEditorService({
    now: () => new Date('2026-11-28T10:00:00.000Z'),
    newId: () => 'layer1',
    store: {
      save: async () => Promise.reject(new Error('x')),
      load: async () => ({ status: 'empty' }),
    },
    setTimer: (fn) => setTimeout(fn, 0),
    clearTimer: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
  })
  render(
    <Providers service={service}>
      <App startupWarning={null} />
    </Providers>,
  )
  act(() => service.addPaletteColor('#111111'))

  expect(await screen.findByText('Autosave failed. Use Save to keep a copy.')).not.toBeNull()
})

it('restoreEditor: a rejecting load never lets autosave write to the store', async () => {
  vi.useFakeTimers()
  const store = {
    load: vi.fn().mockRejectedValue(new Error('boom')),
    save: vi.fn().mockResolvedValue(undefined),
  }
  let nextId = 0

  const { service, startupWarning } = await restoreEditor(store, {
    now: () => new Date('2026-11-28T10:00:00.000Z'),
    newId: () => `layer${++nextId}`,
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (handle) => {
      if (typeof handle === 'number') clearTimeout(handle)
    },
  })
  service.applyOps(
    [
      {
        op: 'pixels',
        layer: service.getSnapshot().activeLayerId,
        color: '#ff0000ff',
        points: [{ x: 1, y: 1 }],
      },
    ],
    'user',
  )
  await vi.advanceTimersByTimeAsync(10_000)
  vi.useRealTimers()

  expect(startupWarning).toBe('Autosave is not available')
  expect(store.save).not.toHaveBeenCalled()
})

it('restoreEditor: a corrupt load keeps the store, so an edit is autosaved', async () => {
  vi.useFakeTimers()
  const store = {
    load: vi.fn().mockResolvedValue({ status: 'corrupt', message: 'bad' }),
    save: vi.fn().mockResolvedValue(undefined),
  }
  let nextId = 0

  const { service, startupWarning } = await restoreEditor(store, {
    now: () => new Date('2026-11-28T10:00:00.000Z'),
    newId: () => `layer${++nextId}`,
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (handle) => {
      if (typeof handle === 'number') clearTimeout(handle)
    },
  })
  service.applyOps(
    [
      {
        op: 'pixels',
        layer: service.getSnapshot().activeLayerId,
        color: '#ff0000ff',
        points: [{ x: 1, y: 1 }],
      },
    ],
    'user',
  )
  await vi.advanceTimersByTimeAsync(10_000)
  vi.useRealTimers()

  expect(startupWarning).toContain('could not be restored')
  expect(store.save).toHaveBeenCalled()
})

// -- AI view tools --

type FakeSocket = {
  onopen: (() => void) | null
  onmessage: ((e: { data: string }) => void) | null
  send: ReturnType<typeof vi.fn>
}

it('App: an AI set_zoom reaches the canvas through the one view ref, so the AI is not told the canvas is gone', async () => {
  const sockets: FakeSocket[] = []
  const realWebSocket = globalThis.WebSocket
  vi.stubGlobal(
    'WebSocket',
    class {
      onopen = null
      onclose = null
      onerror = null
      onmessage = null
      send = vi.fn()
      close = vi.fn()
      constructor() {
        sockets.push(this)
      }
    },
  )
  const restoreDialog = stubDialog()
  try {
    render(
      <Providers service={createService()}>
        <App startupWarning={null} />
      </Providers>,
    )
    // The local helper uses a WebSocket, which is simpler to fake than the relay long poll.
    fireEvent.click(screen.getByRole('button', { name: 'Help: connect AI' }))
    fireEvent.click(screen.getByRole('checkbox', { name: /Use the local helper app/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Connect AI' }))
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    const socket = sockets[0]
    act(() => socket?.onopen?.())

    await act(async () => {
      socket?.onmessage?.({
        data: JSON.stringify({ id: 'z1', tool: 'set_zoom', args: { zoom: 4 } }),
      })
    })

    const replies = socket?.send.mock.calls.map(([text]) => JSON.parse(String(text)))
    expect(replies).toEqual([{ id: 'z1', ok: true, result: { zoom: 4 } }])
    expect(screen.getByText('4×')).toBeTruthy()
  } finally {
    cleanup()
    restoreDialog()
    // Not unstubAllGlobals: that would also drop the file-wide ResizeObserver stub.
    vi.stubGlobal('WebSocket', realWebSocket)
  }
})
