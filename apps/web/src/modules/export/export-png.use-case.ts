import { downloadBlob } from '../../shared/download.ts'
import { err, ok, type Result } from '../../shared/result.ts'
import { compositeLayers, type EditorDocument } from '../editor/editor.public.ts'
import { encodePng, scalePixels } from './png-encoder.ts'

const MAX_PNG_SCALE = 16
export const MAX_PNG_SIDE = 4096

const validateScale = (width: number, height: number, scale: number): Result<number> => {
  if (!Number.isInteger(scale) || scale < 1 || scale > MAX_PNG_SCALE) {
    return err(`Scale must be a whole number from 1 to ${MAX_PNG_SCALE}.`)
  }
  if (Math.max(width, height) * scale > MAX_PNG_SIDE) {
    return err(`Image would be larger than ${MAX_PNG_SIDE} pixels on a side. Use a smaller scale.`)
  }
  return ok(scale)
}

export const exportPngBytes = async (
  doc: EditorDocument,
  scale: number,
): Promise<Result<Uint8Array<ArrayBuffer>>> => {
  const checked = validateScale(doc.width, doc.height, scale)
  if (!checked.ok) return checked
  const pixels = scalePixels(compositeLayers(doc), doc.width, doc.height, scale)
  return ok(await encodePng(pixels, doc.width * scale, doc.height * scale))
}

export const exportPngFile = async (doc: EditorDocument, scale: number): Promise<Result<void>> => {
  const bytes = await exportPngBytes(doc, scale)
  if (!bytes.ok) return bytes
  downloadBlob(new Blob([bytes.value], { type: 'image/png' }), 'drawing.png')
  return ok(undefined)
}
