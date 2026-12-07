// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createEditorService, EditorProvider } from '../../editor/editor.public.ts'
import { ConnectAiButton } from './ConnectAiButton.tsx'

type FakeSocket = {
  onopen: (() => void) | null
  onclose: ((e: { code: number }) => void) | null
  onmessage: ((e: { data: string }) => void) | null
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

const isChecked = (name: string): boolean => {
  const radio = screen.getByRole('radio', { name })
  return radio instanceof HTMLInputElement && radio.checked
}

afterEach(() => {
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

  it('relay mode by default: Connect AI polls the relay and shows the connector link to copy', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    setup()

    act(() => screen.getByRole('button', { name: 'Connect AI' }).click())
    const link = screen.getByText(/\/api\/mcp\/[0-9a-f]{32}$/).textContent ?? ''
    fireEvent.click(screen.getByRole('button', { name: 'Copy link' }))

    expect(screen.getByText('Waiting for AI')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Disconnect AI' })).toBeTruthy()
    expect(link).toBe(
      `${window.location.origin}/api/mcp/${localStorage.getItem('pixel-drawer.relay-token')}`,
    )
    expect(fetch).toHaveBeenCalledWith(
      expect.stringMatching(/^\/api\/relay\/poll\?token=/),
      expect.anything(),
    )
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy()
    expect(writeText).toHaveBeenCalledWith(link)
  })

  it('Use with: Claude app by default, with the connector steps', () => {
    setup()
    openHelp()

    expect(screen.getByRole('group', { name: 'Use with' })).toBeTruthy()
    expect(isChecked('Claude app')).toBe(true)
    expect(isChecked('Claude Code')).toBe(false)
    expect(screen.getByText(/after you click Connect AI/)).toBeTruthy()
    expect(
      screen.getByText(/Open Customize > Connectors > \+ Add > Add custom connector/),
    ).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Copy command' })).toBeNull()
  })

  it('Use with Claude Code: shows the command with the link and copies it', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    setup()
    openHelp()
    const link = `${window.location.origin}/api/mcp/${localStorage.getItem('pixel-drawer.relay-token')}`
    const command = `claude mcp add --transport http --scope user pixel-drawer ${link}`

    fireEvent.click(screen.getByRole('radio', { name: 'Claude Code' }))
    fireEvent.click(screen.getByRole('button', { name: 'Copy command' }))

    expect(screen.getByText(command)).toBeTruthy()
    expect(screen.queryByText(/Customize > Connectors/)).toBeNull()
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy()
    expect(writeText).toHaveBeenCalledWith(command)
  })

  it('Use with Claude Code: a failed copy asks to copy the command by hand', async () => {
    const writeText = vi.fn(() => Promise.reject(new Error('denied')))
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    setup()
    openHelp()

    fireEvent.click(screen.getByRole('radio', { name: 'Claude Code' }))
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
    localStorage.setItem('pixel-drawer.ai-draw-mode', 'REALTIME')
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

    expect(localStorage.getItem('pixel-drawer.ai-draw-mode')).toBe('realtime')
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
    expect(setItem).toHaveBeenCalledWith('pixel-drawer.ai-draw-mode', 'realtime')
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
