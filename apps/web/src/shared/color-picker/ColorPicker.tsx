import {
  type ChangeEvent,
  type CSSProperties,
  type JSX,
  type KeyboardEvent,
  type PointerEvent,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { type Hsv, hsvToRgb, parseRgbHex, rgbToHsv, toRgbHex } from './hsv.ts'
import './color-picker.css'

export type ColorPickerProps = {
  value: string
  onChange: (hex: string) => void
}

const FALLBACK: Hsv = { h: 0, s: 0, v: 0 }

const SQUARE_KEYS: Record<string, { axis: 's' | 'v'; sign: number }> = {
  ArrowLeft: { axis: 's', sign: -1 },
  ArrowRight: { axis: 's', sign: 1 },
  ArrowDown: { axis: 'v', sign: -1 },
  ArrowUp: { axis: 'v', sign: 1 },
}

const clamp01 = (n: number): number => Math.max(0, Math.min(n, 1))

const toHex = (hsv: Hsv): string => toRgbHex(hsvToRgb(hsv))

const percent = (n: number): number => Math.round(n * 100)

/** Reads a hex value as HSV; a gray, black or white value has no hue, so `hue` is kept. */
const fromHex = (hex: string, hue: number): Hsv | undefined => {
  const rgb = parseRgbHex(hex)
  if (!rgb) return undefined
  const hsv = rgbToHsv(rgb)
  return hsv.s === 0 ? { ...hsv, h: hue } : hsv
}

/**
 * HSV color picker: a saturation/brightness square and a hue bar, always visible.
 *
 * Hue, saturation and brightness live in internal state, so moving to black or gray keeps the
 * hue. A new `value` from outside replaces that state only when its color differs from the
 * current one. `onChange` gets lowercase `#rrggbb` and is called only when the color changes.
 */
export function ColorPicker({ value, onChange }: ColorPickerProps): JSX.Element {
  const [hsv, setHsv] = useState<Hsv>(() => fromHex(value, 0) ?? FALLBACK)
  const hsvRef = useRef(hsv)
  const draggingRef = useRef(false)

  useLayoutEffect(() => {
    const current = hsvRef.current
    const next = fromHex(value, current.h)
    if (!next || toHex(next) === toHex(current)) return
    hsvRef.current = next
    setHsv(next)
  }, [value])

  const commit = (next: Hsv): void => {
    const previousHex = toHex(hsvRef.current)
    hsvRef.current = next
    setHsv(next)
    const hex = toHex(next)
    if (hex !== previousHex) onChange(hex)
  }

  const pickAt = (event: PointerEvent<HTMLDivElement>): void => {
    const rect = event.currentTarget.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return
    commit({
      ...hsvRef.current,
      s: clamp01((event.clientX - rect.left) / rect.width),
      v: 1 - clamp01((event.clientY - rect.top) / rect.height),
    })
  }

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    draggingRef.current = true
    pickAt(event)
  }

  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    if (draggingRef.current) pickAt(event)
  }

  const endDrag = (): void => {
    draggingRef.current = false
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const key = SQUARE_KEYS[event.key]
    if (!key) return
    event.preventDefault()
    const current = hsvRef.current
    const step = (event.shiftKey ? 10 : 1) * key.sign
    commit({ ...current, [key.axis]: clamp01((percent(current[key.axis]) + step) / 100) })
  }

  const onHueChange = (event: ChangeEvent<HTMLInputElement>): void => {
    commit({ ...hsvRef.current, h: Number(event.target.value) })
  }

  const saturation = percent(hsv.s)
  const brightness = percent(hsv.v)
  const hue = Math.round(hsv.h) % 360
  const style = { '--color-picker-hue': hue } as CSSProperties

  return (
    <div className="color-picker" style={style}>
      <div
        className="color-picker__square"
        role="slider"
        tabIndex={0}
        aria-label="Saturation and brightness"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={saturation}
        aria-valuetext={`Saturation ${saturation}%, brightness ${brightness}%`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
        onKeyDown={onKeyDown}
      >
        <span
          className="color-picker__marker"
          aria-hidden="true"
          style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: toHex(hsv) }}
        />
      </div>
      <input
        className="color-picker__hue"
        type="range"
        min={0}
        max={359}
        step={1}
        value={hue}
        aria-label="Hue"
        onChange={onHueChange}
      />
    </div>
  )
}
