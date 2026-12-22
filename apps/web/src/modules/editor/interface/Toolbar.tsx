import { type JSX, useEffect, useRef, useState } from 'react'
import { isModalOpen, isTypingTarget } from '../../../shared/keyboard.ts'
import { Tooltip } from '../../../shared/tooltip/Tooltip.tsx'
import { exportDocumentFile, importDocumentFile } from '../../document/document.public.ts'
import { exportPngFile, exportSpriteSheetFile, MAX_PNG_SIDE } from '../../export/export.public.ts'
import { frameCount } from '../domain/layer.ts'
import { useEditorService } from './EditorContext.tsx'
import { ExportIcon, NewIcon, OpenIcon, RedoIcon, SaveIcon, UndoIcon } from './icons.tsx'
import { LockTip } from './LockTip.tsx'
import { NewDocumentDialog } from './NewDocumentDialog.tsx'
import { TOOLS } from './ToolRail.tsx'
import { useEditorState } from './use-editor-state.ts'
import './toolbar.css'

// Scales over the PNG size limit are disabled per document.
const SCALES = [1, 2, 4, 8, 16]
const SAVE_FAILED = 'Could not create the file. Try again.'
const EXPORT_FAILED = 'Could not create the file. Try again, or try a smaller scale.'

export function Toolbar(): JSX.Element {
  const service = useEditorService()
  const state = useEditorState()
  const [showNew, setShowNew] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [scale, setScale] = useState('1')
  const longSide = Math.max(state.document.width, state.document.height)
  // A chosen scale that no longer fits the current document falls back to the largest one that does.
  const shownScale = String(
    Math.max(...SCALES.filter((s) => longSide * s <= MAX_PNG_SIDE && s <= Number(scale))),
  )
  const fileInput = useRef<HTMLInputElement>(null)
  const newButton = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (showNew || isTypingTarget(e.target) || isModalOpen() || e.altKey) return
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
      if (key === ',' || key === '.') {
        const { activeFrame, document: doc } = service.getSnapshot()
        const n = frameCount(doc)
        service.setActiveFrame((activeFrame + (key === '.' ? 1 : n - 1)) % n)
        return
      }
      if (key === '[' || key === ']') {
        service.setBrushSize(service.getSnapshot().brushSize + (key === ']' ? 1 : -1))
        return
      }
      const found = TOOLS.find((t) => t.key.toLowerCase() === key)
      if (found) service.setActiveTool(found.tool)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [service, showNew])

  const closeNew = (): void => {
    setShowNew(false)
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

  const onExport = async (sheet: boolean): Promise<void> => {
    const result = sheet
      ? await exportSpriteSheetFile(state.document, Number(shownScale))
      : await exportPngFile(state.document, Number(shownScale), state.activeFrame)
    setMessage(result.ok ? null : result.error)
  }

  const run = (task: () => Promise<unknown>, failMessage: string): void => {
    task().catch(() => setMessage(failMessage))
  }

  return (
    <section aria-label="Document" className="toolbar">
      <div className="toolbar__group">
        <Tooltip content="Undo" shortcut="Ctrl+Z" placement="bottom">
          <button
            type="button"
            className="toolbar__button"
            aria-label="Undo"
            disabled={!state.canUndo}
            onClick={() => service.undo()}
          >
            <UndoIcon />
          </button>
        </Tooltip>
        <Tooltip content="Redo" shortcut="Ctrl+Shift+Z" placement="bottom">
          <button
            type="button"
            className="toolbar__button"
            aria-label="Redo"
            disabled={!state.canRedo}
            onClick={() => service.redo()}
          >
            <RedoIcon />
          </button>
        </Tooltip>
      </div>
      <div className="toolbar__group">
        <LockTip locked={state.sessionLocked}>
          <button ref={newButton} type="button" className="btn" onClick={() => setShowNew(true)}>
            <NewIcon />
            New
          </button>
        </LockTip>
        <LockTip locked={state.sessionLocked}>
          <button type="button" className="btn" onClick={() => fileInput.current?.click()}>
            <OpenIcon />
            Open
          </button>
        </LockTip>
        <input
          ref={fileInput}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(e) => void onFile(e.currentTarget)}
        />
        <button
          type="button"
          className="btn"
          onClick={() =>
            run(async () => {
              await exportDocumentFile(state.document)
              setMessage(null)
            }, SAVE_FAILED)
          }
        >
          <SaveIcon />
          Save
        </button>
      </div>
      <div className="toolbar__group">
        <label className="toolbar__label">
          Scale
          <select value={shownScale} onChange={(e) => setScale(e.target.value)}>
            {SCALES.map((s) => (
              <option key={s} value={s} disabled={longSide * s > MAX_PNG_SIDE}>
                {s}×
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="btn"
          onClick={() => run(() => onExport(false), EXPORT_FAILED)}
        >
          <ExportIcon />
          Export PNG
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => run(() => onExport(true), EXPORT_FAILED)}
        >
          <ExportIcon />
          Export sheet
        </button>
      </div>
      {message !== null && (
        <p role="alert" className="toolbar__alert">
          {message}
        </p>
      )}
      {showNew && (
        <NewDocumentDialog
          returnFocus={newButton}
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
