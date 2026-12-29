import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DocumentStore } from './editor.ports.ts'
import { createEditorService } from './editor.service.ts'

const make = (save: DocumentStore['save']) => {
  let n = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const store: DocumentStore = { save, load: async () => ({ status: 'empty' }) }
  return createEditorService({
    now: () => new Date(0),
    newId: () => `l${++n}`,
    store,
    setTimer: (fn, ms) => {
      timer = setTimeout(fn, ms)
      return timer
    },
    clearTimer: () => clearTimeout(timer),
  })
}

describe('autosave', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('saves once after 3 quick changes', async () => {
    const save = vi.fn(async () => {})
    const s = make(save)
    s.addPaletteColor('#111111')
    s.addPaletteColor('#222222')
    s.addPaletteColor('#333333')
    await vi.advanceTimersByTimeAsync(1000)
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('after an AI new canvas and undo, the old drawing is saved', async () => {
    const save = vi.fn<DocumentStore['save']>(async () => {})
    const s = make(save)
    s.addLayer('Ink')
    s.newDocument(8, 8, 'ai')
    await vi.advanceTimersByTimeAsync(1000)
    s.undo()
    await vi.advanceTimersByTimeAsync(2000)

    const saved = save.mock.lastCall?.[0]
    expect(saved).toMatchObject({ width: 32, height: 32 })
    expect(saved?.layers.map((l) => l.name)).toEqual(['Layer 1', 'Ink'])
  })

  it('failing save sets saveError; a good save clears it', async () => {
    const save = vi
      .fn<DocumentStore['save']>()
      .mockRejectedValueOnce(new Error('x'))
      .mockResolvedValue(undefined)
    const s = make(save)
    s.addPaletteColor('#111111')
    await vi.advanceTimersByTimeAsync(1000)
    expect(s.getSnapshot().saveError).toBe(true)
    s.addPaletteColor('#222222')
    await vi.advanceTimersByTimeAsync(1000)
    expect(s.getSnapshot().saveError).toBe(false)
  })

  it('a change at 900 ms restarts the timer: no save at 1000 ms, one save at 1900 ms', async () => {
    const save = vi.fn(async () => {})
    const s = make(save)
    s.addPaletteColor('#111111')
    await vi.advanceTimersByTimeAsync(900)
    s.addPaletteColor('#222222')

    await vi.advanceTimersByTimeAsync(100)
    expect(save).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(900)
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('an older save that resolves after a newer save rejected keeps saveError true', async () => {
    let resolveOlder: () => void = () => {}
    const save = vi
      .fn<DocumentStore['save']>()
      .mockImplementationOnce(() => new Promise((resolve) => (resolveOlder = resolve)))
      .mockRejectedValueOnce(new Error('disk full'))
    const s = make(save)
    s.addPaletteColor('#111111')
    await vi.advanceTimersByTimeAsync(1000)
    s.addPaletteColor('#222222')
    await vi.advanceTimersByTimeAsync(1000)
    expect(s.getSnapshot().saveError).toBe(true)

    resolveOlder()
    await vi.advanceTimersByTimeAsync(0)

    expect(s.getSnapshot().saveError).toBe(true)
  })
})
