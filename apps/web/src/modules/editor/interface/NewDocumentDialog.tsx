import { LIMITS } from '@pixel-drawer/contract'
import { type FormEvent, type JSX, type KeyboardEvent, type MouseEvent, useState } from 'react'
import './new-document-dialog.css'

type Props = {
  onCreate: (width: number, height: number) => void
  onCancel: () => void
}

const isSide = (text: string): boolean => {
  const n = Number(text)
  return text.trim() !== '' && Number.isInteger(n) && n >= 1 && n <= LIMITS.maxSide
}

export function NewDocumentDialog({ onCreate, onCancel }: Props): JSX.Element {
  const [width, setWidth] = useState('32')
  const [height, setHeight] = useState('32')
  const [error, setError] = useState<string | null>(null)

  const create = (e: FormEvent): void => {
    e.preventDefault()
    if (!isSide(width) || !isSide(height)) {
      setError(`Width and height must be whole numbers from 1 to ${LIMITS.maxSide}.`)
      return
    }
    onCreate(Number(width), Number(height))
  }

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') onCancel()
    if (e.key !== 'Tab') return
    const items = e.currentTarget.querySelectorAll<HTMLElement>('input, button')
    const edge = e.shiftKey ? items[0] : items[items.length - 1]
    if (e.target === edge) {
      e.preventDefault()
      items[e.shiftKey ? items.length - 1 : 0]?.focus()
    }
  }

  // A click on padding or backdrop must not move focus to body: the key trap would stop.
  const keepFocus = (e: MouseEvent): void => {
    if (e.target === e.currentTarget) e.preventDefault()
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: only stops focus loss, not an action
    <div role="presentation" className="new-dialog__backdrop" onMouseDown={keepFocus}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-dialog-title"
        className="new-dialog"
        onKeyDown={onKeyDown}
        onMouseDown={keepFocus}
      >
        <h2 id="new-dialog-title" className="new-dialog__title">
          New drawing
        </h2>
        <form noValidate onSubmit={create}>
          <p className="new-dialog__note">
            The current drawing will be replaced. Autosave keeps only one drawing.
          </p>
          <label className="new-dialog__field">
            Width
            <input
              type="number"
              min={1}
              max={LIMITS.maxSide}
              step={1}
              value={width}
              onChange={(e) => setWidth(e.target.value)}
              // biome-ignore lint/a11y/noAutofocus: a modal moves focus into itself
              autoFocus
            />
          </label>
          <label className="new-dialog__field">
            Height
            <input
              type="number"
              min={1}
              max={LIMITS.maxSide}
              step={1}
              value={height}
              onChange={(e) => setHeight(e.target.value)}
            />
          </label>
          {error !== null && (
            <p role="alert" className="new-dialog__error">
              {error}
            </p>
          )}
          <div className="new-dialog__actions">
            <button type="button" className="btn" onClick={onCancel}>
              Cancel
            </button>
            <button type="submit" className="btn btn--primary">
              Create
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
