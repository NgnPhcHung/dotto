import {
  type CSSProperties,
  type JSX,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import { parseRgbHex, toRgbHex } from '../../../shared/color-picker/hsv.ts'
import { Dialog } from '../../../shared/dialog/Dialog.tsx'
import { Toilet } from '../../../shared/toilet/Toilet.tsx'
import {
  DEFAULT_EXPORT_BACKGROUND,
  type ExportBackground,
  exportPngBytes,
  exportPngFile,
  exportSpriteSheetBytes,
  exportSpriteSheetFile,
  MAX_PNG_SIDE,
} from '../../export/export.public.ts'
import { type EditorDocument, frameCount } from '../domain/layer.ts'
import './export-dialog.css'

export type ExportChoices = {
  readonly what: 'frame' | 'sheet'
  /** The scale the user picked; the dialog falls back to a smaller one when it does not fit. */
  readonly scale: number
  readonly background: 'transparent' | 'color'
  /** Lowercase `#rrggbb`. */
  readonly color: string
}

export const DEFAULT_EXPORT_CHOICES: ExportChoices = {
  what: 'frame',
  scale: 1,
  background: 'transparent',
  color: toRgbHex(DEFAULT_EXPORT_BACKGROUND),
}

type Props = {
  document: EditorDocument
  activeFrame: number
  choices: ExportChoices
  onChoicesChange: (choices: ExportChoices) => void
  onClose: () => void
  /** The button that opened the dialog; focus goes back to it on close. */
  returnFocus?: RefObject<HTMLElement | null>
}

const SCALES = [1, 2, 4, 8, 16] as const
const EXPORT_FAILED = 'Could not create the file. Try again, or try a smaller scale.'
const HEX_ERROR = 'Use 6 hex digits, like #1A2B3C.'
const HEX_INPUT = /^#?([0-9a-f]{6})$/i
/** Waits for a pause in quick changes (such as switching frames) before encoding a preview. */
const PREVIEW_DELAY_MS = 100
/**
 * Base pixels (width x height at scale 1) above which the preview is not encoded, so the dialog
 * stays fast on very large images.
 */
const PREVIEW_MAX_PIXELS = 1024 * 1024
const PREVIEW_OFF = 'Preview is off for very large images.'

type Size = { readonly w: number; readonly h: number }

/** A preview image with the choices it was made for, so its text and shape match what it shows. */
type Preview = { readonly url: string; readonly alt: string; readonly size: Size }

const sheetGrid = (frames: number): { cols: number; rows: number } => {
  const cols = Math.ceil(Math.sqrt(frames))
  return { cols, rows: Math.ceil(frames / cols) }
}

const toBackground = (hex: string | null): ExportBackground =>
  hex === null ? null : (parseRgbHex(hex) ?? DEFAULT_EXPORT_BACKGROUND)

type Option<T> = { value: T; label: string; disabled?: boolean; chip?: ReactNode }

type SegmentedProps<T> = {
  label: string
  options: readonly Option<T>[]
  value: T | null
  onChange: (value: T) => void
  className: string
  describedBy?: string
  /** Receives the checked radio, for example to focus it when the dialog opens. */
  checkedRef?: RefObject<HTMLInputElement | null>
}

/**
 * Native radio inputs drawn as segments, so the browser gives the group one tab stop and arrow
 * keys that skip disabled options.
 */
function Segmented<T extends string | number>({
  label,
  options,
  value,
  onChange,
  className,
  describedBy,
  checkedRef,
}: SegmentedProps<T>): JSX.Element {
  const name = useId()
  return (
    <fieldset className="export-dialog__group" aria-describedby={describedBy}>
      <legend className="export-dialog__legend">{label}</legend>
      <div className={`export-dialog__segments ${className}`}>
        {options.map((option) => {
          const checked = option.value === value
          return (
            <label key={String(option.value)} className="export-dialog__segment">
              <input
                ref={checked ? checkedRef : undefined}
                type="radio"
                className="export-dialog__radio"
                name={name}
                checked={checked}
                disabled={option.disabled}
                onChange={() => onChange(option.value)}
              />
              {option.chip}
              {option.label}
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}

/**
 * Export panel: what to export, the scale and the background, with a preview at scale 1.
 * The choices live with the caller, so they survive closing and reopening the dialog.
 */
export function ExportDialog({
  document: doc,
  activeFrame,
  choices,
  onChoicesChange,
  onClose,
  returnFocus,
}: Props): JSX.Element {
  const [hexText, setHexText] = useState<string | null>(null)
  const [hexInvalid, setHexInvalid] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const [preview, setPreview] = useState<Preview | null>(null)
  const firstChoice = useRef<HTMLInputElement>(null)
  const hexInput = useRef<HTMLInputElement>(null)
  const id = useId()
  const hexErrorId = `${id}-hex-error`
  const scaleNoteId = `${id}-scale-note`

  const frames = frameCount(doc)
  const grid = sheetGrid(frames)
  const sheet = choices.what === 'sheet'
  const base: Size = sheet
    ? { w: doc.width * grid.cols, h: doc.height * grid.rows }
    : { w: doc.width, h: doc.height }
  const fits = (s: number): boolean => Math.max(base.w, base.h) * s <= MAX_PNG_SIDE
  const fitting = SCALES.filter((s) => fits(s) && s <= choices.scale)
  const scale = fitting.length > 0 ? Math.max(...fitting) : null
  const someOff = SCALES.some((s) => !fits(s))
  const previewOff = base.w * base.h > PREVIEW_MAX_PIXELS

  const update = (patch: Partial<ExportChoices>): void => {
    onChoicesChange({ ...choices, ...patch })
    setError(null)
  }

  const baseW = base.w
  const baseH = base.h
  useEffect(() => {
    if (previewOff) {
      setPreview(null)
      return
    }
    let live = true
    let url: string | null = null
    const timer = setTimeout(() => {
      const bytes = sheet
        ? exportSpriteSheetBytes(doc, 1, null)
        : exportPngBytes(doc, 1, activeFrame, null)
      bytes
        .then((result) => {
          if (!live) return
          if (!result.ok) {
            setPreview(null)
            return
          }
          url = URL.createObjectURL(new Blob([result.value], { type: 'image/png' }))
          setPreview({
            url,
            alt: sheet ? 'Preview of the sprite sheet' : 'Preview of the current frame',
            size: { w: baseW, h: baseH },
          })
        })
        .catch(() => {
          if (live) setPreview(null)
        })
    }, PREVIEW_DELAY_MS)
    return () => {
      live = false
      clearTimeout(timer)
      if (url) URL.revokeObjectURL(url)
    }
  }, [doc, activeFrame, sheet, baseW, baseH, previewOff])

  /**
   * Applies a pending Hex edit. Returns the color to export with, the current one when nothing
   * is pending, or null when the typed text is not a valid color.
   */
  const commitHex = (): string | null => {
    if (hexText === null) return choices.color
    const match = HEX_INPUT.exec(hexText.trim())
    if (!match) {
      setHexInvalid(true)
      return null
    }
    const color = `#${(match[1] ?? '').toLowerCase()}`
    update({ color, background: 'color' })
    setHexText(null)
    return color
  }

  const pickBackground = (background: ExportChoices['background']): void => {
    if (background === 'transparent') {
      setHexText(null)
      setHexInvalid(false)
    }
    update({ background })
  }

  const pickColor = (color: string): void => {
    setHexText(null)
    setHexInvalid(false)
    update({ color, background: 'color' })
  }

  const onHexKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    commitHex()
  }

  const onExport = async (): Promise<void> => {
    if (busyRef.current || scale === null) return
    const pending = hexText !== null
    const color = commitHex()
    if (color === null) {
      hexInput.current?.focus()
      return
    }
    const background = toBackground(pending || choices.background === 'color' ? color : null)
    busyRef.current = true
    setBusy(true)
    setError(null)
    try {
      const result = sheet
        ? await exportSpriteSheetFile(doc, scale, background)
        : await exportPngFile(doc, scale, activeFrame, background)
      if (result.ok) onClose()
      else setError(result.error)
    } catch {
      setError(EXPORT_FAILED)
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const chipStyle = { '--chip': choices.color } as CSSProperties
  const colored = choices.background === 'color'

  return (
    <Dialog
      title="Export PNG"
      onClose={onClose}
      initialFocus={firstChoice}
      returnFocus={returnFocus}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn--primary"
            disabled={scale === null}
            aria-busy={busy || undefined}
            aria-describedby={scale === null ? scaleNoteId : undefined}
            onClick={() => void onExport()}
          >
            {busy && <Toilet />}
            {busy ? 'Exporting...' : 'Export'}
          </button>
        </>
      }
    >
      <div className="export-dialog">
        <figure className="export-dialog__preview">
          <div className="export-dialog__stage">
            <div className="export-dialog__fit">
              {previewOff ? (
                <p className="export-dialog__preview-off">{PREVIEW_OFF}</p>
              ) : (
                preview !== null && (
                  <img
                    className={`export-dialog__image${colored ? ' export-dialog__image--color' : ''}`}
                    src={preview.url}
                    alt={preview.alt}
                    style={
                      {
                        '--preview-w': preview.size.w,
                        '--preview-h': preview.size.h,
                        backgroundColor: colored ? choices.color : undefined,
                      } as CSSProperties
                    }
                  />
                )
              )}
            </div>
          </div>
          <figcaption className="export-dialog__caption" aria-live="polite">
            <span className="export-dialog__size">
              {scale === null
                ? `Over ${MAX_PNG_SIDE} px`
                : `${base.w * scale} x ${base.h * scale} px`}
            </span>
            <span className="export-dialog__meta">
              {sheet
                ? `${frames} ${frames === 1 ? 'frame' : 'frames'}, ${grid.cols} x ${grid.rows} grid`
                : `Frame ${activeFrame + 1} of ${frames}`}
            </span>
          </figcaption>
        </figure>

        <Segmented
          label="Frames"
          className="export-dialog__segments--what"
          value={choices.what}
          onChange={(what) => update({ what })}
          checkedRef={firstChoice}
          options={[
            { value: 'frame', label: 'Current frame' },
            { value: 'sheet', label: 'All frames (sprite sheet)' },
          ]}
        />

        <Segmented<number>
          label="Scale"
          className="export-dialog__segments--scale"
          value={scale}
          onChange={(s) => update({ scale: s })}
          describedBy={someOff ? scaleNoteId : undefined}
          options={SCALES.map((s) => ({ value: s, label: `${s}x`, disabled: !fits(s) }))}
        />
        {someOff && (
          <p id={scaleNoteId} className="export-dialog__note">
            {scale === null
              ? `The sheet is over ${MAX_PNG_SIDE} px on a side even at 1x. Export the current frame instead.`
              : `Larger scales go over the ${MAX_PNG_SIDE} px limit.`}
          </p>
        )}

        <div className="export-dialog__background">
          <Segmented
            label="Background"
            className="export-dialog__segments--background"
            value={choices.background}
            onChange={pickBackground}
            options={[
              {
                value: 'transparent',
                label: 'Transparent',
                chip: (
                  <span
                    className="export-dialog__chip export-dialog__chip--transparent"
                    aria-hidden="true"
                  />
                ),
              },
              {
                value: 'color',
                label: 'Color',
                chip: (
                  <span
                    className="export-dialog__chip export-dialog__chip--color"
                    style={chipStyle}
                    aria-hidden="true"
                  />
                ),
              },
            ]}
          />
          <div className="export-dialog__color">
            <input
              type="color"
              className="export-dialog__swatch"
              aria-label="Pick background color"
              value={choices.color}
              onChange={(e) => pickColor(e.target.value)}
            />
            <label className="export-dialog__hex">
              Hex
              <input
                ref={hexInput}
                type="text"
                className="export-dialog__hex-input"
                name="background-hex"
                aria-label="Background hex"
                spellCheck={false}
                autoComplete="off"
                aria-invalid={hexInvalid || undefined}
                aria-describedby={hexInvalid ? hexErrorId : undefined}
                value={hexText ?? choices.color.toUpperCase()}
                onChange={(e) => {
                  setHexText(e.target.value)
                  setHexInvalid(false)
                }}
                onKeyDown={onHexKeyDown}
                onBlur={commitHex}
              />
            </label>
          </div>
          {hexInvalid && (
            <p id={hexErrorId} role="alert" className="export-dialog__error">
              {HEX_ERROR}
            </p>
          )}
        </div>

        {error !== null && (
          <p role="alert" className="export-dialog__error">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  )
}
