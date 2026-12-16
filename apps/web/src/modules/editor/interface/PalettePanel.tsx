import { LIMITS } from '@dotto/contract'
import {
  type ChangeEvent,
  type CSSProperties,
  type JSX,
  type KeyboardEvent,
  type Ref,
  useId,
  useRef,
  useState,
} from 'react'
import { flushSync } from 'react-dom'
import { ColorPicker } from '../../../shared/color-picker/ColorPicker.tsx'
import { Tooltip } from '../../../shared/tooltip/Tooltip.tsx'
import { useEditorService } from './EditorContext.tsx'
import { LockTip } from './LockTip.tsx'
import { useEditorState } from './use-editor-state.ts'
import './palette-panel.css'

type Tab = 'palette' | 'recent'

const TABS: readonly { id: Tab; label: string }[] = [
  { id: 'palette', label: 'Palette' },
  { id: 'recent', label: 'Recent' },
]

/** Six digits keep the current alpha; eight digits (`RRGGBBAA`) set it too. */
const HEX_INPUT = /^#?([0-9a-f]{6}(?:[0-9a-f]{2})?)$/i

/** Plain 1-3 digit integers only, so `1e2`, ` 12 ` and `0x10` are rejected. */
const ALPHA_INPUT = /^\d{1,3}$/
const HEX_ERROR = 'Use 6 or 8 hex digits, like #1A2B3C or #1A2B3C80.'

/**
 * Text typed in the Hex field that is not applied yet. `base` is the active RGB the edit belongs
 * to: once the field is blurred and the active color moves away from it, the edit is dropped.
 */
type HexEdit = { text: string; base: string; invalid: boolean }

const toAlphaHex = (alpha: number): string => alpha.toString(16).padStart(2, '0')

const alphaOf = (hex: string): number => Number.parseInt(hex.slice(7, 9), 16)

const isSeeThrough = (hex: string): boolean => alphaOf(hex) < 255

/** Whole percent, capped at 99 so a see-through color never reads as 100%. */
const alphaPercent = (alpha: number): number => Math.min(99, Math.round((alpha / 255) * 100))

/** `--swatch` is the color with its alpha; `--swatch-solid` is the same color fully opaque. */
const swatchStyle = (hex: string): CSSProperties =>
  ({ '--swatch': hex, '--swatch-solid': hex.slice(0, 7) }) as CSSProperties

/** A see-through color gets the split modifier: solid on the left, see-through on the right. */
const swatchClass = (base: string, hex: string, selected = false): string =>
  [base, selected && `${base}--selected`, isSeeThrough(hex) && `${base}--split`]
    .filter(Boolean)
    .join(' ')

type SwatchProps = {
  hex: string
  selected: boolean
  onPick: () => void
  /** Called on Delete or Backspace; a swatch without it cannot be removed from the keyboard. */
  onRemove?: () => void
  ref?: Ref<HTMLButtonElement>
}

const Swatch = ({ hex, selected, onPick, onRemove, ref }: SwatchProps): JSX.Element => {
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (!onRemove || (event.key !== 'Delete' && event.key !== 'Backspace')) return
    event.preventDefault()
    onRemove()
  }

  return (
    <Tooltip content={hex} placement="top">
      <button
        ref={ref}
        type="button"
        className={swatchClass('palette__pick', hex, selected)}
        aria-label={`Use color ${hex}`}
        aria-keyshortcuts={onRemove ? 'Delete Backspace' : undefined}
        style={swatchStyle(hex)}
        onClick={onPick}
        onKeyDown={onRemove ? onKeyDown : undefined}
      />
    </Tooltip>
  )
}

const nextTab = (key: string, current: Tab): Tab | undefined => {
  const index = TABS.findIndex((t) => t.id === current)
  if (key === 'ArrowRight') return TABS[(index + 1) % TABS.length]?.id
  if (key === 'ArrowLeft') return TABS[(index - 1 + TABS.length) % TABS.length]?.id
  if (key === 'Home') return TABS[0]?.id
  if (key === 'End') return TABS.at(-1)?.id
  return undefined
}

