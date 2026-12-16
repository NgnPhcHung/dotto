import { LIMITS } from '@dotto/contract'
import { describe, expect, it, vi } from 'vitest'
import type { LinkMessage } from '../application/peer-link.port.ts'
import {
  createPeerConnector,
  type LinkChannel,
  type LinkPeerConnection,
} from './peer-link.adapter.ts'

// A small cap, so a message just over it is cheap to build.
vi.mock('@dotto/contract', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dotto/contract')>()

  return { ...actual, LIMITS: { ...actual.LIMITS, maxPeerMessageBytes: 200_000 } }
})

const HEADER_BYTES = 9
const CHUNK_BODY_BYTES = 64 * 1024 - HEADER_BYTES
const OVER_PAUSE_LINE_BYTES = 2 * 1024 * 1024

class FakeChannel implements LinkChannel {
  binaryType: BinaryType = 'blob'
  bufferedAmount = 0
  bufferedAmountLowThreshold = 0
  readyState: RTCDataChannelState = 'connecting'
  onopen: ((event: Event) => void) | null = null
  onclose: ((event: Event) => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  onbufferedamountlow: ((event: Event) => void) | null = null
  readonly sent: Array<Uint8Array> = []

  send(data: Uint8Array<ArrayBuffer>): void {
    this.sent.push(data)
    this.bufferedAmount += data.length
  }

  close(): void {
    this.readyState = 'closed'
  }

  open(): void {
    this.readyState = 'open'
    this.onopen?.(new Event('open'))
  }

  receive(chunk: Uint8Array): void {
    this.onmessage?.(new MessageEvent('message', { data: chunk.slice().buffer }))
  }

  drain(): void {
    this.bufferedAmount = 0
    this.onbufferedamountlow?.(new Event('bufferedamountlow'))
  }
}

class FakePeerConnection implements LinkPeerConnection {
  iceGatheringState: RTCIceGatheringState = 'complete'
  connectionState: RTCPeerConnectionState = 'new'
  localDescription = { sdp: 'v=0\r\n' }
  onicegatheringstatechange: ((event: Event) => void) | null = null
  onconnectionstatechange: ((event: Event) => void) | null = null
  readonly channel = new FakeChannel()

  createDataChannel(): LinkChannel {
    return this.channel
  }

  async setLocalDescription(): Promise<void> {}

  async setRemoteDescription(): Promise<void> {}

  close(): void {}
}

const setupOpenLink = async () => {
  const connection = new FakePeerConnection()
  const offer = await createPeerConnector({ createPeerConnection: () => connection }).createOffer()
  if (!offer.ok) throw new Error(offer.error)
  connection.channel.open()
  const received: Array<LinkMessage> = []
  offer.value.link.onMessage((message) => received.push(message))

  return { link: offer.value.link, channel: connection.channel, received }
}

// Splits an update the way a well-behaved peer does: full chunks, then the rest.
const receiveWholeUpdate = (channel: FakeChannel, bytes: Uint8Array): void => {
  for (let offset = 0; offset < bytes.length; offset += CHUNK_BODY_BYTES) {
    const body = bytes.subarray(offset, offset + CHUNK_BODY_BYTES)
    const chunk = new Uint8Array(HEADER_BYTES + body.length)
    const view = new DataView(chunk.buffer)
    view.setUint8(0, 1)
    view.setUint32(1, bytes.length)
    view.setUint32(5, offset)
    chunk.set(body, HEADER_BYTES)
    channel.receive(chunk)
  }
}

const patternBytes = (length: number): Uint8Array => Uint8Array.from({ length }, (_, n) => n % 251)

describe('peer link caps', () => {
  it('reassembly cap: a complete message one byte over the cap is dropped; one at the cap arrives', async () => {
    const { channel, received } = await setupOpenLink()
    const atCap = patternBytes(LIMITS.maxPeerMessageBytes)

    receiveWholeUpdate(channel, patternBytes(LIMITS.maxPeerMessageBytes + 1))
    receiveWholeUpdate(channel, atCap)

    expect(received).toEqual([{ type: 'update', update: atCap }])
  })

  it('send queue cap: a peer that never drains fails the link once queued bytes pass the cap', async () => {
    const { link, channel } = await setupOpenLink()
    channel.bufferedAmount = OVER_PAUSE_LINE_BYTES

    const first = link.send({ type: 'update', update: patternBytes(150_000) })
    const upToCap = link.send({ type: 'update', update: patternBytes(50_000) })
    const overCap = link.send({ type: 'update', update: patternBytes(1) })
    channel.drain()

    expect(first.ok).toBe(true)
    expect(upToCap.ok).toBe(true)
    expect(overCap).toEqual({ ok: false, error: 'The other person is too slow to keep up' })
    expect(link.getStatus()).toBe('failed')
    expect(channel.readyState).toBe('closed')
    expect(channel.sent).toEqual([])
  })

  it('send queue cap: bytes the channel takes free room in the queue', async () => {
    const { link, channel } = await setupOpenLink()
    channel.bufferedAmount = OVER_PAUSE_LINE_BYTES

    const first = link.send({ type: 'update', update: patternBytes(LIMITS.maxPeerMessageBytes) })
    channel.drain()
    const second = link.send({ type: 'update', update: patternBytes(LIMITS.maxPeerMessageBytes) })

    expect(first.ok).toBe(true)
    expect(second.ok).toBe(true)
    expect(link.getStatus()).toBe('open')
  })

  it('send queue cap: ending the link clears the queue, so a late bufferedamountlow sends nothing', async () => {
    const { link, channel } = await setupOpenLink()
    channel.bufferedAmount = OVER_PAUSE_LINE_BYTES
    const pumpAfterEnd = channel.onbufferedamountlow

    link.send({ type: 'update', update: patternBytes(150_000) })
    link.send({ type: 'update', update: patternBytes(50_000) })
    link.send({ type: 'update', update: patternBytes(1) })
    channel.readyState = 'open'
    channel.bufferedAmount = 0
    pumpAfterEnd?.(new Event('bufferedamountlow'))

    expect(link.getStatus()).toBe('failed')
    expect(channel.sent).toEqual([])
  })

  it('send queue cap: queued bytes are counted exactly, so after a full drain the cap still holds', async () => {
    const { link, channel } = await setupOpenLink()
    channel.bufferedAmount = OVER_PAUSE_LINE_BYTES

    link.send({ type: 'update', update: patternBytes(150_000) })
    channel.drain()
    channel.bufferedAmount = OVER_PAUSE_LINE_BYTES
    const atCap = link.send({ type: 'update', update: patternBytes(LIMITS.maxPeerMessageBytes) })
    const overCap = link.send({ type: 'update', update: patternBytes(1) })

    expect(atCap.ok).toBe(true)
    expect(overCap).toEqual({ ok: false, error: 'The other person is too slow to keep up' })
  })
})
