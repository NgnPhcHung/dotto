// @vitest-environment jsdom
import { LIMITS } from '@dotto/contract'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RecentColorsStore } from '../application/editor.ports.ts'
import { createEditorService } from '../application/editor.service.ts'
import { EditorProvider } from './EditorContext.tsx'
import { PalettePanel } from './PalettePanel.tsx'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const setup = (recentColors?: RecentColorsStore) => {
  const service = createEditorService({
    now: () => new Date('2026-11-28T10:00:00.000Z'),
    newId: () => 'layer1',
    setTimer: () => 0,
    clearTimer: () => undefined,
    recentColors,
  })
  render(
    <EditorProvider service={service}>
      <PalettePanel />
    </EditorProvider>,
  )
  return service
}

const activeColor = (service: ReturnType<typeof setup>) => service.getSnapshot().activeColor
const hexInput = () => screen.getByLabelText('Hex') as HTMLInputElement
const alphaInput = () => screen.getByLabelText('Alpha') as HTMLInputElement
const tab = (name: string) => screen.getByRole('tab', { name })
const button = (name: string) => screen.getByRole('button', { name })
const swatch = (hex: string) => button(`Use color ${hex}`)
const palette = (service: ReturnType<typeof setup>) => service.getSnapshot().document.palette
const QUESTION = 'Clear palette? This cannot be undone.'

