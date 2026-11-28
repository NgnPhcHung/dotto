import { createContext, type JSX, type ReactNode, useContext } from 'react'
import type { EditorService } from '../application/editor.service.ts'

const EditorContext = createContext<EditorService | null>(null)

export function EditorProvider(props: {
  service: EditorService
  children: ReactNode
}): JSX.Element {
  return <EditorContext value={props.service}>{props.children}</EditorContext>
}

export const useEditorService = (): EditorService => {
  const service = useContext(EditorContext)
  if (!service) throw new Error('useEditorService must be used inside an EditorProvider')
  return service
}
