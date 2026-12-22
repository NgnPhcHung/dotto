import { LIMITS } from '@dotto/contract'
import { type FormEvent, type JSX, type RefObject, useId, useRef, useState } from 'react'
import { Dialog } from '../../../shared/dialog/Dialog.tsx'
import './new-document-dialog.css'

type Props = {
  onCreate: (width: number, height: number) => void
  onCancel: () => void
  /** The button that opened the dialog; focus goes back to it on close. */
  returnFocus?: RefObject<HTMLElement | null>
}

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
  const formId = useId()
  const errorId = useId()

  const widthBad = error !== null && !isSide(width)
  const heightBad = error !== null && !isSide(height)
  const showError = widthBad || heightBad

  const create = (e: FormEvent): void => {
    e.preventDefault()
    if (!isSide(width) || !isSide(height)) {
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
        <label className="new-dialog__field">
          Width
          <input
            ref={widthInput}
            name="width"
            type="number"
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
        <label className="new-dialog__field">
          Height
          <input
            ref={heightInput}
            name="height"
            type="number"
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
        {showError && (
          <p id={errorId} role="alert" className="new-dialog__error">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  )
}
