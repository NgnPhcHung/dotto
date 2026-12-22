import { type JSX, type ReactNode, useState } from 'react'
import { Tooltip } from '../../../shared/tooltip/Tooltip.tsx'
import { MAX_BRUSH_SIZE, type Tool } from '../application/editor.service.ts'
import { useEditorService } from './EditorContext.tsx'
import {
  EraserIcon,
  FillIcon,
  LineIcon,
  PencilIcon,
  PickerIcon,
  RectIcon,
  SelectIcon,
} from './icons.tsx'
import { useEditorState } from './use-editor-state.ts'
import './toolbar.css'

export const TOOLS: readonly { tool: Tool; label: string; key: string; icon: ReactNode }[] = [
  { tool: 'pencil', label: 'Pencil', key: 'B', icon: <PencilIcon /> },
  { tool: 'eraser', label: 'Eraser', key: 'E', icon: <EraserIcon /> },
  { tool: 'line', label: 'Line', key: 'L', icon: <LineIcon /> },
  { tool: 'rect', label: 'Rectangle', key: 'R', icon: <RectIcon /> },
  { tool: 'fill', label: 'Fill', key: 'F', icon: <FillIcon /> },
  { tool: 'picker', label: 'Color picker', key: 'I', icon: <PickerIcon /> },
  { tool: 'select', label: 'Select', key: 'M', icon: <SelectIcon /> },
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

/**
 * A draft keeps what the user types (also "" or "50") until blur; the service keeps the clamped
 * size. A size change from elsewhere (`[`, `]`, Alt + scroll) drops the draft, so the field
 * shows the service size.
 */
function BrushSizeInput(): JSX.Element {
  const service = useEditorService()
  const { brushSize } = useEditorState()
  const [draft, setDraft] = useState<{ text: string; size: number } | null>(null)
  if (draft && draft.size !== brushSize) setDraft(null)

  return (
    <label className="tool-rail__size">
      Size
      <Tooltip content="Brush size, or Alt + scroll" shortcut="[ ]" placement="right">
        <input
          type="number"
          inputMode="numeric"
          name="brush-size"
          autoComplete="off"
          aria-label="Brush size"
          min={1}
          max={MAX_BRUSH_SIZE}
          value={draft?.text ?? brushSize}
          onChange={(e) => {
            const text = e.currentTarget.value
            service.setBrushSize(e.currentTarget.valueAsNumber)
            setDraft({ text, size: service.getSnapshot().brushSize })
          }}
          onBlur={() => setDraft(null)}
        />
      </Tooltip>
    </label>
  )
}
