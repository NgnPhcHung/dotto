import type { JSX, ReactNode } from 'react'
import { Tooltip } from '../../../shared/tooltip/Tooltip.tsx'
import type { Tool } from '../application/editor.service.ts'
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
    </section>
  )
}
