import { type JSX, useEffect, useRef, useState } from 'react'
import { isModalOpen, isTypingTarget } from '../../../shared/keyboard.ts'
import { Tooltip } from '../../../shared/tooltip/Tooltip.tsx'
import { exportDocumentFile, importDocumentFile } from '../../document/document.public.ts'
import { frameCount } from '../domain/layer.ts'
import { useEditorService } from './EditorContext.tsx'
import { DEFAULT_EXPORT_CHOICES, ExportDialog } from './ExportDialog.tsx'
import { ExportIcon, NewIcon, OpenIcon, RedoIcon, SaveIcon, UndoIcon } from './icons.tsx'
import { LockTip } from './LockTip.tsx'
import { NewDocumentDialog } from './NewDocumentDialog.tsx'
import { TOOLS } from './ToolRail.tsx'
import { useEditorState } from './use-editor-state.ts'
import './toolbar.css'

const SAVE_FAILED = 'Could not create the file. Try again.'

export function Toolbar(): JSX.Element {
  const service = useEditorService()
  const state = useEditorState()
  const [showNew, setShowNew] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [showExport, setShowExport] = useState(false)
  const [exportChoices, setExportChoices] = useState(DEFAULT_EXPORT_CHOICES)
  const fileInput = useRef<HTMLInputElement>(null)
  const newButton = useRef<HTMLButtonElement>(null)
  const exportButton = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (showNew || showExport || isTypingTarget(e.target) || isModalOpen() || e.altKey) return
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
  }, [service, showNew, showExport])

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

  const closeExport = (): void => {
    setShowExport(false)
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
              service.placeMove()
              await exportDocumentFile(service.getSnapshot().document)
              setMessage(null)
            }, SAVE_FAILED)
          }
        >
          <SaveIcon />
          Save
        </button>
      </div>
      <div className="toolbar__group">
        <button
          ref={exportButton}
          type="button"
          className="btn"
          onClick={() => {
            // The dialog reads the document prop, so a floating move lands before it opens.
            service.placeMove()
            setShowExport(true)
          }}
        >
          <ExportIcon />
          Export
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
      {showExport && (
        <ExportDialog
          document={state.document}
          activeFrame={state.activeFrame}
          choices={exportChoices}
          onChoicesChange={setExportChoices}
          returnFocus={exportButton}
          onClose={closeExport}
        />
      )}
    </section>
  )
}
