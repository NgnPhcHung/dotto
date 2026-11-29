import { type JSX, type ReactNode, useEffect, useRef, useState } from 'react'
import { exportDocumentFile, importDocumentFile } from '../../document/document.public.ts'
import { exportPngFile } from '../../export/export.public.ts'
import type { Tool } from '../application/editor.service.ts'
import { useEditorService } from './EditorContext.tsx'
import {
  EraserIcon,
  ExportIcon,
  FillIcon,
  LineIcon,
  NewIcon,
  OpenIcon,
  PencilIcon,
  PickerIcon,
  RectIcon,
  RedoIcon,
  SaveIcon,
  UndoIcon,
} from './icons.tsx'
import { NewDocumentDialog } from './NewDocumentDialog.tsx'
import { useEditorState } from './use-editor-state.ts'
import './toolbar.css'

const TOOLS: readonly { tool: Tool; label: string; key: string; icon: ReactNode }[] = [
  { tool: 'pencil', label: 'Pencil', key: 'B', icon: <PencilIcon /> },
  { tool: 'eraser', label: 'Eraser', key: 'E', icon: <EraserIcon /> },
  { tool: 'line', label: 'Line', key: 'L', icon: <LineIcon /> },
  { tool: 'rect', label: 'Rectangle', key: 'R', icon: <RectIcon /> },
  { tool: 'fill', label: 'Fill', key: 'F', icon: <FillIcon /> },
  { tool: 'picker', label: 'Color picker', key: 'I', icon: <PickerIcon /> },
]

// All five fit: the largest side (256) times 16 is exactly the 4096 PNG limit.
const SCALES = [1, 2, 4, 8, 16]

const isTypingTarget = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName) || target.isContentEditable)

export function Toolbar(): JSX.Element {
  const service = useEditorService()
  const state = useEditorState()
  const [showNew, setShowNew] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [scale, setScale] = useState('1')
  const fileInput = useRef<HTMLInputElement>(null)
  const newButton = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (showNew || isTypingTarget(e.target) || e.altKey) return
      const key = e.key.toLowerCase()
      const mod = e.ctrlKey || e.metaKey
      if (mod) {
        if (key !== 'z' || (e.ctrlKey && e.metaKey)) return
        e.preventDefault()
        if (e.shiftKey) service.redo()
        else service.undo()
        return
      }
      if (e.shiftKey) return
      const found = TOOLS.find((t) => t.key.toLowerCase() === key)
      if (found) service.setActiveTool(found.tool)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [service, showNew])

  const closeNew = (): void => {
    setShowNew(false)
    newButton.current?.focus()
  }

  const onFile = async (input: HTMLInputElement): Promise<void> => {
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    const result = await importDocumentFile(file)
    if (result.ok) {
      setMessage(null)
      service.openDocument(result.value)
    } else setMessage(result.error)
  }

  const onExport = async (): Promise<void> => {
    const result = await exportPngFile(state.document, Number(scale))
    setMessage(result.ok ? null : result.error)
  }

  const run = (task: () => Promise<unknown>): void => {
    task().catch(() => setMessage('Could not create the file.'))
  }

  return (
    <section aria-label="Tools" className="toolbar">
      <div className="toolbar__group">
        {TOOLS.map(({ tool, label, key, icon }) => (
          <button
            key={tool}
            type="button"
            className="toolbar__button"
            aria-pressed={state.activeTool === tool}
            aria-label={label}
            title={`${label} (${key})`}
            onClick={() => service.setActiveTool(tool)}
          >
            {icon}
          </button>
        ))}
      </div>
      <div className="toolbar__group">
        <button
          type="button"
          className="toolbar__button"
          aria-label="Undo"
          title="Undo (Ctrl+Z)"
          disabled={!state.canUndo}
          onClick={() => service.undo()}
        >
          <UndoIcon />
        </button>
        <button
          type="button"
          className="toolbar__button"
          aria-label="Redo"
          title="Redo (Ctrl+Shift+Z)"
          disabled={!state.canRedo}
          onClick={() => service.redo()}
        >
          <RedoIcon />
        </button>
      </div>
      <div className="toolbar__group">
        <button
          ref={newButton}
          type="button"
          className="toolbar__button toolbar__button--text"
          onClick={() => setShowNew(true)}
        >
          <NewIcon />
          New
        </button>
        <button
          type="button"
          className="toolbar__button toolbar__button--text"
          onClick={() => fileInput.current?.click()}
        >
          <OpenIcon />
          Open
        </button>
        <input
          ref={fileInput}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(e) => void onFile(e.currentTarget)}
        />
        <button
          type="button"
          className="toolbar__button toolbar__button--text"
          onClick={() =>
            run(async () => {
              await exportDocumentFile(state.document)
              setMessage(null)
            })
          }
        >
          <SaveIcon />
          Save
        </button>
      </div>
      <div className="toolbar__group">
        <label className="toolbar__label">
          Scale
          <select value={scale} onChange={(e) => setScale(e.target.value)}>
            {SCALES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="toolbar__button toolbar__button--text"
          onClick={() => run(onExport)}
        >
          <ExportIcon />
          Export PNG
        </button>
      </div>
      {message !== null && (
        <p role="alert" className="toolbar__alert">
          {message}
        </p>
      )}
      {showNew && (
        <NewDocumentDialog
          onCancel={closeNew}
          onCreate={(w, h) => {
            service.newDocument(w, h)
            closeNew()
          }}
        />
      )}
    </section>
  )
}
