import { downloadBlob } from '../../../shared/download.ts'
import type { EditorDocument } from '../../editor/editor.public.ts'
import { toDocumentV2 } from './document.mapper.ts'

export const exportDocumentFile = async (doc: EditorDocument): Promise<void> => {
  const text = JSON.stringify(await toDocumentV2(doc))
  downloadBlob(new Blob([text], { type: 'application/json' }), 'drawing.pixel.json')
}
