import { deflateSync } from 'node:zlib'
import { ConnectionCodeSchema, LIMITS } from '@dotto/contract'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CODE_PREFIX,
  decodeConnectionCode,
  encodeConnectionCode,
  INVALID_CODE_MESSAGE,
} from './connection-code.ts'

const INVALID = { ok: false, error: INVALID_CODE_MESSAGE }

const candidateLines = Array.from(
  { length: 24 },
  (_, n) =>
    `a=candidate:${1_000_000 + n} 1 udp ${2_122_260_223 - n} 192.168.1.${20 + n} ${50_000 + n} typ host generation 0 network-id ${n + 1}`,
)

// Shaped like a Chrome offer after full ICE gathering: about 3 KB.
const REAL_SDP = [
  'v=0',
  'o=- 4611731400430051336 2 IN IP4 127.0.0.1',
  's=-',
  't=0 0',
  'a=group:BUNDLE 0',
  'a=extmap-allow-mixed',
  'a=msid-semantic: WMS',
  'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
  'c=IN IP4 0.0.0.0',
  ...candidateLines,
  'a=candidate:842163049 1 udp 1686052607 203.0.113.42 61234 typ srflx raddr 192.168.1.20 rport 50000 generation 0 network-id 1',
  'a=ice-ufrag:EsAw',
  'a=ice-pwd:P2uYro0UCOQ4zxjKXaWCBui1',
  'a=ice-options:trickle',
  'a=fingerprint:sha-256 D2:FA:0E:C3:22:59:5E:14:95:69:92:3D:13:B4:84:24:2C:C2:A2:C0:3E:FD:34:8E:5E:EA:6F:AF:52:CE:E6:0F',
  'a=setup:actpass',
  'a=mid:0',
  'a=sctp-port:5000',
  'a=max-message-size:262144',
  '',
].join('\r\n')

// Builds a code from any text, to reach the checks after inflating.
const codeOfText = async (text: string): Promise<string> => {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('deflate'))
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer())
  const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join('')
  const body = btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')

  return `${CODE_PREFIX}${body}`
}

const BASE64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

const replaceCharAt = (text: string, index: number): string => {
  // Flips the top bit of the 6-bit value, so even the last char's decoded bytes change (its low bits can be padding).
  const next = BASE64URL_ALPHABET.indexOf(text[index] ?? '') < 32 ? '_' : 'A'

  return `${text.slice(0, index)}${next}${text.slice(index + 1)}`
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('connection code', () => {
  it('round trip: a real-size offer decodes to the same code and stays well under the cap', async () => {
    const code = { v: 1, type: 'offer', sdp: REAL_SDP } as const

    const text = await encodeConnectionCode(code)

    expect(REAL_SDP.length).toBeGreaterThan(2_000)
    expect(text.startsWith(CODE_PREFIX)).toBe(true)
    expect(text.length).toBeLessThan(LIMITS.maxCodeChars / 4)
    expect(await decodeConnectionCode(text)).toEqual({ ok: true, value: code })
  })

  it('decode: ignores spaces and line breaks around a pasted code', async () => {
    const code = { v: 1, type: 'answer', sdp: REAL_SDP } as const
    const text = await encodeConnectionCode(code)

    expect(await decodeConnectionCode(`  ${text}\n`)).toEqual({ ok: true, value: code })
  })

  it('C-6 truncated code: not valid', async () => {
    const text = await encodeConnectionCode({ v: 1, type: 'offer', sdp: REAL_SDP })

    expect(await decodeConnectionCode(text.slice(0, Math.floor(text.length / 2)))).toEqual(INVALID)
  })

  it('C-6 one character edited anywhere in the body: not valid', async () => {
    const text = await encodeConnectionCode({ v: 1, type: 'offer', sdp: REAL_SDP })
    const results = await Promise.all(
      Array.from({ length: text.length - CODE_PREFIX.length }, (_, n) =>
        decodeConnectionCode(replaceCharAt(text, CODE_PREFIX.length + n)),
      ),
    )

    expect(results.length).toBeGreaterThan(500)
    expect(results.filter((result) => result.ok)).toEqual([])
  })

  it('C-6 wrong prefix: not valid', async () => {
    const text = await encodeConnectionCode({ v: 1, type: 'offer', sdp: REAL_SDP })

    expect(await decodeConnectionCode(`dt9.${text.slice(CODE_PREFIX.length)}`)).toEqual(INVALID)
  })

  it('C-6 code over the length cap: not valid, even when its content is a valid code', async () => {
    const json = JSON.stringify({ v: 1, type: 'offer', sdp: 'x'.repeat(13_000) })
    // Stored (level 0) deflate makes the code longer than the JSON, so only the length cap rejects it.
    const text = `${CODE_PREFIX}${deflateSync(json, { level: 0 }).toString('base64url')}`

    expect(ConnectionCodeSchema.safeParse(JSON.parse(json)).success).toBe(true)
    expect(json.length).toBeLessThan(LIMITS.maxCodeChars)
    expect(text.length).toBeGreaterThan(LIMITS.maxCodeChars)
    expect(await decodeConnectionCode(text)).toEqual(INVALID)
  })

  it('C-6 characters outside base64url: not valid', async () => {
    expect(await decodeConnectionCode(`${CODE_PREFIX}abc+/def=`)).toEqual(INVALID)
  })

  it('C-6 valid deflate of text that is not JSON: not valid', async () => {
    expect(await decodeConnectionCode(await codeOfText('v=0 o=- s=- not json'))).toEqual(INVALID)
  })

  it('C-6 valid deflate of JSON that fails the schema: not valid', async () => {
    const extraKey = JSON.stringify({ v: 1, type: 'offer', sdp: REAL_SDP, admin: true })
    const wrongType = JSON.stringify({ v: 1, type: 'reply', sdp: REAL_SDP })

    expect(await decodeConnectionCode(await codeOfText(extraKey))).toEqual(INVALID)
    expect(await decodeConnectionCode(await codeOfText(wrongType))).toEqual(INVALID)
  })

  it('C-6 zip bomb: a small code that inflates past the cap is not valid and never reaches the schema', async () => {
    const bomb = await codeOfText(
      JSON.stringify({ v: 1, type: 'offer', sdp: 'a'.repeat(10_000_000) }),
    )
    const safeParse = vi.spyOn(ConnectionCodeSchema, 'safeParse')

    const result = await decodeConnectionCode(bomb)

    expect(bomb.length).toBeLessThan(LIMITS.maxCodeChars)
    expect(result).toEqual(INVALID)
    expect(safeParse).not.toHaveBeenCalled()
  })
})
