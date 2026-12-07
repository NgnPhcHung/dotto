import { downloadBlob } from '../../shared/download.ts'
import { err, ok, type Result } from '../../shared/result.ts'
import { compositeLayers, type EditorDocument, frameCount } from '../editor/editor.public.ts'
import { encodePng, scalePixels } from './png-encoder.ts'

const MAX_PNG_SCALE = 16
export const MAX_PNG_SIDE = 4096

const checkScaleRange = (scale: number): Result<number> =>
  Number.isInteger(scale) && scale >= 1 && scale <= MAX_PNG_SCALE
    ? ok(scale)
    : err(`Scale must be a whole number from 1 to ${MAX_PNG_SCALE}.`)

const validateScale = (width: number, height: number, scale: number): Result<number> => {
  const inRange = checkScaleRange(scale)
  if (!inRange.ok) return inRange
  if (Math.max(width, height) * scale > MAX_PNG_SIDE) {
    return err(`Image would be larger than ${MAX_PNG_SIDE} pixels on a side. Use a smaller scale.`)
  }
  return ok(scale)
}

export const exportPngBytes = async (
  doc: EditorDocument,
  scale: number,
  frame: number,
): Promise<Result<Uint8Array<ArrayBuffer>>> => {
  const checked = validateScale(doc.width, doc.height, scale)
  if (!checked.ok) return checked
  const pixels = scalePixels(
    compositeLayers(doc, { frame, onion: false }),
    doc.width,
    doc.height,
    scale,
  )
  return ok(await encodePng(pixels, doc.width * scale, doc.height * scale))
}

export const exportPngFile = async (
  doc: EditorDocument,
  scale: number,
  frame: number,
): Promise<Result<void>> => {
  const bytes = await exportPngBytes(doc, scale, frame)
  if (!bytes.ok) return bytes
  downloadBlob(new Blob([bytes.value], { type: 'image/png' }), 'drawing.png')
  return ok(undefined)
}

export const exportSpriteSheetBytes = async (
  doc: EditorDocument,
  scale: number,
): Promise<Result<Uint8Array<ArrayBuffer>>> => {
  const inRange = checkScaleRange(scale)
  if (!inRange.ok) return inRange
  const n = frameCount(doc)
  const cols = Math.ceil(Math.sqrt(n))
  const rows = Math.ceil(n / cols)
  const cellW = doc.width * scale
  const cellH = doc.height * scale
  const sheetW = cols * cellW
  const sheetH = rows * cellH
  if (Math.max(sheetW, sheetH) > MAX_PNG_SIDE) {
    return err(
      `Sprite sheet would be ${sheetW}x${sheetH} pixels, over the ${MAX_PNG_SIDE} pixel limit on a side. Use a smaller scale or fewer frames.`,
    )
  }
  const sheet = new Uint8ClampedArray(sheetW * sheetH * 4)
  for (let i = 0; i < n; i++) {
    const cell = scalePixels(
      compositeLayers(doc, { frame: i, onion: false }),
      doc.width,
      doc.height,
      scale,
    )
    const x0 = (i % cols) * cellW
    const y0 = Math.floor(i / cols) * cellH
    for (let y = 0; y < cellH; y++) {
      sheet.set(cell.subarray(y * cellW * 4, (y + 1) * cellW * 4), ((y0 + y) * sheetW + x0) * 4)
    }
  }
  return ok(await encodePng(sheet, sheetW, sheetH))
}

export const exportSpriteSheetFile = async (
  doc: EditorDocument,
  scale: number,
): Promise<Result<void>> => {
  const bytes = await exportSpriteSheetBytes(doc, scale)
  if (!bytes.ok) return bytes
  downloadBlob(new Blob([bytes.value], { type: 'image/png' }), 'sprite-sheet.png')
  return ok(undefined)
}
