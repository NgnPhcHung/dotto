// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEditorService, LOCKED_MESSAGE } from '../application/editor.service.ts'
import { LONG_PRESS_MS, SETTLE_MS } from './drag-reorder.ts'
import { EditorProvider } from './EditorContext.tsx'
import { LayersPanel } from './LayersPanel.tsx'

const setup = (extraLayers: number) => {
  let nextId = 0
  const service = createEditorService({
    now: () => new Date('2026-11-28T10:00:00.000Z'),
    newId: () => `layer${++nextId}`,
    setTimer: () => 0,
    clearTimer: () => undefined,
  })
  for (let i = 0; i < extraLayers; i++) service.addLayer()
  render(
    <EditorProvider service={service}>
      <LayersPanel />
    </EditorProvider>,
  )
  return service
}

const nth = (els: HTMLElement[], i: number): HTMLElement => {
  const el = els[i]
  if (!el) throw new Error(`no element at ${i}`)
  return el
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('LayersPanel', () => {
  it('disables add at 8 layers', () => {
    setup(7)
    expect(screen.getByRole('button', { name: 'Add layer' })?.hasAttribute('disabled')).toBe(true)
  })

  it('disables delete at 1 layer', () => {
    setup(0)
    expect(screen.getByRole('button', { name: 'Delete Layer 1' })?.hasAttribute('disabled')).toBe(
      true,
    )
  })

  it('names the active layer on the delete button', () => {
    setup(1)
    expect(screen.getByRole('button', { name: 'Delete Layer 2' })).not.toBeNull()
  })

  it('turns autocomplete off on the rename input', () => {
    setup(0)
    fireEvent.doubleClick(screen.getByTestId('layer-name'))
    expect(screen.getByLabelText('Layer name').getAttribute('autocomplete')).toBe('off')
  })

  it('lists layers in reverse and disables up on the top one', () => {
    setup(2)
    const names = screen.getAllByTestId('layer-name').map((n) => n.textContent)
    expect(names).toEqual(['Layer 3', 'Layer 2', 'Layer 1'])
    expect(
      screen.getAllByRole('button', { name: 'Move layer up' })[0]?.hasAttribute('disabled'),
    ).toBe(true)
  })

  it('renames with Enter and not with Escape', () => {
    const service = setup(0)
    const spy = vi.spyOn(service, 'renameLayer')
    fireEvent.doubleClick(screen.getByTestId('layer-name'))
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' })
    expect(spy).not.toHaveBeenCalled()
    fireEvent.doubleClick(screen.getByTestId('layer-name'))
    const input = screen.getByRole('textbox')
    fireEvent.change(input, { target: { value: 'Sky' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy).toHaveBeenCalledWith(expect.any(String), 'Sky')
  })

  it('moves a layer one step up the list', () => {
    setup(2)
    fireEvent.click(nth(screen.getAllByRole('button', { name: 'Move layer up' }), 1))
    expect(screen.getAllByTestId('layer-name').map((n) => n.textContent)).toEqual([
      'Layer 2',
      'Layer 3',
      'Layer 1',
    ])
  })

  it('moves a layer one step down the list', () => {
    setup(2)
    fireEvent.click(nth(screen.getAllByRole('button', { name: 'Move layer down' }), 0))
    expect(screen.getAllByTestId('layer-name').map((n) => n.textContent)).toEqual([
      'Layer 2',
      'Layer 3',
      'Layer 1',
    ])
  })

  it.each(['Enter', 'Escape'])('returns focus to the name button after %s', (key) => {
    setup(0)
    fireEvent.keyDown(screen.getByTestId('layer-name'), { key: 'F2' })
    fireEvent.keyDown(screen.getByRole('textbox'), { key })
    expect(document.activeElement).toBe(screen.getByTestId('layer-name'))
  })

  it('does not take focus back after a blur', () => {
    setup(0)
    fireEvent.keyDown(screen.getByTestId('layer-name'), { key: 'F2' })
    fireEvent.blur(screen.getByRole('textbox'))
    expect(document.activeElement).not.toBe(screen.getByTestId('layer-name'))
  })

  it('disables down on the bottom row', () => {
    setup(2)
    const down = screen.getAllByRole('button', { name: 'Move layer down' })
    expect(down[2]?.hasAttribute('disabled')).toBe(true)
    expect(down[0]?.hasAttribute('disabled')).toBe(false)
  })

  it('saves the name on blur', () => {
    const service = setup(0)
    const spy = vi.spyOn(service, 'renameLayer')
    fireEvent.doubleClick(screen.getByTestId('layer-name'))
    const input = screen.getByRole('textbox')
    fireEvent.change(input, { target: { value: 'Sky' } })
    fireEvent.blur(input)
    expect(spy).toHaveBeenCalledWith(expect.any(String), 'Sky')
  })

  it('opens the rename input with F2', () => {
    setup(0)
    const name = screen.getByTestId('layer-name')
    expect(name.getAttribute('aria-keyshortcuts')).toBe('F2')
    fireEvent.keyDown(name, { key: 'F2' })
    expect(screen.getByRole('textbox').getAttribute('maxlength')).toBe('32')
  })

  it('flips aria-pressed and the label after a hide click', () => {
    setup(0)
    const hide = screen.getByRole('button', { name: 'Hide Layer 1' })
    expect(hide.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(hide)
    const show = screen.getByRole('button', { name: 'Show Layer 1' })
    expect(show.getAttribute('aria-pressed')).toBe('true')
  })

  it('marks the clicked row as current', () => {
    setup(1)
    expect(screen.getAllByRole('listitem')[0]?.getAttribute('aria-current')).toBe('true')
    fireEvent.click(nth(screen.getAllByTestId('layer-name'), 1))
    const rows = screen.getAllByRole('listitem')
    expect(rows[1]?.getAttribute('aria-current')).toBe('true')
    expect(rows[0]?.getAttribute('aria-current')).toBeNull()
  })

  it('ends the rename when the layer is deleted and does not bring it back on undo', () => {
    const service = setup(1)
    const id = service.getSnapshot().document.layers[1]?.id ?? ''
    fireEvent.keyDown(nth(screen.getAllByTestId('layer-name'), 0), { key: 'F2' })
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Half typed' } })
    act(() => {
      service.deleteLayer(id)
    })
    act(() => {
      service.undo()
    })
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.getAllByTestId('layer-name').map((n) => n.textContent)).toEqual([
      'Layer 2',
      'Layer 1',
    ])
  })

  it('does not steal focus on a later rename after the refocus', () => {
    const service = setup(0)
    const id = service.getSnapshot().document.layers[0]?.id ?? ''
    fireEvent.keyDown(screen.getByTestId('layer-name'), { key: 'F2' })
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
    const other = document.createElement('input')
    document.body.append(other)
    act(() => other.focus())
    act(() => {
      service.renameLayer(id, 'Sky')
    })
    expect(document.activeElement).toBe(other)
    other.remove()
  })

  it('shows the rename hint in a tooltip on keyboard focus', () => {
    setup(0)
    act(() => screen.getByTestId('layer-name').focus())
    expect(screen.getByRole('tooltip').textContent).toBe('Double-click or F2 to rename')
  })

  it('locks structural layer controls with a lock tooltip during a shared session', () => {
    vi.useFakeTimers()
    const service = setup(1)
    act(() => service.setSessionLock(true))
    const locked = screen.getByRole('button', { name: 'Add layer' })
    expect(locked.hasAttribute('disabled')).toBe(false)
    expect(locked.getAttribute('aria-disabled')).toBe('true')
    fireEvent.pointerEnter(locked, { pointerType: 'mouse' })
    act(() => vi.advanceTimersByTime(400))
    expect(screen.getByRole('tooltip').textContent).toBe('Locked during a shared session')
    expect(screen.getAllByTestId('layer-name')[0]?.hasAttribute('disabled')).toBe(false)
  })

  it('ignores locked layer controls and tells why on keyboard focus', () => {
    const service = setup(1)
    act(() => service.setSessionLock(true))
    const add = screen.getByRole('button', { name: 'Add layer' })
    fireEvent.click(add)
    fireEvent.click(screen.getAllByRole('button', { name: 'Move layer down' })[0] as HTMLElement)
    expect(service.getSnapshot().document.layers).toHaveLength(2)
    act(() => add.focus())
    expect(screen.getByRole('tooltip').textContent).toBe('Locked during a shared session')
  })

  it('picks the lock over the only-layer reason for Delete while locked', () => {
    const service = setup(0)
    const remove = (): HTMLElement => screen.getByRole('button', { name: 'Delete Layer 1' })
    expect(remove().hasAttribute('disabled')).toBe(true)
    act(() => service.setSessionLock(true))
    expect(remove().hasAttribute('disabled')).toBe(false)
    expect(remove().getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(remove())
    expect(service.getSnapshot().document.layers).toHaveLength(1)
    act(() => service.setSessionLock(false))
    expect(remove().hasAttribute('disabled')).toBe(true)
    expect(remove().hasAttribute('aria-disabled')).toBe(false)
  })

  it('drops the F2 shortcut hint from the layer name while locked', () => {
    const service = setup(0)
    act(() => service.setSessionLock(true))
    expect(screen.getByTestId('layer-name').hasAttribute('aria-keyshortcuts')).toBe(false)
  })

  describe('dragging rows', () => {
    const ITEM = 40
    const STEP = 48

    /** Lays out the rows as 40 px items with an 8 px gap, top row first. */
    const layout = (): void => {
      const list = screen.getByRole('list')
      list.getBoundingClientRect = () => new DOMRect(0, 0, 200, list.children.length * STEP)
      Array.from(list.children).forEach((row, i) => {
        row.getBoundingClientRect = () => new DOMRect(0, i * STEP, 200, ITEM)
      })
    }

    const at = (y: number, pointerType: string, buttons: number) => ({
      button: 0,
      buttons,
      pointerId: 1,
      pointerType,
      clientX: 20,
      clientY: y,
    })

    const pointer = (pointerType = 'mouse') => ({
      down: (target: Element, y: number) => fireEvent.pointerDown(target, at(y, pointerType, 1)),
      move: (y: number) => fireEvent.pointerMove(document, at(y, pointerType, 1)),
      up: (y: number) => fireEvent.pointerUp(document, at(y, pointerType, 0)),
    })

    const tick = (ms: number) =>
      act(() => {
        vi.advanceTimersByTime(ms)
      })

    /** Names inside the list only: the drag overlay repeats the rows' test ids. */
    const names = (): HTMLElement[] => within(screen.getByRole('list')).getAllByTestId('layer-name')
    const nameTexts = (): (string | null)[] => names().map((n) => n.textContent)
    const overlay = () => document.querySelector('body > .drag-overlay')

    /** Drags the row pressed at `target` (row 0 sits at y 20) to `y` and lets the drop settle. */
    const drag = (target: Element, y: number): void => {
      const input = pointer()
      input.down(target, 20)
      input.move(26)
      input.move(y)
      input.up(y)
      tick(SETTLE_MS)
    }

    /** Layers A to D in document order, so the screen shows D, C, B, A. */
    const setupFour = () => {
      const service = setup(3)
      layout()
      const ids = service.getSnapshot().document.layers.map((l) => l.id)
      return { service, ids }
    }

    beforeEach(() => {
      vi.useFakeTimers({
        toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'],
      })
    })

    it('maps a drop of the top row on the third slot to moveLayer(D, 1), focuses it and keeps the active layer', () => {
      const { service, ids } = setupFour()
      act(() => {
        service.setActiveLayer(ids[1] ?? '')
      })
      const spy = vi.spyOn(service, 'moveLayer')
      drag(nth(names(), 0), 120)
      expect(spy).toHaveBeenCalledTimes(1)
      expect(spy).toHaveBeenCalledWith(ids[3], 1)
      expect(nameTexts()).toEqual(['Layer 3', 'Layer 2', 'Layer 4', 'Layer 1'])
      expect(document.activeElement).toBe(nth(names(), 2))
      expect(service.getSnapshot().activeLayerId).toBe(ids[1])
      expect(overlay()).toBeNull()
    })

    it('gives each draggable row one hidden grip cue in its name button, and the drag still lands', () => {
      const { service, ids } = setupFour()
      for (const row of screen.getAllByRole('listitem')) {
        const grips = row.querySelectorAll('.drag-grip')
        expect(grips).toHaveLength(1)
        expect(grips[0]?.parentElement).toBe(within(row).getByTestId('layer-name'))
        expect(grips[0]?.getAttribute('aria-hidden')).toBe('true')
      }
      expect(nameTexts()).toEqual(['Layer 4', 'Layer 3', 'Layer 2', 'Layer 1'])
      const spy = vi.spyOn(service, 'moveLayer')
      drag(nth(names(), 0), 120)
      expect(spy).toHaveBeenCalledWith(ids[3], 1)
    })

    it('shows no grip cue when a row cannot be dragged', () => {
      const { service } = setupFour()
      act(() => service.setSessionLock(true))
      expect(screen.getByRole('list').querySelector('.drag-grip')).toBeNull()
      cleanup()
      setup(0)
      expect(screen.getByRole('list').querySelector('.drag-grip')).toBeNull()
    })

    it('shows no grip cue on a row under rename', () => {
      setupFour()
      fireEvent.keyDown(nth(names(), 0), { key: 'F2' })
      const row = nth(screen.getAllByRole('listitem'), 0)
      expect(row.querySelector('.drag-grip')).toBeNull()
      expect(screen.getByRole('list').querySelectorAll('.drag-grip')).toHaveLength(3)
    })

    it.each(['Hide Layer 3', 'Move layer up', 'Move layer down'])(
      'never starts a drag from the %s button',
      (name) => {
        const { service } = setupFour()
        const spy = vi.spyOn(service, 'moveLayer')
        const row = nth(screen.getAllByRole('listitem'), 1)
        const input = pointer()
        input.down(within(row).getByRole('button', { name }), 68)
        input.move(170)
        expect(overlay()).toBeNull()
        input.up(170)
        tick(SETTLE_MS)
        expect(spy).not.toHaveBeenCalled()
      },
    )

    it('never starts a drag from the rename input', () => {
      const { service } = setupFour()
      const spy = vi.spyOn(service, 'moveLayer')
      fireEvent.keyDown(nth(names(), 1), { key: 'F2' })
      const input = pointer()
      input.down(screen.getByRole('textbox'), 68)
      input.move(170)
      expect(overlay()).toBeNull()
      input.up(170)
      tick(SETTLE_MS)
      expect(spy).not.toHaveBeenCalled()
      expect(screen.getByRole('textbox')).not.toBeNull()
    })

    it('still selects on a click, and renames on a double-click and on F2', () => {
      const { service, ids } = setupFour()
      const input = pointer()
      input.down(nth(names(), 2), 116)
      input.move(118)
      input.up(118)
      fireEvent.click(nth(names(), 2))
      expect(service.getSnapshot().activeLayerId).toBe(ids[1])
      fireEvent.doubleClick(nth(names(), 2))
      expect(screen.getByRole('textbox')).not.toBeNull()
      fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' })
      fireEvent.keyDown(nth(names(), 0), { key: 'F2' })
      expect(screen.getByRole('textbox')).not.toBeNull()
    })

    it('locked: a touch long press shows the lock message in the status line, and a mouse drag does nothing', () => {
      const { service } = setupFour()
      act(() => service.setSessionLock(true))
      const spy = vi.spyOn(service, 'moveLayer')
      expect(screen.getByRole('status').textContent).toBe('')
      drag(nth(names(), 0), 120)
      expect(spy).not.toHaveBeenCalled()
      expect(screen.getByRole('status').textContent).toBe('')
      const touch = pointer('touch')
      touch.down(nth(names(), 0), 20)
      tick(LONG_PRESS_MS)
      touch.up(20)
      expect(screen.getByRole('status').textContent).toBe(LOCKED_MESSAGE)
      expect(overlay()).toBeNull()
      fireEvent.pointerDown(nth(names(), 1), at(68, 'mouse', 1))
      expect(screen.getByRole('status').textContent).toBe('')
    })

    it('hides the lock message once the lock ends', () => {
      const { service } = setupFour()
      act(() => service.setSessionLock(true))
      const touch = pointer('touch')
      touch.down(nth(names(), 0), 20)
      tick(LONG_PRESS_MS)
      touch.up(20)
      act(() => service.setSessionLock(false))
      act(() => service.setSessionLock(true))
      expect(screen.getByRole('status').textContent).toBe('')
    })

    it('cancels a drag when an AI edit lands during it', () => {
      const { service, ids } = setupFour()
      const spy = vi.spyOn(service, 'moveLayer')
      const input = pointer()
      input.down(nth(names(), 0), 20)
      input.move(26)
      input.move(120)
      act(() => {
        service.applyOps(
          [{ op: 'pixels', color: '#ff0000ff', points: [{ x: 0, y: 0 }], layer: ids[0] ?? '' }],
          'ai',
        )
      })
      expect(overlay()).toBeNull()
      input.up(120)
      tick(SETTLE_MS)
      expect(spy).not.toHaveBeenCalled()
      expect(nameTexts()).toEqual(['Layer 4', 'Layer 3', 'Layer 2', 'Layer 1'])
    })

    it('saves an open rename before a drag of another row starts, so the drag goes on', () => {
      const { service, ids } = setupFour()
      const rename = vi.spyOn(service, 'renameLayer')
      const move = vi.spyOn(service, 'moveLayer')
      fireEvent.keyDown(nth(names(), 3), { key: 'F2' })
      const field = screen.getByRole('textbox')
      fireEvent.change(field, { target: { value: 'Sky' } })
      const input = pointer()
      input.down(nth(names(), 0), 20)
      /** The browser blurs the field on the press, as jsdom does not. */
      fireEvent.blur(field)
      input.move(26)
      input.move(120)
      input.up(120)
      tick(SETTLE_MS)
      expect(rename).toHaveBeenCalledWith(ids[0], 'Sky')
      expect(move).toHaveBeenCalledWith(ids[3], 1)
      expect(nameTexts()).toEqual(['Layer 3', 'Layer 2', 'Layer 4', 'Sky'])
    })

    it('does not take focus back after a touch drag of the row being renamed', () => {
      setupFour()
      fireEvent.keyDown(nth(names(), 0), { key: 'F2' })
      const touch = pointer('touch')
      touch.down(nth(screen.getAllByRole('listitem'), 0), 20)
      tick(LONG_PRESS_MS)
      touch.move(120)
      touch.up(120)
      tick(SETTLE_MS)
      const other = screen.getByRole('button', { name: 'Add layer' })
      act(() => other.focus())
      expect(screen.queryByRole('textbox')).toBeNull()
      expect(document.activeElement).toBe(other)
    })

    it('keeps an open rename through a touch swipe on another row', () => {
      setupFour()
      fireEvent.keyDown(nth(names(), 3), { key: 'F2' })
      const touch = pointer('touch')
      touch.down(nth(names(), 0), 20)
      touch.move(60)
      touch.up(60)
      expect(screen.getByRole('textbox')).not.toBeNull()
    })
  })
})
