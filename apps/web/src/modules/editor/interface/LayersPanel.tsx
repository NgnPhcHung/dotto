import { LIMITS } from '@dotto/contract'
import { type JSX, type PointerEvent, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Tooltip } from '../../../shared/tooltip/Tooltip.tsx'
import { LOCKED_MESSAGE } from '../application/editor.service.ts'
import { toDocIndex } from './drag-reorder.ts'
import { useEditorService } from './EditorContext.tsx'
import { DownIcon, EyeIcon, EyeOffIcon, PlusIcon, TrashIcon, UpIcon } from './icons.tsx'
import { LockTip } from './LockTip.tsx'
import { useDragReorder } from './use-drag-reorder.ts'
import { useEditorState } from './use-editor-state.ts'
import './drag-reorder.css'
import './layers-panel.css'

export function LayersPanel(): JSX.Element {
  const service = useEditorService()
  const { document: doc, activeLayerId, sessionLocked: locked } = useEditorState()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [lockNote, setLockNote] = useState(false)
  const refocusId = useRef<string | null>(null)
  const activeLayerName = doc.layers.find((l) => l.id === activeLayerId)?.name ?? 'layer'

  if (editingId !== null && !doc.layers.some((l) => l.id === editingId)) setEditingId(null)
  if (lockNote && !locked) setLockNote(false)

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

  const resetKey = useMemo(() => [doc, locked], [doc, locked])
  const { listRef, itemProps } = useDragReorder({
    axis: 'y',
    count: layers.length,
    disabled: locked,
    resetKey,
    onDrop: (from, to) => {
      const id = layers[from]?.id
      if (id === undefined) return
      /** The row under rename keeps its input; a refocus here would fire later, when the input closes. */
      if (id !== editingId) refocusId.current = id
      service.moveLayer(id, toDocIndex(to, layers.length))
    },
    onLockedPress: () => setLockNote(true),
  })

  /**
   * Saves an open rename before a mouse or pen press that may drag: the browser blurs the field on
   * that press, and the save during it would cancel the drag. A touch press does not blur it, so a
   * swipe to scroll keeps the rename open.
   */
  const pressRow = (
    event: PointerEvent<HTMLElement>,
    onPointerDown: (e: PointerEvent<HTMLElement>) => void,
  ): void => {
    const ignored = event.target instanceof Element && event.target.closest('[data-drag-ignore]')
    if (editingId !== null && !ignored && event.pointerType !== 'touch')
      flushSync(() => finishEdit(editingId, true))
    onPointerDown(event)
  }

  return (
    <section aria-label="Layers" className="layers" onPointerDown={() => setLockNote(false)}>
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
      <ul className="layers__list" ref={listRef}>
        {layers.map((layer, i) => {
          const index = last - i
          const active = layer.id === activeLayerId
          const drag = itemProps(i)
          return (
            <li
              key={layer.id}
              {...drag}
              onPointerDown={(e) => pressRow(e, drag.onPointerDown)}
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
                  data-drag-ignore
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
                  data-drag-ignore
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
                    {drag['data-drag'] && <span className="drag-grip" aria-hidden="true" />}
                  </button>
                </Tooltip>
              )}
              <LockTip locked={locked}>
                <button
                  type="button"
                  className="layers__btn"
                  data-drag-ignore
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
                  data-drag-ignore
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
      <span role="status" className="layers__status">
        {lockNote ? LOCKED_MESSAGE : ''}
      </span>
    </section>
  )
}
