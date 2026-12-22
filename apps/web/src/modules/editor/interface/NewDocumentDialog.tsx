import { LIMITS } from '@dotto/contract'
import {
  type CSSProperties,
  type FormEvent,
  type JSX,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import { Dialog } from '../../../shared/dialog/Dialog.tsx'
import './new-document-dialog.css'

type Props = {
  onCreate: (width: number, height: number) => void
  onCancel: () => void
  /** The button that opened the dialog; focus goes back to it on close. */
  returnFocus?: RefObject<HTMLElement | null>
}

const TEMPLATES = [16, 32, 64, 128, 256, 512] as const

/** Sizes the number fields in CSS from the widest value the limit allows. */
const SIDE_FIELD_STYLE = { '--digits': String(LIMITS.maxSide).length } as CSSProperties

const isSide = (text: string): boolean => {
  const n = Number(text)
  return text.trim() !== '' && Number.isInteger(n) && n >= 1 && n <= LIMITS.maxSide
}

export function NewDocumentDialog({ onCreate, onCancel, returnFocus }: Props): JSX.Element {
  const [width, setWidth] = useState('32')
  const [height, setHeight] = useState('32')
  const [error, setError] = useState<string | null>(null)
  const widthInput = useRef<HTMLInputElement>(null)
  const heightInput = useRef<HTMLInputElement>(null)
  const errorRef = useRef<HTMLParagraphElement>(null)
  const [failedSubmits, setFailedSubmits] = useState(0)
  const formId = useId()
  const errorId = useId()

  const widthBad = error !== null && !isSide(width)
  const heightBad = error !== null && !isSide(height)
  const showError = widthBad || heightBad

  const selectedTemplate = TEMPLATES.find((n) => String(n) === width && String(n) === height)

  /** Short screens cap the dialog body, so bring the error into view on every failed submit. */
  useEffect(() => {
    if (failedSubmits > 0) errorRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [failedSubmits])

  const applyTemplate = (side: number): void => {
    setWidth(String(side))
    setHeight(String(side))
    setError(null)
  }

  const create = (e: FormEvent): void => {
    e.preventDefault()
    if (!isSide(width) || !isSide(height)) {
      setFailedSubmits((n) => n + 1)
      setError(`Width and height must be whole numbers from 1 to ${LIMITS.maxSide}.`)
      const first = isSide(width) ? heightInput.current : widthInput.current
      first?.focus()
      return
    }
    onCreate(Number(width), Number(height))
  }

  return (
    <Dialog
      title="New drawing"
      size="sm"
      onClose={onCancel}
      initialFocus={widthInput}
      returnFocus={returnFocus}
      footer={
        <>
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" form={formId} className="btn btn--primary">
            Create
          </button>
        </>
      }
    >
      <form id={formId} noValidate className="new-dialog__form" onSubmit={create}>
        <p className="new-dialog__note">
          The current drawing will be replaced. Autosave keeps only one drawing.
        </p>
        <fieldset className="new-dialog__group">
          <legend className="new-dialog__legend">Presets</legend>
          <div className="new-dialog__templates">
            {TEMPLATES.map((side) => (
              <button
                key={side}
                type="button"
                className="new-dialog__template"
                aria-pressed={selectedTemplate === side}
                onClick={() => applyTemplate(side)}
              >
                {side} x {side}
              </button>
            ))}
          </div>
        </fieldset>
        <fieldset className="new-dialog__group">
          <legend className="new-dialog__legend">Custom size</legend>
          <div className="new-dialog__size">
            <label className="new-dialog__field">
              Width
              <input
                ref={widthInput}
                name="width"
                type="number"
                className="new-dialog__input"
                style={SIDE_FIELD_STYLE}
                inputMode="numeric"
                autoComplete="off"
                min={1}
                max={LIMITS.maxSide}
                step={1}
                value={width}
                aria-invalid={widthBad ? 'true' : undefined}
                aria-describedby={widthBad ? errorId : undefined}
                onChange={(e) => setWidth(e.target.value)}
              />
            </label>
            <span className="new-dialog__unit" aria-hidden="true">
              x
            </span>
            <label className="new-dialog__field">
              Height
              <input
                ref={heightInput}
                name="height"
                type="number"
                className="new-dialog__input"
                style={SIDE_FIELD_STYLE}
                inputMode="numeric"
                autoComplete="off"
                min={1}
                max={LIMITS.maxSide}
                step={1}
                value={height}
                aria-invalid={heightBad ? 'true' : undefined}
                aria-describedby={heightBad ? errorId : undefined}
                onChange={(e) => setHeight(e.target.value)}
              />
            </label>
            <span className="new-dialog__unit" aria-hidden="true">
              px
            </span>
          </div>
          {showError && (
            <p ref={errorRef} id={errorId} role="alert" className="new-dialog__error">
              {error}
            </p>
          )}
        </fieldset>
      </form>
    </Dialog>
  )
}