export function PalettePanel(): JSX.Element {
  const service = useEditorService()
  const { activeColor, document: doc, recentColors, sessionLocked: locked } = useEditorState()
  const rgb = activeColor.slice(0, 7)
  const alphaHex = activeColor.slice(7, 9)
  const alpha = alphaOf(activeColor)

  const id = useId()
  const hexErrorId = `${id}-hex-error`
  const tabId = (tab: Tab): string => `${id}-tab-${tab}`
  const panelId = (tab: Tab): string => `${id}-panel-${tab}`

  const [hexEdit, setHexEdit] = useState<HexEdit | null>(null)
  const [hexFocused, setHexFocused] = useState(false)
  const [alphaDraft, setAlphaDraft] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('palette')
  const [confirmingClear, setConfirmingClear] = useState(false)

  const tabRefs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({})
  const addRef = useRef<HTMLButtonElement>(null)
  const clearRef = useRef<HTMLButtonElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const swatchRefs = useRef(new Map<string, HTMLButtonElement>())

  if (hexEdit && !hexFocused && hexEdit.base !== rgb) setHexEdit(null)
  if (confirmingClear && doc.palette.length === 0) setConfirmingClear(false)
  const hexInvalid = hexEdit?.invalid ?? false
  const inPalette = doc.palette.includes(activeColor)

  /** Sets the active color from a control other than the Hex field, dropping any pending edit. */
  const pick = (hex: string): void => {
    setHexEdit(null)
    service.setActiveColor(hex)
  }

  const setAlpha = (value: number): void => {
    pick(`${rgb}${toAlphaHex(value)}`)
  }

  const commitHex = (): void => {
    if (!hexEdit) return
    const match = HEX_INPUT.exec(hexEdit.text.trim())
    if (!match) {
      setHexEdit({ ...hexEdit, base: rgb, invalid: true })
      return
    }
    const digits = match[1] ?? ''
    service.setActiveColor(digits.length === 8 ? `#${digits}` : `#${digits}${alphaHex}`)
    setHexEdit(null)
  }

  const onHexKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') {
      event.preventDefault()
      commitHex()
    } else if (event.key === 'Escape') {
      setHexEdit(null)
    }
  }

  const onAlphaChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const text = event.target.value
    setAlphaDraft(text)
    if (!ALPHA_INPUT.test(text)) return
    const value = Number(text)
    if (value <= 255) setAlpha(value)
  }

  const onAlphaBlur = (): void => {
    if (alphaDraft === null) return
    if (ALPHA_INPUT.test(alphaDraft)) setAlpha(Math.min(255, Number(alphaDraft)))
    setAlphaDraft(null)
  }

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    const next = nextTab(event.key, tab)
    if (!next) return
    event.preventDefault()
    setTab(next)
    tabRefs.current[next]?.focus()
  }

  const openConfirm = (): void => {
    flushSync(() => setConfirmingClear(true))
    cancelRef.current?.focus()
  }

  /** Returns focus to Clear, or to Add when Clear is disabled because the palette is empty. */
  const closeConfirm = (): void => {
    flushSync(() => setConfirmingClear(false))
    const clear = clearRef.current
    const target = clear && !clear.disabled ? clear : addRef.current
    target?.focus()
  }

  const confirmClear = (): void => {
    service.clearPalette()
    closeConfirm()
  }

  /**
   * Removes a swatch from the keyboard. Its button unmounts, so focus moves to the swatch that
   * takes its place, else the previous one, else Add when the palette is now empty.
   */
  const removeSwatch = (hex: string): void => {
    const index = doc.palette.indexOf(hex)
    const neighbor = doc.palette[index + 1] ?? doc.palette[index - 1]
    flushSync(() => service.removePaletteColor(hex))
    const target = (neighbor ? swatchRefs.current.get(neighbor) : undefined) ?? addRef.current
    target?.focus()
  }

  /** Remove turns disabled once the color is gone, so focus moves to Add, which can undo it. */
  const removeActive = (): void => {
    flushSync(() => service.removePaletteColor(activeColor))
    addRef.current?.focus()
  }

  const onConfirmKeyDown = (event: KeyboardEvent<HTMLFieldSetElement>): void => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    closeConfirm()
  }

  return (
    <section aria-labelledby={`${id}-heading`} className="palette">
      <h2 id={`${id}-heading`} className="panel-heading">
        Color
      </h2>
      <div className="palette__card">
        <ColorPicker value={rgb} onChange={(hex) => pick(`${hex}${alphaHex}`)} />

        <div className="palette__fields">
          <span className="palette__preview" aria-hidden="true">
            {alpha < 255 && <span className="palette__alpha-tag">{alphaPercent(alpha)}%</span>}
            <span
              className={swatchClass('palette__chip', activeColor)}
              style={swatchStyle(activeColor)}
            />
          </span>
          <label className="palette__field palette__field--hex">
            <span className="palette__caption">Hex</span>
            <input
              type="text"
              className="palette__input"
              aria-label="Hex"
              aria-invalid={hexInvalid}
              aria-describedby={hexInvalid ? hexErrorId : undefined}
              spellCheck={false}
              autoComplete="off"
              value={hexEdit?.text ?? rgb.toUpperCase()}
              onFocus={() => setHexFocused(true)}
              onChange={(event) =>
                setHexEdit({
                  text: event.target.value,
                  base: hexEdit?.base ?? rgb,
                  invalid: false,
                })
              }
              onKeyDown={onHexKeyDown}
              onBlur={() => {
                setHexFocused(false)
                commitHex()
              }}
            />
          </label>
          <label className="palette__field palette__field--alpha">
            <span className="palette__caption">Alpha</span>
            <input
              type="number"
              className="palette__input"
              aria-label="Alpha"
              min={0}
              max={255}
              step={1}
              value={alphaDraft ?? String(alpha)}
              onChange={onAlphaChange}
              onBlur={onAlphaBlur}
            />
          </label>
        </div>
        {hexInvalid && (
          <p id={hexErrorId} role="alert" className="palette__error">
            {HEX_ERROR}
          </p>
        )}
      </div>

      <div className="palette__card">
        <div className="palette__tabs" role="tablist" aria-label="Swatches">
          {TABS.map(({ id: tabKey, label }) => (
            <button
              key={tabKey}
              ref={(node) => {
                tabRefs.current[tabKey] = node
              }}
              type="button"
              role="tab"
              id={tabId(tabKey)}
              className="palette__tab"
              aria-selected={tab === tabKey}
              aria-controls={panelId(tabKey)}
              tabIndex={tab === tabKey ? 0 : -1}
              onClick={() => setTab(tabKey)}
              onKeyDown={onTabKeyDown}
            >
              {label}
            </button>
          ))}
        </div>

        <div
          className="palette__tabpanel"
          role="tabpanel"
          id={panelId('palette')}
          aria-labelledby={tabId('palette')}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: the ARIA tabs pattern makes a tabpanel focusable
          tabIndex={0}
          hidden={tab !== 'palette'}
        >
          <div className="palette__actions">
            <LockTip locked={locked}>
              <button
                ref={addRef}
                type="button"
                className="btn palette__add"
                disabled={locked || inPalette || doc.palette.length >= LIMITS.maxPalette}
                onClick={() => service.addPaletteColor(activeColor)}
              >
                Add current color
              </button>
            </LockTip>
            <LockTip locked={locked}>
              <button
                type="button"
                className="btn palette__remove"
                aria-label="Remove color"
                disabled={locked || !inPalette}
                onClick={removeActive}
              >
                Remove
              </button>
            </LockTip>
          </div>
          {doc.palette.length > 0 && (
            <ul className="palette__swatches">
              {doc.palette.map((hex) => (
                <li key={hex} className="palette__swatch">
                  <Swatch
                    ref={(node) => {
                      if (node) swatchRefs.current.set(hex, node)
                      else swatchRefs.current.delete(hex)
                    }}
                    hex={hex}
                    selected={hex === activeColor}
                    onPick={() => pick(hex)}
                    onRemove={locked ? undefined : () => removeSwatch(hex)}
                  />
                </li>
              ))}
            </ul>
          )}
          {confirmingClear ? (
            <fieldset
              className="palette__footer palette__confirm"
              aria-labelledby={`${id}-clear-question`}
              onKeyDown={onConfirmKeyDown}
            >
              <span id={`${id}-clear-question`} className="palette__question">
                Clear palette? This cannot be undone.
              </span>
              <LockTip locked={locked}>
                <button
                  type="button"
                  className="btn palette__danger"
                  disabled={locked}
                  onClick={confirmClear}
                >
                  Yes
                </button>
              </LockTip>
              <button ref={cancelRef} type="button" className="btn" onClick={closeConfirm}>
                Cancel
              </button>
            </fieldset>
          ) : (
            <div className="palette__footer">
              <LockTip locked={locked}>
                <button
                  ref={clearRef}
                  type="button"
                  className="btn"
                  disabled={locked || doc.palette.length === 0}
                  onClick={openConfirm}
                >
                  Clear
                </button>
              </LockTip>
            </div>
          )}
        </div>

        <div
          className="palette__tabpanel"
          role="tabpanel"
          id={panelId('recent')}
          aria-labelledby={tabId('recent')}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: the ARIA tabs pattern makes a tabpanel focusable
          tabIndex={0}
          hidden={tab !== 'recent'}
        >
          {recentColors.length === 0 ? (
            <p className="palette__empty">Colors you draw with show here.</p>
          ) : (
            <ul className="palette__swatches">
              {recentColors.map((hex) => (
                <li key={hex} className="palette__swatch">
                  <Swatch hex={hex} selected={hex === activeColor} onPick={() => pick(hex)} />
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  )
}
