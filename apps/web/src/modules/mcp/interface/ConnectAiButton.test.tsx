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

afterEach(() => {
  cleanup()
  sockets.length = 0
  vi.unstubAllGlobals()
})

describe('ConnectAiButton', () => {
  it('shows the replaced message', () => {
    setup()
    act(() => screen.getByRole('button', { name: 'Connect AI' }).click())
    act(() => sockets[0]?.onclose?.({ code: 4001 }))
    expect(screen.getByText('Another tab took over the AI connection')).toBeTruthy()
  })

  it('disconnects on unmount', () => {
    const view = setup()
    act(() => screen.getByRole('button', { name: 'Connect AI' }).click())
    view.unmount()
    expect(sockets[0]?.close).toHaveBeenCalled()
  })

  it('closes help on Escape and returns focus to the ? button', () => {
    setup()
    const help = screen.getByRole('button', { name: 'Help: connect AI' })
    fireEvent.click(help)
    expect(screen.getByText(/running on port 7357/)).toBeTruthy()
    fireEvent.keyDown(screen.getByText(/running on port/), { key: 'Escape' })
    expect(screen.queryByText(/running on port/)).toBeNull()
    expect(document.activeElement).toBe(help)
  })
})
