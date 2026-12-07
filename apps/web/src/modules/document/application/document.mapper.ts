import {
  type DocumentV1,
  DocumentV1Schema,
  type DocumentV2,
  DocumentV2Schema,
  LIMITS,
  VERSION,
} from '@pixel-drawer/contract'
import { err, ok, type Result } from '../../../shared/result.ts'
import {
  clonePixelTiles,
  DEFAULT_FPS,
  type EditorDocument,
  fromDense,
  type Layer,
  type PixelTiles,
  parseHex,
  toDense,
  toHex,
} from '../../editor/editor.public.ts'

const CHUNK = 0x8000
const BAND_ROWS = 64

const toBase64 = (bytes: Uint8Array): string => {
  let s = ''
  for (let i = 0; i < bytes.length; i += CHUNK) {
    s += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(s)
}

const fromBase64 = (text: string): Uint8Array<ArrayBuffer> => {
  const bin = atob(text)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return bytes
}

// Streams the cel in row bands, so the dense pixels are never built all at once.
const deflatePixels = async (pixels: PixelTiles): Promise<Uint8Array> => {
  const stream = new CompressionStream('deflate-raw')
  const compressed = new Response(stream.readable).arrayBuffer()
  const writer = stream.writable.getWriter()
  for (let y = 0; y < pixels.height; y += BAND_ROWS) {
    await writer.write(toDense(pixels, y, Math.min(BAND_ROWS, pixels.height - y)))
  }
  await writer.close()
  return new Uint8Array(await compressed)
}

// Returns null when the output exceeds `limit` bytes (decompression bomb guard).
const inflate = async (
  bytes: Uint8Array<ArrayBuffer>,
  limit: number,
): Promise<Uint8Array | null> => {
  const reader = new Blob([bytes])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'))
    .getReader()
  const out = new Uint8Array(limit)
  let n = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return out.subarray(0, n)
    if (n + value.length > limit) {
      await reader.cancel()
      return null
    }
    out.set(value, n)
    n += value.length
  }
}

export const toDocumentV2 = async (doc: EditorDocument): Promise<DocumentV2> => {
  // Copy of the painted tiles, taken before the first await so edits made during a save are
  // not mixed in; each copy is freed as soon as its cel is compressed.
  const pending = doc.layers.map((l) => ({ ...l, cels: l.cels.map((c) => clonePixelTiles(c)) }))
  const layers: DocumentV2['layers'] = []
  for (let l = pending.shift(); l; l = pending.shift()) {
    const cels: string[] = []
    for (let cel = l.cels.shift(); cel; cel = l.cels.shift()) {
      cels.push(toBase64(await deflatePixels(cel)))
    }
    layers.push({ id: l.id, name: l.name, visible: l.visible, cels })
  }
  return {
    format: 'pixel-drawer',
    version: VERSION,
    modifiedAt: doc.modifiedAt,
    width: doc.width,
    height: doc.height,
    palette: [...doc.palette],
    fps: doc.fps,
    layers,
  }
}

type SchemaIssue = { readonly path: readonly PropertyKey[]; readonly message: string }

const describeIssue = (issue: SchemaIssue | undefined): string => {
  const path = issue?.path.join('.')
  const msg = issue?.message ?? 'invalid document'
  return path ? `${path}: ${msg}` : msg
}

type FrameSheet = Omit<DocumentV2, 'format' | 'version'>

// A V1 file is one frame; V1 limits (maxLayers x maxSide^2) fit inside the V2 frame budget.
const sheetFromV1 = (d: DocumentV1): FrameSheet => ({
  modifiedAt: d.modifiedAt,
  width: d.width,
  height: d.height,
  palette: d.palette,
  fps: DEFAULT_FPS,
  layers: d.layers.map((l) => ({ id: l.id, name: l.name, visible: l.visible, cels: [l.data] })),
})

const parseSheet = (input: unknown): Result<FrameSheet> => {
  const version =
    typeof input === 'object' && input !== null && 'version' in input ? input.version : undefined
  if (typeof version === 'number' && version > VERSION) {
    return err('This file was made by a newer Pixel Drawer. Please update the app.')
  }
  if (version === 1) {
    const v1 = DocumentV1Schema.safeParse(input)
    return v1.success ? ok(sheetFromV1(v1.data)) : err(describeIssue(v1.error.issues[0]))
  }
  const v2 = DocumentV2Schema.safeParse(input)
  return v2.success ? ok(v2.data) : err(describeIssue(v2.error.issues[0]))
}

const decodeCel = async (
  data: string,
  width: number,
  height: number,
): Promise<PixelTiles | null> => {
  const size = width * height * 4
  let bytes: Uint8Array | null = null
  try {
    bytes = await inflate(fromBase64(data), size)
  } catch {
    bytes = null
  }
  return bytes?.length === size ? fromDense(bytes, width, height) : null
}

export const fromDocumentJson = async (input: unknown): Promise<Result<EditorDocument>> => {
  const parsed = parseSheet(input)
  if (!parsed.ok) return parsed
  const d = parsed.value
  const layers: Layer[] = []
  for (const l of d.layers) {
    const cels: PixelTiles[] = []
    for (const data of l.cels) {
      const pixels = await decodeCel(data, d.width, d.height)
      if (!pixels) return err(`Layer "${l.name}" has wrong pixel data.`)
      cels.push(pixels)
    }
    layers.push({ id: l.id, name: l.name, visible: l.visible, cels })
  }
  return ok({
    width: d.width,
    height: d.height,
    layers,
    palette: [...new Set(d.palette.map((c) => toHex(parseHex(c))))],
    fps: d.fps,
    modifiedAt: d.modifiedAt,
  })
}

export const parseDocumentText = async (text: string): Promise<Result<EditorDocument>> => {
  if (text.length > LIMITS.maxFileBytes)
    return err(`This file is too large (the limit is ${LIMITS.maxFileBytes / 1_000_000} MB).`)
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return err('This file is not valid JSON.')
  }
  return fromDocumentJson(json)
}
