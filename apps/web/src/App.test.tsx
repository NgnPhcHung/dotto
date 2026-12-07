// @vitest-environment jsdom
import 'vitest-canvas-mock'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { App, formatZoom } from './App.tsx'
import { restoreEditor } from './main.tsx'
import { createEditorService } from './modules/editor/editor.public.ts'
import { EditorProvider } from './modules/editor/interface/EditorContext.tsx'

vi.stubGlobal(
  'ResizeObserver',
  class {
    observe(): void {}
    disconnect(): void {}
  },
)

Element.prototype.scrollIntoView = vi.fn()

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
    <EditorProvider service={createService()}>
      <App startupWarning={null} />
    </EditorProvider>,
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
    <EditorProvider service={createService()}>
      <App startupWarning={null} />
    </EditorProvider>,
  )

  const color = screen.getByLabelText('Color')
  const layersAside = screen.getByLabelText('Layers').closest('aside')
  const tools = screen.getByLabelText('Tools')

  expect(layersAside).not.toBeNull()
  expect(layersAside?.contains(color)).toBe(false)
  expect(color.compareDocumentPosition(tools) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
})

it('formatZoom: shows zoom below 1 as a fraction', () => {
  expect(formatZoom(0.25)).toBe('1/4×')
  expect(formatZoom(2)).toBe('2×')
})

it('App: shows the startup warning as an alert until it is dismissed', () => {
  render(
    <EditorProvider service={createService()}>
      <App startupWarning="Autosave is not available" />
    </EditorProvider>,
  )

  expect(screen.getByRole('alert').textContent).toContain('Autosave is not available')
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))

  expect(screen.queryByRole('alert')).toBeNull()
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
