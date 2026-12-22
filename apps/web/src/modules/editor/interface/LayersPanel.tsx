import { LIMITS } from '@dotto/contract'
import { type JSX, useRef, useState } from 'react'
import { Tooltip } from '../../../shared/tooltip/Tooltip.tsx'
import { LOCKED_MESSAGE } from '../application/editor.service.ts'
import { useEditorService } from './EditorContext.tsx'
import { DownIcon, EyeIcon, EyeOffIcon, PlusIcon, TrashIcon, UpIcon } from './icons.tsx'
import { LockTip } from './LockTip.tsx'
import { useEditorState } from './use-editor-state.ts'
import './layers-panel.css'

export function LayersPanel(): JSX.Element {
  const service = useEditorService()
  const { document: doc, activeLayerId, sessionLocked: locked } = useEditorState()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const refocusId = useRef<string | null>(null)
  const activeLayerName = doc.layers.find((l) => l.id === activeLayerId)?.name ?? 'layer'

  if (editingId !== null && !doc.layers.some((l) => l.id === editingId)) setEditingId(null)

  const layers = doc.layers.toReversed()
  const last = doc.layers.length - 1

  const startEdit = (id: string, name: string): void => {
    setDraft(name)
    setEditingId(id)
  }

  const finishEdit = (id: string, save: boolean): void => {
    setEditingId(null)
    const name = draft.trim()
    if (save && name !== '') service.renameLayer(id, name)
  }

  return (
    <section aria-label="Layers" className="layers">
      <div className="layers__head">
        <h2 className="panel-heading">Layers</h2>
        <div className="layers__actions">
          <LockTip locked={locked}>
            <button
              type="button"
              className="layers__btn"
              aria-label="Add layer"
              disabled={doc.layers.length >= LIMITS.maxLayers}
              onClick={() => service.addLayer()}
            >
              <PlusIcon />
            </button>
          </LockTip>
          <LockTip locked={locked}>
            <button
              type="button"
              className="layers__btn"
              aria-label={`Delete ${activeLayerName}`}
              disabled={doc.layers.length <= 1}
              onClick={() => service.deleteLayer(activeLayerId)}
            >
              <TrashIcon />
            </button>
          </LockTip>
        </div>
      </div>
      <ul className="layers__list">
        {layers.map((layer, i) => {
          const index = last - i
          const active = layer.id === activeLayerId
          return (
            <li
              key={layer.id}
              className={[
                'layers__row',
                active && 'layers__row--active',
                !layer.visible && 'layers__row--hidden',
              ]
                .filter(Boolean)
                .join(' ')}
              aria-current={active ? 'true' : undefined}
            >
              <LockTip locked={locked}>
                <button
                  type="button"
                  className="layers__btn"
                  aria-pressed={!layer.visible}
                  aria-label={`${layer.visible ? 'Hide' : 'Show'} ${layer.name}`}
                  onClick={() => service.setLayerVisible(layer.id, !layer.visible)}
                >
                  {layer.visible ? <EyeIcon /> : <EyeOffIcon />}
                </button>
              </LockTip>
              {editingId === layer.id ? (
                <input
                  className="layers__input"
                  maxLength={LIMITS.maxLayerName}
                  aria-label="Layer name"
                  autoComplete="off"
                  value={draft}
                  // biome-ignore lint/a11y/noAutofocus: the input appears on a double-click
                  autoFocus
                  onChange={(e) => setDraft(e.target.value)}
                  onBlur={() => finishEdit(layer.id, true)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === 'Escape') refocusId.current = layer.id
                    if (e.key === 'Enter') finishEdit(layer.id, true)
                    if (e.key === 'Escape') finishEdit(layer.id, false)
                  }}
                />
              ) : (
                <Tooltip
                  content={locked ? LOCKED_MESSAGE : 'Double-click or F2 to rename'}
                  placement="left"
                >
                  <button
                    type="button"
                    className="layers__name"
                    ref={(el) => {
                      if (el && refocusId.current === layer.id) {
                        refocusId.current = null
                        el.focus()
                      }
                    }}
                    data-testid="layer-name"
                    aria-keyshortcuts={locked ? undefined : 'F2'}
                    onClick={() => service.setActiveLayer(layer.id)}
                    onDoubleClick={() => !locked && startEdit(layer.id, layer.name)}
                    onKeyDown={(e) => {
                      if (e.key === 'F2' && !locked) startEdit(layer.id, layer.name)
                    }}
                  >
                    {layer.name}
                  </button>
                </Tooltip>
              )}
              <LockTip locked={locked}>
                <button
                  type="button"
                  className="layers__btn"
                  aria-label="Move layer up"
                  disabled={index === last}
                  onClick={() => service.moveLayer(layer.id, index + 1)}
                >
                  <UpIcon />
                </button>
              </LockTip>
              <LockTip locked={locked}>
                <button
                  type="button"
                  className="layers__btn"
                  aria-label="Move layer down"
                  disabled={index === 0}
                  onClick={() => service.moveLayer(layer.id, index - 1)}
                >
                  <DownIcon />
                </button>
              </LockTip>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
