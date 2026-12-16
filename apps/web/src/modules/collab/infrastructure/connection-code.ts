import { type ConnectionCode, ConnectionCodeSchema, LIMITS } from '@dotto/contract'
import { err, ok, type Result } from '../../../shared/result.ts'

export const CODE_PREFIX = 'pd1.'
export const INVALID_CODE_MESSAGE = 'This code is not valid'

const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/

// -- Encode --

const deflate = async (bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array> => {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))

  return new Uint8Array(await new Response(stream).arrayBuffer())
}

const toBase64Url = (bytes: Uint8Array): string => {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)

  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

export const encodeConnectionCode = async (code: ConnectionCode): Promise<string> => {
  const compressed = await deflate(new TextEncoder().encode(JSON.stringify(code)))

  return `${CODE_PREFIX}${toBase64Url(compressed)}`
}

// -- Decode --

// atob throws on a bad length; the caller's try/catch turns it into the invalid-code result.
const fromBase64Url = (text: string): Uint8Array<ArrayBuffer> => {
  const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'))

  return Uint8Array.from(binary, (char) => char.charCodeAt(0))
}

// Reads chunk by chunk and stops past the cap, so a small code cannot inflate into a huge string.
const inflateWithCap = async (bytes: Uint8Array<ArrayBuffer>): Promise<string | null> => {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'))
  const reader = stream.getReader()
  const chunks: Array<Uint8Array> = []
  let total = 0
  for (let read = await reader.read(); !read.done; read = await reader.read()) {
    total += read.value.length
    if (total > LIMITS.maxCodeChars) {
      await reader.cancel()

      return null
    }
    chunks.push(read.value)
  }
  const decoder = new TextDecoder('utf-8', { fatal: true })

  return chunks.map((chunk) => decoder.decode(chunk, { stream: true })).join('') + decoder.decode()
}

const parseCode = async (body: string): Promise<ConnectionCode | null> => {
  try {
    const text = await inflateWithCap(fromBase64Url(body))
    if (text === null) return null
    const parsed = ConnectionCodeSchema.safeParse(JSON.parse(text))

    return parsed.success ? parsed.data : null
  } catch {
    // Bad base64, a broken or checksum-failing deflate stream, bad UTF-8, non-JSON, or a zod throw: all one invalid code.
    return null
  }
}

export const decodeConnectionCode = async (text: string): Promise<Result<ConnectionCode>> => {
  const trimmed = text.trim()
  const body = trimmed.slice(CODE_PREFIX.length)
  const isWellFormed =
    trimmed.length <= LIMITS.maxCodeChars &&
    trimmed.startsWith(CODE_PREFIX) &&
    BASE64URL_PATTERN.test(body)
  if (!isWellFormed) return err(INVALID_CODE_MESSAGE)
  const code = await parseCode(body)

  return code ? ok(code) : err(INVALID_CODE_MESSAGE)
}
