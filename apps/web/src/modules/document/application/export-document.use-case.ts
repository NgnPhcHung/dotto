import { downloadBlob } from '../../../shared/download.ts'
import type { EditorDocument } from '../../editor/editor.public.ts'
import { toDocumentV2 } from './document.mapper.ts'

const FILE_NAME = 'drawing.pixel.json'

/** Saves the drawing as a file and says what was saved, so the AI can report it. */
export const exportDocumentFile = async (
  doc: EditorDocument,
): Promise<{ fileName: string; bytes: number }> => {
  const blob = new Blob([JSON.stringify(await toDocumentV2(doc))], { type: 'application/json' })
  downloadBlob(blob, FILE_NAME)

  return { fileName: FILE_NAME, bytes: blob.size }
}
