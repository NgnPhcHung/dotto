import type { JSX } from 'react'
import { Tooltip } from '../../../shared/tooltip/Tooltip.tsx'
import { useEditorService } from './EditorContext.tsx'
import { RemoveIcon } from './icons.tsx'
import { useEditorState } from './use-editor-state.ts'
import './palette-panel.css'

export function PalettePanel(): JSX.Element {
  const service = useEditorService()
  const { activeColor, document: doc } = useEditorState()
  const rgb = activeColor.slice(0, 7)
  const alpha = Number.parseInt(activeColor.slice(7, 9), 16)

  return (
    <section aria-label="Palette" className="palette">
      <h2 className="panel-heading">Color</h2>
      <div className="palette__row">
        <input
          type="color"
          className="palette__color"
          aria-label="Color"
          value={rgb}
          onChange={(e) => service.setActiveColor(`${e.target.value}${activeColor.slice(7, 9)}`)}
        />
        <label className="palette__label palette__label--grow">
          Alpha
          <input
            type="range"
            min={0}
            max={255}
            step={1}
            value={alpha}
            onChange={(e) =>
              service.setActiveColor(
                `${rgb}${Number(e.target.value).toString(16).padStart(2, '0')}`,
              )
            }
          />
        </label>
        <span className="palette__value">{alpha}</span>
      </div>
      <button
        type="button"
        className="btn palette__add"
        disabled={doc.palette.includes(activeColor)}
        onClick={() => service.addPaletteColor(activeColor)}
      >
        Add current color
      </button>
      <ul className="palette__swatches">
        {doc.palette.map((hex) => (
          <li key={hex} className="palette__swatch">
            <Tooltip content={hex} placement="top">
              <button
                type="button"
                className={
                  hex === activeColor ? 'palette__pick palette__pick--selected' : 'palette__pick'
                }
                aria-label={`Use color ${hex}`}
                style={{ background: hex }}
                onClick={() => service.setActiveColor(hex)}
              />
            </Tooltip>
            <button
              type="button"
              className="palette__remove"
              aria-label={`Remove color ${hex}`}
              onClick={() => service.removePaletteColor(hex)}
            >
              <RemoveIcon />
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
