// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createEditorService, EditorProvider } from '../../editor/editor.public.ts'
import { ConnectAiButton } from './ConnectAiButton.tsx'

type FakeSocket = {
  onopen: (() => void) | null
  onclose: ((e: { code: number }) => void) | null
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
  return render(
    <EditorProvider service={service}>
      <ConnectAiButton />
    </EditorProvider>,
  )
}

// The hosted relay is the default; these tests cover the local helper path.
const useLocalHelper = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Help: connect AI' }))
  fireEvent.click(screen.getByRole('checkbox', { name: /Use the local helper app/ }))
}

afterEach(() => {
  cleanup()
  localStorage.clear()
  sockets.length = 0
  vi.unstubAllGlobals()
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
})