describe('PalettePanel', () => {
  it('keeps one swatch when the same color is added twice', () => {
    const service = setup()
    act(() => service.clearPalette())
    const add = screen.getByRole('button', { name: 'Add current color' })
    fireEvent.click(add)
    fireEvent.click(add)
    expect(service.getSnapshot().document.palette).toEqual(['#000000ff'])
    expect(screen.getAllByRole('button', { name: /^Use color/ })).toHaveLength(1)
  })

  it('has no native color input and no range slider for alpha', () => {
    setup()
    expect(document.querySelector('input[type="color"]')).toBeNull()
    expect(alphaInput().type).toBe('number')
  })

  it('marks the swatch of the active color as selected', () => {
    setup()
    fireEvent.click(screen.getByRole('button', { name: 'Add current color' }))
    expect(
      screen
        .getByRole('button', { name: 'Use color #000000ff' })
        .classList.contains('palette__pick--selected'),
    ).toBe(true)
  })

  it('has no remove button on each swatch', () => {
    setup()
    expect(screen.getAllByRole('button', { name: /^Use color/ }).length).toBeGreaterThan(1)
    expect(screen.getAllByRole('button', { name: /^Remove color/ })).toEqual([
      button('Remove color'),
    ])
  })

  describe('remove button', () => {
    it('removes the active color and moves focus to Add', () => {
      const service = setup()
      fireEvent.click(swatch('#d32f2fff'))
      const remove = button('Remove color')
      expect(remove.textContent).toBe('Remove')
      remove.focus()
      fireEvent.click(remove)
      expect(palette(service)).not.toContain('#d32f2fff')
      expect(screen.queryByRole('button', { name: 'Use color #d32f2fff' })).toBeNull()
      expect(remove.hasAttribute('disabled')).toBe(true)
      expect(document.activeElement).toBe(button('Add current color'))
    })

    it('is disabled when the active color is not in the palette', () => {
      const service = setup()
      expect(button('Remove color').hasAttribute('disabled')).toBe(false)
      act(() => {
        service.setActiveColor('#12345678')
      })
      expect(button('Remove color').hasAttribute('disabled')).toBe(true)
      fireEvent.click(button('Add current color'))
      expect(button('Remove color').hasAttribute('disabled')).toBe(false)
    })
  })

  describe('delete key on a swatch', () => {
    it('removes the focused swatch and focuses the one that took its place', () => {
      const service = setup()
      const before = palette(service)
      swatch('#d32f2fff').focus()
      fireEvent.keyDown(swatch('#d32f2fff'), { key: 'Delete' })
      expect(palette(service)).toEqual(before.filter((hex) => hex !== '#d32f2fff'))
      expect(document.activeElement).toBe(swatch('#f57c00ff'))
    })

    it('removes with Backspace too', () => {
      const service = setup()
      swatch('#ffffffff').focus()
      fireEvent.keyDown(swatch('#ffffffff'), { key: 'Backspace' })
      expect(palette(service)).not.toContain('#ffffffff')
      expect(document.activeElement).toBe(swatch('#d32f2fff'))
    })

    it('focuses the previous swatch when the last one is removed', () => {
      const service = setup()
      const last = palette(service).at(-1) ?? ''
      const previous = palette(service).at(-2) ?? ''
      swatch(last).focus()
      fireEvent.keyDown(swatch(last), { key: 'Delete' })
      expect(palette(service)).not.toContain(last)
      expect(document.activeElement).toBe(swatch(previous))
    })

    it('focuses Add when the palette becomes empty', () => {
      const service = setup()
      act(() => {
        service.clearPalette()
        service.addPaletteColor('#000000ff')
      })
      swatch('#000000ff').focus()
      fireEvent.keyDown(swatch('#000000ff'), { key: 'Delete' })
      expect(palette(service)).toEqual([])
      expect(document.activeElement).toBe(button('Add current color'))
    })

    it('ignores other keys', () => {
      const service = setup()
      const before = palette(service)
      fireEvent.keyDown(swatch('#d32f2fff'), { key: 'Enter' })
      expect(palette(service)).toEqual(before)
    })
  })

  it('disables Add when the color is already in the palette', () => {
    const service = setup()
    act(() => service.clearPalette())
    const add = screen.getByRole('button', { name: 'Add current color' })
    expect(add.hasAttribute('disabled')).toBe(false)
    fireEvent.click(add)
    expect(add.hasAttribute('disabled')).toBe(true)
  })

  it('disables Add when the palette is full', () => {
    const service = setup()
    act(() => {
      service.clearPalette()
      for (let i = 0; i < LIMITS.maxPalette; i++) {
        service.addPaletteColor(`#${i.toString(16).padStart(6, '0')}80`)
      }
    })
    expect(service.getSnapshot().document.palette).toHaveLength(LIMITS.maxPalette)
    expect(activeColor(service)).toBe('#000000ff')
    expect(button('Add current color').hasAttribute('disabled')).toBe(true)
  })

  it('shows the hex in a tooltip after hovering a swatch', () => {
    vi.useFakeTimers()
    try {
      setup()
      fireEvent.click(screen.getByRole('button', { name: 'Add current color' }))
      fireEvent.pointerEnter(screen.getByRole('button', { name: 'Use color #000000ff' }), {
        pointerType: 'mouse',
      })
      act(() => vi.advanceTimersByTime(400))
      expect(screen.getByRole('tooltip').textContent).toBe('#000000ff')
    } finally {
      vi.useRealTimers()
    }
  })

  describe('see-through colors', () => {
    it('shows the alpha as a percent next to the preview', () => {
      const service = setup()
      act(() => {
        service.setActiveColor('#ff000080')
      })
      expect(screen.getByText('50%')).toBeTruthy()
      expect(document.querySelector('.palette__chip--split')).not.toBeNull()
    })

    it('shows no percent and no split for an opaque color', () => {
      setup()
      expect(screen.queryByText(/^\d+%$/)).toBeNull()
      expect(document.querySelector('.palette__chip--split')).toBeNull()
    })

    it('splits a see-through swatch into solid and see-through halves', () => {
      const service = setup()
      act(() => service.addPaletteColor('#ff000080'))
      const split = swatch('#ff000080')
      expect(split.classList.contains('palette__pick--split')).toBe(true)
      expect(split.style.getPropertyValue('--swatch-solid')).toBe('#ff0000')
      expect(split.style.getPropertyValue('--swatch')).toBe('#ff000080')
      expect(swatch('#d32f2fff').classList.contains('palette__pick--split')).toBe(false)
    })
  })

  describe('picker', () => {
    it('changes the color from the keyboard and keeps the alpha', () => {
      const service = setup()
      act(() => {
        service.setActiveColor('#ff000080')
      })
      fireEvent.keyDown(screen.getByRole('slider', { name: 'Saturation and brightness' }), {
        key: 'ArrowDown',
        shiftKey: true,
      })
      expect(activeColor(service)).toBe('#e6000080')
    })
  })

  describe('hex field', () => {
    it('shows the active color', () => {
      const service = setup()
      act(() => {
        service.setActiveColor('#1a2b3cff')
      })
      expect(hexInput().value).toBe('#1A2B3C')
    })

    it('applies a valid hex on Enter and keeps the alpha', () => {
      const service = setup()
      act(() => {
        service.setActiveColor('#00000080')
      })
      fireEvent.change(hexInput(), { target: { value: '#1a2b3c' } })
      fireEvent.keyDown(hexInput(), { key: 'Enter' })
      expect(activeColor(service)).toBe('#1a2b3c80')
      expect(hexInput().value).toBe('#1A2B3C')
    })

    it('applies a valid hex without # on blur', () => {
      const service = setup()
      fireEvent.focus(hexInput())
      fireEvent.change(hexInput(), { target: { value: 'ABCDEF' } })
      fireEvent.blur(hexInput())
      expect(activeColor(service)).toBe('#abcdefff')
      expect(hexInput().getAttribute('aria-invalid')).toBe('false')
    })

    it('marks an invalid hex and keeps the color', () => {
      const service = setup()
      fireEvent.change(hexInput(), { target: { value: '#12345' } })
      fireEvent.keyDown(hexInput(), { key: 'Enter' })
      expect(activeColor(service)).toBe('#000000ff')
      expect(hexInput().getAttribute('aria-invalid')).toBe('true')
      const errorId = hexInput().getAttribute('aria-describedby')
      expect(errorId).toBeTruthy()
      expect(document.getElementById(errorId ?? '')?.textContent).toBe(
        'Use 6 or 8 hex digits, like #1A2B3C or #1A2B3C80.',
      )
    })

    it('announces the error only while the hex is invalid', () => {
      setup()
      expect(screen.queryByRole('alert')).toBeNull()
      fireEvent.change(hexInput(), { target: { value: '#12345' } })
      fireEvent.keyDown(hexInput(), { key: 'Enter' })
      const alert = screen.getByRole('alert')
      expect(alert.textContent).toBe('Use 6 or 8 hex digits, like #1A2B3C or #1A2B3C80.')
      expect(hexInput().getAttribute('aria-describedby')).toBe(alert.id)
      fireEvent.keyDown(hexInput(), { key: 'Escape' })
      expect(screen.queryByRole('alert')).toBeNull()
    })

    it('has no length limit, so a pasted 8-digit hex fits', () => {
      setup()
      expect(hexInput().hasAttribute('maxlength')).toBe(false)
    })

    it('applies an 8-digit hex with its alpha on Enter', () => {
      const service = setup()
      fireEvent.change(hexInput(), { target: { value: '#ff000080' } })
      fireEvent.keyDown(hexInput(), { key: 'Enter' })
      expect(activeColor(service)).toBe('#ff000080')
      expect(hexInput().value).toBe('#FF0000')
      expect(alphaInput().value).toBe('128')
    })

    it('applies an 8-digit hex without #, trimmed and in any case', () => {
      const service = setup()
      fireEvent.change(hexInput(), { target: { value: ' 1A2B3C4D ' } })
      fireEvent.keyDown(hexInput(), { key: 'Enter' })
      expect(activeColor(service)).toBe('#1a2b3c4d')
      expect(hexInput().getAttribute('aria-invalid')).toBe('false')
    })

    it.each(['#1234567', '#123456789', '##123456'])('rejects %s', (text) => {
      const service = setup()
      fireEvent.change(hexInput(), { target: { value: text } })
      fireEvent.keyDown(hexInput(), { key: 'Enter' })
      expect(activeColor(service)).toBe('#000000ff')
      expect(hexInput().getAttribute('aria-invalid')).toBe('true')
    })

    it('marks an invalid hex on blur', () => {
      const service = setup()
      fireEvent.focus(hexInput())
      fireEvent.change(hexInput(), { target: { value: 'xyz' } })
      fireEvent.blur(hexInput())
      expect(activeColor(service)).toBe('#000000ff')
      expect(hexInput().getAttribute('aria-invalid')).toBe('true')
    })

    it('restores the current value on Escape', () => {
      const service = setup()
      fireEvent.change(hexInput(), { target: { value: '#12' } })
      fireEvent.keyDown(hexInput(), { key: 'Enter' })
      fireEvent.keyDown(hexInput(), { key: 'Escape' })
      expect(hexInput().value).toBe('#000000')
      expect(hexInput().getAttribute('aria-invalid')).toBe('false')
      expect(hexInput().hasAttribute('aria-describedby')).toBe(false)
      expect(activeColor(service)).toBe('#000000ff')
    })

    it('keeps the typed text while focused when the color changes outside', () => {
      const service = setup()
      fireEvent.focus(hexInput())
      fireEvent.change(hexInput(), { target: { value: '#ab' } })
      act(() => {
        service.setActiveColor('#ff0000ff')
      })
      expect(hexInput().value).toBe('#ab')
    })

    it('shows the active color when not focused after an outside change', () => {
      const service = setup()
      fireEvent.focus(hexInput())
      fireEvent.change(hexInput(), { target: { value: 'nope' } })
      fireEvent.blur(hexInput())
      act(() => {
        service.setActiveColor('#ff0000ff')
      })
      expect(hexInput().value).toBe('#FF0000')
      expect(hexInput().getAttribute('aria-invalid')).toBe('false')
    })

    it('drops a bad edit for good when another color is picked and the first comes back', () => {
      setup()
      fireEvent.focus(hexInput())
      fireEvent.change(hexInput(), { target: { value: 'nope' } })
      fireEvent.blur(hexInput())
      fireEvent.click(screen.getByRole('button', { name: 'Use color #d32f2fff' }))
      expect(hexInput().value).toBe('#D32F2F')
      fireEvent.click(screen.getByRole('button', { name: 'Use color #000000ff' }))
      expect(hexInput().value).toBe('#000000')
      expect(hexInput().getAttribute('aria-invalid')).toBe('false')
    })

    it('resets after a bad edit when a swatch of the same color is picked', () => {
      const service = setup()
      fireEvent.focus(hexInput())
      fireEvent.change(hexInput(), { target: { value: 'nope' } })
      fireEvent.blur(hexInput())
      expect(hexInput().getAttribute('aria-invalid')).toBe('true')
      fireEvent.click(screen.getByRole('button', { name: 'Use color #000000ff' }))
      expect(activeColor(service)).toBe('#000000ff')
      expect(hexInput().value).toBe('#000000')
      expect(hexInput().getAttribute('aria-invalid')).toBe('false')
    })

    it('resets after a bad edit when the alpha changes', () => {
      setup()
      fireEvent.focus(hexInput())
      fireEvent.change(hexInput(), { target: { value: 'nope' } })
      fireEvent.blur(hexInput())
      fireEvent.change(alphaInput(), { target: { value: '128' } })
      expect(hexInput().value).toBe('#000000')
      expect(hexInput().getAttribute('aria-invalid')).toBe('false')
    })
  })

  describe('alpha field', () => {
    it('has numeric input mode, a name and no autocomplete', () => {
      setup()
      expect(alphaInput().getAttribute('inputmode')).toBe('numeric')
      expect(alphaInput().name).toBe('alpha')
      expect(alphaInput().getAttribute('autocomplete')).toBe('off')
    })

    it.each(['1e2', ' 12 ', '0x10'])('ignores the non-plain value %j', (value) => {
      const service = setup()
      const before = activeColor(service)
      fireEvent.change(alphaInput(), { target: { value } })
      fireEvent.blur(alphaInput())
      expect(activeColor(service)).toBe(before)
    })

    it('sets the alpha from a valid value', () => {
      const service = setup()
      fireEvent.change(alphaInput(), { target: { value: '128' } })
      expect(activeColor(service)).toBe('#00000080')
    })

    it('ignores an out-of-range value and clamps it on blur', () => {
      const service = setup()
      act(() => {
        service.setActiveColor('#00000010')
      })
      fireEvent.change(alphaInput(), { target: { value: '300' } })
      expect(activeColor(service)).toBe('#00000010')
      fireEvent.blur(alphaInput())
      expect(activeColor(service)).toBe('#000000ff')
      expect(alphaInput().value).toBe('255')
    })

    it('restores the current value when blurred empty', () => {
      const service = setup()
      act(() => {
        service.setActiveColor('#00000040')
      })
      fireEvent.change(alphaInput(), { target: { value: '' } })
      fireEvent.blur(alphaInput())
      expect(activeColor(service)).toBe('#00000040')
      expect(alphaInput().value).toBe('64')
    })
  })

  describe('tabs', () => {
    it('selects Palette first and switches on click', () => {
      setup()
      expect(tab('Palette').getAttribute('aria-selected')).toBe('true')
      expect(tab('Recent').getAttribute('aria-selected')).toBe('false')
      fireEvent.click(tab('Recent'))
      expect(tab('Recent').getAttribute('aria-selected')).toBe('true')
      expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(tab('Recent').id)
    })

    it('moves and selects with the arrow, Home and End keys', () => {
      setup()
      tab('Palette').focus()
      fireEvent.keyDown(tab('Palette'), { key: 'ArrowRight' })
      expect(tab('Recent').getAttribute('aria-selected')).toBe('true')
      expect(tab('Recent').tabIndex).toBe(0)
      expect(tab('Palette').tabIndex).toBe(-1)
      expect(document.activeElement).toBe(tab('Recent'))
      fireEvent.keyDown(tab('Recent'), { key: 'ArrowRight' })
      expect(tab('Palette').getAttribute('aria-selected')).toBe('true')
      fireEvent.keyDown(tab('Palette'), { key: 'ArrowLeft' })
      expect(tab('Recent').getAttribute('aria-selected')).toBe('true')
      fireEvent.keyDown(tab('Recent'), { key: 'Home' })
      expect(tab('Palette').getAttribute('aria-selected')).toBe('true')
      fireEvent.keyDown(tab('Palette'), { key: 'End' })
      expect(tab('Recent').getAttribute('aria-selected')).toBe('true')
    })
  })

  describe('recent tab', () => {
    it('shows the empty text before anything is drawn', () => {
      setup()
      fireEvent.click(tab('Recent'))
      expect(screen.getByText('Colors you draw with show here.')).toBeTruthy()
    })

    it('shows a swatch after painting, newest first, without remove buttons', () => {
      const service = setup()
      act(() => service.clearPalette())
      act(() => {
        service.setActiveColor('#ff0000ff')
        service.beginStroke({ x: 0, y: 0 })
        service.endStroke()
        service.setActiveColor('#00ff00ff')
        service.beginStroke({ x: 1, y: 0 })
        service.endStroke()
      })
      fireEvent.click(tab('Recent'))
      const picks = screen.getAllByRole('button', { name: /^Use color/ })
      expect(picks.map((b) => b.getAttribute('aria-label'))).toEqual([
        'Use color #00ff00ff',
        'Use color #ff0000ff',
      ])
      fireEvent.click(screen.getByRole('button', { name: 'Use color #ff0000ff' }))
      expect(activeColor(service)).toBe('#ff0000ff')
    })

    it('does not remove a recent color on Delete or Backspace', () => {
      const service = setup({ load: () => ['#000000ff'], save: () => undefined })
      const before = palette(service)
      fireEvent.click(tab('Recent'))
      const recent = swatch('#000000ff')
      recent.focus()
      fireEvent.keyDown(recent, { key: 'Delete' })
      fireEvent.keyDown(recent, { key: 'Backspace' })
      expect(palette(service)).toEqual(before)
      expect(document.activeElement).toBe(recent)
    })

    it('shows the recent colors the service starts with', () => {
      setup({ load: () => ['#123456ff', '#abcdef80'], save: () => undefined })
      fireEvent.click(tab('Recent'))
      expect(screen.getByRole('button', { name: 'Use color #123456ff' })).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Use color #abcdef80' })).toBeTruthy()
    })

    it('shows the hex in a tooltip after hovering a swatch', () => {
      vi.useFakeTimers()
      try {
        setup({ load: () => ['#123456ff'], save: () => undefined })
        fireEvent.click(tab('Recent'))
        fireEvent.pointerEnter(screen.getByRole('button', { name: 'Use color #123456ff' }), {
          pointerType: 'mouse',
        })
        act(() => vi.advanceTimersByTime(400))
        expect(screen.getByRole('tooltip').textContent).toBe('#123456ff')
      } finally {
        vi.useRealTimers()
      }
    })
  })

  describe('clear palette', () => {
    it('clears after Clear palette and moves focus to Add', () => {
      const service = setup()
      fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
      expect(screen.getByText(QUESTION)).toBeTruthy()
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }))
      const confirm = screen.getByRole('button', { name: 'Clear palette' })
      expect(confirm.classList.contains('btn--danger')).toBe(true)
      expect(confirm.classList.contains('palette__danger')).toBe(false)
      fireEvent.click(confirm)
      expect(service.getSnapshot().document.palette).toEqual([])
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add current color' }))
      expect(screen.getByRole('button', { name: 'Clear' }).hasAttribute('disabled')).toBe(true)
    })

    it('keeps the palette after Cancel or Escape', () => {
      const service = setup()
      const before = service.getSnapshot().document.palette
      fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
      expect(screen.queryByText(QUESTION)).toBeNull()
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Clear' }))
      fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
      fireEvent.keyDown(screen.getByRole('button', { name: 'Cancel' }), { key: 'Escape' })
      expect(screen.queryByText(QUESTION)).toBeNull()
      expect(service.getSnapshot().document.palette).toEqual(before)
      expect(before.length).toBeGreaterThan(0)
    })

    it('disables Clear when the palette is empty', () => {
      const service = setup()
      act(() => service.clearPalette())
      expect(screen.getByRole('button', { name: 'Clear' }).hasAttribute('disabled')).toBe(true)
    })

    it('returns focus to Clear after Escape', () => {
      setup()
      fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
      fireEvent.keyDown(screen.getByRole('button', { name: 'Cancel' }), { key: 'Escape' })
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Clear' }))
    })

    it('closes the question and focuses Add when the last color is removed', () => {
      const service = setup()
      act(() => {
        service.clearPalette()
        service.addPaletteColor('#000000ff')
      })
      fireEvent.click(button('Clear'))
      expect(screen.getByText(QUESTION)).toBeTruthy()
      swatch('#000000ff').focus()
      fireEvent.keyDown(swatch('#000000ff'), { key: 'Delete' })
      expect(service.getSnapshot().document.palette).toEqual([])
      expect(screen.queryByText(QUESTION)).toBeNull()
      expect(button('Clear').hasAttribute('disabled')).toBe(true)
      expect(document.activeElement).not.toBe(document.body)
      expect(document.activeElement).toBe(button('Add current color'))
    })

    it('closes the question when the palette is emptied elsewhere', () => {
      const service = setup()
      fireEvent.click(button('Clear'))
      act(() => {
        for (const hex of service.getSnapshot().document.palette) service.removePaletteColor(hex)
      })
      expect(screen.queryByText(QUESTION)).toBeNull()
      expect(button('Clear').hasAttribute('disabled')).toBe(true)
    })
  })

  it('locks palette controls with a lock tooltip during a shared session', () => {
    vi.useFakeTimers()
    const service = setup()
    act(() => service.setSessionLock(true))
    const locked = screen.getByRole('button', { name: 'Add current color' })
    expect(locked.hasAttribute('disabled')).toBe(false)
    expect(locked.getAttribute('aria-disabled')).toBe('true')
    fireEvent.pointerEnter(locked, { pointerType: 'mouse' })
    act(() => vi.advanceTimersByTime(400))
    expect(screen.getByRole('tooltip').textContent).toBe('Locked during a shared session')
    expect(
      screen.getByRole('button', { name: 'Use color #000000ff' }).hasAttribute('disabled'),
    ).toBe(false)
  })

  it('ignores locked palette controls and tells why on keyboard focus', () => {
    const service = setup()
    const before = palette(service)
    act(() => service.setSessionLock(true))
    const add = screen.getByRole('button', { name: 'Add current color' })
    fireEvent.click(add)
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(palette(service)).toEqual(before)
    expect(screen.queryByText(QUESTION)).toBeNull()
    act(() => add.focus())
    expect(screen.getByRole('tooltip').textContent).toBe('Locked during a shared session')
  })
})
