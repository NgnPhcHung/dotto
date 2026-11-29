import { type DocumentV1, DocumentV1Schema, LIMITS, VERSION } from '@pixel-drawer/contract'
import { err, ok, type Result } from '../../../shared/result.ts'
import { type EditorDocument, type Layer, parseHex, toHex } from '../../editor/editor.public.ts'

const CHUNK = 0x8000

const toBase64 = (bytes: Uint8Array): string => {
  let s = ''
  for (let i = 0; i < bytes.length; i += CHUNK) {
    s += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(s)
}

const fromBase64 = (text: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0))

const deflate = async (bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array> =>
  new Uint8Array(
    await new Response(
      new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw')),
    ).arrayBuffer(),
  )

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

export const toDocumentV1 = async (doc: EditorDocument): Promise<DocumentV1> => ({
  format: 'pixel-drawer',
  version: VERSION,
  modifiedAt: doc.modifiedAt,
  width: doc.width,
  height: doc.height,
  palette: [...doc.palette],
  layers: await Promise.all(
    doc.layers.map(async (l) => ({
      id: l.id,
      name: l.name,
      visible: l.visible,
      data: toBase64(await deflate(new Uint8Array(l.pixels))),
    })),
  ),
})

export const fromDocumentV1 = async (input: unknown): Promise<Result<EditorDocument>> => {
  if (typeof input === 'object' && input !== null && 'version' in input) {
    const v = input.version
    if (typeof v === 'number' && v > 1) {
      return err('This file was made by a newer Pixel Drawer. Please update the app.')
    }
  }
  const parsed = DocumentV1Schema.safeParse(input)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const path = issue?.path.join('.')
    const msg = issue?.message ?? 'invalid document'
    return err(path ? `${path}: ${msg}` : msg)
  }
  const d = parsed.data
  const size = d.width * d.height * 4
  const layers: Layer[] = []
  for (const l of d.layers) {
    let bytes: Uint8Array | null = null
    try {
      bytes = await inflate(fromBase64(l.data), size)
    } catch {
      bytes = null
    }
    if (bytes?.length !== size) return err(`Layer "${l.name}" has wrong pixel data.`)
    layers.push({
      id: l.id,
      name: l.name,
      visible: l.visible,
      pixels: new Uint8ClampedArray(bytes),
    })
  }
  return ok({
    width: d.width,
    height: d.height,
    layers,
    palette: [...new Set(d.palette.map((c) => toHex(parseHex(c))))],
    modifiedAt: d.modifiedAt,
  })
}

export const parseDocumentText = async (text: string): Promise<Result<EditorDocument>> => {
  if (text.length > LIMITS.maxFileBytes) return err('This file is too large (the limit is 10 MB).')
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return err('This file is not valid JSON.')
  }
  return fromDocumentV1(json)
}
