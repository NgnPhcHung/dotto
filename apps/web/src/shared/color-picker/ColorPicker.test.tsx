// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ColorPicker } from './ColorPicker.tsx'

const rect = (left: number, top: number, width: number, height: number): DOMRect =>
  ({
    top,
    left,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  }) as DOMRect

const getSquare = () => screen.getByRole('slider', { name: 'Saturation and brightness' })

const getHue = () => screen.getByRole('slider', { name: 'Hue' }) as HTMLInputElement

/** Gives the square a 100x100 box at (10, 20) and a stub pointer capture. */
const prepareSquare = () => {
  const square = getSquare()
  square.setPointerCapture = vi.fn()
  vi.spyOn(square, 'getBoundingClientRect').mockReturnValue(rect(10, 20, 100, 100))
  return square
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('ColorPicker', () => {
  it('renders saturation, brightness and hue from the value', () => {
    render(<ColorPicker value="#336699" onChange={() => undefined} />)
    const square = getSquare()
    expect(square.getAttribute('aria-valuetext')).toBe('Saturation 67%, brightness 60%')
    expect(square.getAttribute('aria-valuenow')).toBe('67')
    expect(square.getAttribute('aria-valuemin')).toBe('0')
    expect(square.getAttribute('aria-valuemax')).toBe('100')
    expect(square.tabIndex).toBe(0)
    expect(getHue().value).toBe('210')
  })

  it('accepts an 8-digit value and ignores its alpha', () => {
    render(<ColorPicker value="#33669980" onChange={() => undefined} />)
    expect(getSquare().getAttribute('aria-valuetext')).toBe('Saturation 67%, brightness 60%')
  })

  it('ArrowRight raises saturation by 1%', () => {
    const onChange = vi.fn()
    render(<ColorPicker value="#336699" onChange={onChange} />)
    fireEvent.keyDown(getSquare(), { key: 'ArrowRight' })
    expect(onChange).toHaveBeenLastCalledWith('#316599')
    expect(getSquare().getAttribute('aria-valuetext')).toBe('Saturation 68%, brightness 60%')
  })

  it('Shift+ArrowUp raises brightness by 10%', () => {
    const onChange = vi.fn()
    render(<ColorPicker value="#804040" onChange={onChange} />)
    fireEvent.keyDown(getSquare(), { key: 'ArrowUp', shiftKey: true })
    expect(onChange).toHaveBeenLastCalledWith('#994d4d')
    expect(getSquare().getAttribute('aria-valuetext')).toBe('Saturation 50%, brightness 60%')
  })

  it('a hue range change calls onChange with the new hue', () => {
    const onChange = vi.fn()
    render(<ColorPicker value="#ff0000" onChange={onChange} />)
    fireEvent.change(getHue(), { target: { value: '120' } })
    expect(onChange).toHaveBeenLastCalledWith('#00ff00')
  })

  it('pointer down and move on the square pick saturation and brightness', () => {
    const onChange = vi.fn()
    render(<ColorPicker value="#ff0000" onChange={onChange} />)
    const square = prepareSquare()

    fireEvent.pointerDown(square, { pointerId: 1, button: 0, clientX: 110, clientY: 70 })
    expect(square.setPointerCapture).toHaveBeenCalledWith(1)
    expect(onChange).toHaveBeenLastCalledWith('#800000')

    fireEvent.pointerMove(square, { pointerId: 1, clientX: 60, clientY: 20 })
    expect(onChange).toHaveBeenLastCalledWith('#ff8080')

    fireEvent.pointerUp(square, { pointerId: 1 })
    onChange.mockClear()
    fireEvent.pointerMove(square, { pointerId: 1, clientX: 10, clientY: 120 })
    expect(onChange).not.toHaveBeenCalled()
  })

  it('keeps the hue when dragged to black and back', () => {
    const onChange = vi.fn()
    const view = render(<ColorPicker value="#00ff00" onChange={onChange} />)
    const square = prepareSquare()

    fireEvent.pointerDown(square, { pointerId: 1, button: 0, clientX: 110, clientY: 120 })
    expect(onChange).toHaveBeenLastCalledWith('#000000')
    view.rerender(<ColorPicker value="#000000" onChange={onChange} />)
    expect(getHue().value).toBe('120')

    fireEvent.pointerMove(square, { pointerId: 1, clientX: 110, clientY: 20 })
    expect(onChange).toHaveBeenLastCalledWith('#00ff00')
  })

  it('updates when the value changes from outside', () => {
    const view = render(<ColorPicker value="#336699" onChange={() => undefined} />)
    view.rerender(<ColorPicker value="#804040" onChange={() => undefined} />)
    expect(getSquare().getAttribute('aria-valuetext')).toBe('Saturation 50%, brightness 50%')
    expect(getHue().value).toBe('0')
  })

  it('keeps the hue when the value from outside is gray', () => {
    const view = render(<ColorPicker value="#00ff00" onChange={() => undefined} />)
    view.rerender(<ColorPicker value="#808080" onChange={() => undefined} />)
    expect(getSquare().getAttribute('aria-valuetext')).toBe('Saturation 0%, brightness 50%')
    expect(getHue().value).toBe('120')
  })
})
