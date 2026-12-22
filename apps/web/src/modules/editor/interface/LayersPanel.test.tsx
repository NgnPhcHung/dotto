// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createEditorService } from '../application/editor.service.ts'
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
    other.focus()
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
})
