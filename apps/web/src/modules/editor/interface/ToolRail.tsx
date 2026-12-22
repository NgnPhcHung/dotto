import { type JSX, type ReactNode, useState } from 'react'
import { Tooltip } from '../../../shared/tooltip/Tooltip.tsx'
import { MAX_BRUSH_SIZE, type Tool } from '../application/editor.service.ts'
import { useEditorService } from './EditorContext.tsx'
import { EraserIcon, FillIcon, LineIcon, PencilIcon, PickerIcon, RectIcon } from './icons.tsx'
import { useEditorState } from './use-editor-state.ts'
import './toolbar.css'

export const TOOLS: readonly { tool: Tool; label: string; key: string; icon: ReactNode }[] = [
  { tool: 'pencil', label: 'Pencil', key: 'B', icon: <PencilIcon /> },
  { tool: 'eraser', label: 'Eraser', key: 'E', icon: <EraserIcon /> },
  { tool: 'line', label: 'Line', key: 'L', icon: <LineIcon /> },
  { tool: 'rect', label: 'Rectangle', key: 'R', icon: <RectIcon /> },
  { tool: 'fill', label: 'Fill', key: 'F', icon: <FillIcon /> },
  { tool: 'picker', label: 'Color picker', key: 'I', icon: <PickerIcon /> },
]

export function ToolRail({ onPick }: { onPick?: () => void }): JSX.Element {
  const service = useEditorService()
  const state = useEditorState()

  return (
    <section aria-label="Tools" className="tool-rail">
      {TOOLS.map(({ tool, label, key, icon }) => (
        <Tooltip key={tool} content={label} shortcut={key} placement="right">
          <button
            type="button"
            className="toolbar__button"
            aria-pressed={state.activeTool === tool}
            aria-label={label}
            onClick={() => {
              service.setActiveTool(tool)
              onPick?.()
            }}
          >
            {icon}
          </button>
        </Tooltip>
      ))}
      {(state.activeTool === 'pencil' || state.activeTool === 'eraser') && <BrushSizeInput />}
    </section>
  )
}

// A draft keeps what the user types (also "" or "50") until blur; the service keeps the clamped size.
function BrushSizeInput(): JSX.Element {
  const service = useEditorService()
  const { brushSize } = useEditorState()
  const [draft, setDraft] = useState<string | null>(null)

  return (
    <label className="tool-rail__size">
      Size
      <input
        type="number"
        inputMode="numeric"
        name="brush-size"
        autoComplete="off"
        aria-label="Brush size"
        aria-keyshortcuts="[ ]"
        min={1}
        max={MAX_BRUSH_SIZE}
        value={draft ?? brushSize}
        onChange={(e) => {
          setDraft(e.currentTarget.value)
          service.setBrushSize(e.currentTarget.valueAsNumber)
        }}
        onBlur={() => setDraft(null)}
      />
    </label>
  )
}
