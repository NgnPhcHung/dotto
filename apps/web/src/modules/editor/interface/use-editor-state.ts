import { useSyncExternalStore } from 'react'
import type { EditorState } from '../application/editor.service.ts'
import { useEditorService } from './EditorContext.tsx'

export const useEditorState = (): EditorState => {
  const service = useEditorService()
  return useSyncExternalStore(service.subscribe, service.getSnapshot)
}
