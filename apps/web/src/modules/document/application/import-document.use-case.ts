import { LIMITS } from '@pixel-drawer/contract'
import { err, type Result } from '../../../shared/result.ts'
import type { EditorDocument } from '../../editor/editor.public.ts'
import { parseDocumentText } from './document.mapper.ts'

export const importDocumentFile = async (file: File): Promise<Result<EditorDocument>> => {
  if (file.size > LIMITS.maxFileBytes)
    return err(`This file is too large (the limit is ${LIMITS.maxFileBytes / 1_000_000} MB).`)
  try {
    return parseDocumentText(await file.text())
  } catch {
    return err('This file could not be read.')
  }
}
