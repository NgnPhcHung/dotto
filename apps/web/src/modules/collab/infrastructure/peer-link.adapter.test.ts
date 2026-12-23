import { LIMITS } from '@dotto/contract'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LinkMessage, LinkStatus } from '../application/peer-link.port.ts'
import {
  decodeConnectionCode,
  encodeConnectionCode,
  INVALID_CODE_MESSAGE,
} from './connection-code.ts'
import {
  createPeerConnector,
  type LinkChannel,
  type LinkPeerConnection,
} from './peer-link.adapter.ts'

const HOST_SDP =
  'v=0\r\no=- 4611731400430051336 2 IN IP4 127.0.0.1\r\ns=-\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n'
const GUEST_SDP =
  'v=0\r\no=- 7203445125884912234 2 IN IP4 127.0.0.1\r\ns=-\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n'
const CHUNK_BYTES = 64 * 1024
const HEADER_BYTES = 9
const CHUNK_BODY_BYTES = CHUNK_BYTES - HEADER_BYTES
const ONE_MB = 1024 * 1024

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
  isClosed = false

  send(data: Uint8Array<ArrayBuffer>): void {
    this.sent.push(data)
    this.bufferedAmount += data.length
  }

  close(): void {
    this.isClosed = true
    this.readyState = 'closed'
  }

  open(): void {
    this.readyState = 'open'
    this.onopen?.(new Event('open'))
  }

  closeFromPeer(): void {
    this.readyState = 'closed'
    this.onclose?.(new Event('close'))
  }

  receive(data: Uint8Array | string): void {
    const payload = typeof data === 'string' ? data : data.slice().buffer
    this.onmessage?.(new MessageEvent('message', { data: payload }))
  }

  // Loopback: the link reads back its own chunks, as the peer would.
  echoSent(): void {
    for (const chunk of this.sent) this.receive(chunk)
  }

  drain(): void {
    this.bufferedAmount = 0
    this.onbufferedamountlow?.(new Event('bufferedamountlow'))
  }
}

class FakePeerConnection implements LinkPeerConnection {
  iceGatheringState: RTCIceGatheringState = 'new'
  connectionState: RTCPeerConnectionState = 'new'
  localDescription: { sdp: string } | null = null
  onicegatheringstatechange: ((event: Event) => void) | null = null
  onconnectionstatechange: ((event: Event) => void) | null = null
  readonly channel = new FakeChannel()
  readonly channelInits: Array<RTCDataChannelInit> = []
  readonly remoteDescriptions: Array<RTCSessionDescriptionInit> = []
  isClosed = false

  constructor(
    readonly config: RTCConfiguration,
    readonly localSdp: string,
    readonly gathersAtOnce: boolean,
  ) {}

  createDataChannel(_label: string, init: RTCDataChannelInit): LinkChannel {
    this.channelInits.push(init)
    return this.channel
  }

  async setLocalDescription(): Promise<void> {
    this.localDescription = { sdp: this.localSdp }
    this.iceGatheringState = this.gathersAtOnce ? 'complete' : 'gathering'
  }

  async setRemoteDescription(description: RTCSessionDescriptionInit): Promise<void> {
    this.remoteDescriptions.push(description)
  }

  close(): void {
    this.isClosed = true
  }

  failConnection(): void {
    this.connectionState = 'failed'
    this.onconnectionstatechange?.(new Event('connectionstatechange'))
  }
}

const setupConnector = ({ localSdp = HOST_SDP, gathersAtOnce = true } = {}) => {
  const connections: Array<FakePeerConnection> = []
  const connector = createPeerConnector({
    createPeerConnection: (config) => {
      const connection = new FakePeerConnection(config, localSdp, gathersAtOnce)
      connections.push(connection)
      return connection
    },
  })

  return { connector, connections }
}

const setupHost = async () => {
  const { connector, connections } = setupConnector()
  const offer = await connector.createOffer()
  const connection = connections[0]
  if (!offer.ok || !connection) throw new Error('the host offer was not created')

  return { offer: offer.value, link: offer.value.link, connection, channel: connection.channel }
}

const setupOpenHost = async () => {
  const host = await setupHost()
  await host.offer.acceptAnswer(
    await encodeConnectionCode({ v: 1, type: 'answer', sdp: GUEST_SDP }),
  )
  host.channel.open()
  const received: Array<LinkMessage> = []
  host.link.onMessage((message) => received.push(message))

  return { ...host, received }
}

const frame = (typeByte: number, total: number, offset: number, body: Uint8Array): Uint8Array => {
  const chunk = new Uint8Array(HEADER_BYTES + body.length)
  const view = new DataView(chunk.buffer)
  view.setUint8(0, typeByte)
  view.setUint32(1, total)
  view.setUint32(5, offset)
  chunk.set(body, HEADER_BYTES)

  return chunk
}

const patternBytes = (length: number): Uint8Array => Uint8Array.from({ length }, (_, n) => n % 251)

const CONTROL_TEXT = '{"type":"cursor","slot":2,"x":14,"y":9}'
const controlFrame = (): Uint8Array => {
  const body = new TextEncoder().encode(CONTROL_TEXT)

  return frame(2, body.length, 0, body)
}

afterEach(() => {
  vi.useRealTimers()
})

describe('createPeerConnector', () => {
  it('createOffer: uses only the STUN server, one ordered channel, and returns an offer code', async () => {
    const { offer, connection } = await setupHost()

    expect(connection.config).toEqual({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] })
    expect(connection.channelInits).toEqual([{ negotiated: true, id: 0, ordered: true }])
    expect(await decodeConnectionCode(offer.offerCode)).toEqual({
      ok: true,
      value: { v: 1, type: 'offer', sdp: HOST_SDP },
    })
    expect(offer.link.getStatus()).toBe('connecting')
  })

  it('createOffer: when ICE gathering does not finish, makes the code after 5 s with what it has', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { connector } = setupConnector({ gathersAtOnce: false })
    let isSettled = false
    const pending = connector.createOffer().then((result) => {
      isSettled = true
      return result
    })

    await vi.advanceTimersByTimeAsync(4_999)
    const isSettledEarly = isSettled
    await vi.advanceTimersByTimeAsync(1)
    const offer = await pending

    expect(isSettledEarly).toBe(false)
    expect(offer.ok).toBe(true)
  })

  it('acceptOffer: sets the offer and returns an answer code with the local SDP', async () => {
    const { connector, connections } = setupConnector({ localSdp: GUEST_SDP })
    const offerCode = await encodeConnectionCode({ v: 1, type: 'offer', sdp: HOST_SDP })

    const joined = await connector.acceptOffer(offerCode)

    expect(connections[0]?.remoteDescriptions).toEqual([{ type: 'offer', sdp: HOST_SDP }])
    if (!joined.ok) throw new Error(joined.error)
    expect(await decodeConnectionCode(joined.value.answerCode)).toEqual({
      ok: true,
      value: { v: 1, type: 'answer', sdp: GUEST_SDP },
    })
  })

  it('C-6 acceptAnswer: a bad or wrong-type code is not valid and never reaches setRemoteDescription', async () => {
    const { offer, connection } = await setupHost()
    const offerAsAnswer = await encodeConnectionCode({ v: 1, type: 'offer', sdp: GUEST_SDP })

    const truncated = await offer.acceptAnswer('pd1.eJzLSM3JyQ')
    const wrongType = await offer.acceptAnswer(offerAsAnswer)

    expect(truncated).toEqual({ ok: false, error: INVALID_CODE_MESSAGE })
    expect(wrongType).toEqual({ ok: false, error: INVALID_CODE_MESSAGE })
    expect(connection.remoteDescriptions).toEqual([])
    expect(offer.link.getStatus()).toBe('connecting')
  })

  it('C-6 acceptOffer: a bad code is not valid and opens no peer connection', async () => {
    const { connector, connections } = setupConnector()

    const joined = await connector.acceptOffer('dt1.not-a-code')

    expect(joined).toEqual({ ok: false, error: INVALID_CODE_MESSAGE })
    expect(connections).toEqual([])
  })

  it('C-7 connect timeout: no open within 45 s of the answer gives failed and closes the connection', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { offer, link, connection } = await setupHost()
    const statuses: Array<LinkStatus> = []
    link.onStatus((status) => statuses.push(status))
    await offer.acceptAnswer(await encodeConnectionCode({ v: 1, type: 'answer', sdp: GUEST_SDP }))

    vi.advanceTimersByTime(44_999)
    const statusBeforeTimeout = link.getStatus()
    vi.advanceTimersByTime(1)

    expect(statusBeforeTimeout).toBe('connecting')
    expect(statuses).toEqual(['failed'])
    expect(connection.isClosed).toBe(true)
  })

  it('connect timeout: a guest link stays connecting past 45 s', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { connector } = setupConnector({ localSdp: GUEST_SDP })
    const offerCode = await encodeConnectionCode({ v: 1, type: 'offer', sdp: HOST_SDP })
    const joined = await connector.acceptOffer(offerCode)
    if (!joined.ok) throw new Error('the guest answer was not created')

    vi.advanceTimersByTime(120_000)

    expect(joined.value.link.getStatus()).toBe('connecting')
  })

  it('guest close() while connecting gives closed', async () => {
    const { connector } = setupConnector({ localSdp: GUEST_SDP })
    const offerCode = await encodeConnectionCode({ v: 1, type: 'offer', sdp: HOST_SDP })
    const joined = await connector.acceptOffer(offerCode)
    if (!joined.ok) throw new Error('the guest answer was not created')

    joined.value.link.close()

    expect(joined.value.link.getStatus()).toBe('closed')
  })

  it('connect timeout: an open link is still open after 45 s', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { link } = await setupOpenHost()

    vi.advanceTimersByTime(60_000)

    expect(link.getStatus()).toBe('open')
  })

  it('acceptAnswer: a second answer paste is refused, link stays open', async () => {
    const { offer, link, connection, channel } = await setupHost()
    const answerCode = await encodeConnectionCode({ v: 1, type: 'answer', sdp: GUEST_SDP })

    const first = await offer.acceptAnswer(answerCode)
    const second = await offer.acceptAnswer(answerCode)
    channel.open()

    expect(first).toEqual({ ok: true, value: undefined })
    expect(second).toEqual({ ok: false, error: 'This invite is no longer open' })
    expect(connection.remoteDescriptions).toHaveLength(1)
    expect(link.getStatus()).toBe('open')
  })

  it('connect timeout: does not run while the host waits for the reply code', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { link } = await setupHost()

    vi.advanceTimersByTime(120_000)

    expect(link.getStatus()).toBe('connecting')
  })

  it('status: reports open then closed in order, and close() releases the channel and connection', async () => {
    const { offer, link, connection, channel } = await setupHost()
    const statuses: Array<LinkStatus> = []
    link.onStatus((status) => statuses.push(status))

    await offer.acceptAnswer(await encodeConnectionCode({ v: 1, type: 'answer', sdp: GUEST_SDP }))
    channel.open()
    link.close()
    channel.closeFromPeer()

    expect(statuses).toEqual(['open', 'closed'])
    expect(channel.isClosed).toBe(true)
    expect(connection.isClosed).toBe(true)
  })

  it('status: when a listener closes the link on open, a later listener hears closed once and never a stale open', async () => {
    const { link, channel } = await setupHost()
    const seenByFirst: Array<LinkStatus> = []
    const seenBySecond: Array<LinkStatus> = []
    link.onStatus((status) => {
      seenByFirst.push(status)
      if (status === 'open') link.close()
    })
    link.onStatus((status) => seenBySecond.push(status))

    channel.open()

    expect(seenByFirst).toEqual(['open', 'closed'])
    expect(seenBySecond).toEqual(['closed'])
  })

  it('status: a connection failure before open gives failed; a drop after open gives closed', async () => {
    const before = await setupHost()
    const after = await setupOpenHost()

    before.connection.failConnection()
    after.channel.closeFromPeer()

    expect(before.link.getStatus()).toBe('failed')
    expect(after.link.getStatus()).toBe('closed')
  })

  it('send: refused while the link is not open', async () => {
    const { link, channel } = await setupHost()

    const result = link.send({ type: 'control', text: CONTROL_TEXT })

    expect(result).toEqual({ ok: false, error: 'The link is not open' })
    expect(channel.sent).toEqual([])
  })

  it('chunks: a message larger than 64 KB is split and reassembled with equal bytes', async () => {
    const { link, channel, received } = await setupOpenHost()
    const update = patternBytes(200_000)

    link.send({ type: 'update', update })
    channel.echoSent()

    expect(channel.sent).toHaveLength(Math.ceil(update.length / CHUNK_BODY_BYTES))
    expect(channel.sent.every((chunk) => chunk.length <= CHUNK_BYTES)).toBe(true)
    expect(received).toEqual([{ type: 'update', update }])
  })

  it('round trip: control text and a snapshot arrive as sent', async () => {
    const { link, channel, received } = await setupOpenHost()
    const snapshot: LinkMessage = {
      type: 'snapshot',
      documentText: `{"version":2,"name":"Forest tiles","pixels":"${'A'.repeat(150_000)}"}`,
      state: patternBytes(90_000),
    }

    link.send({ type: 'control', text: CONTROL_TEXT })
    link.send(snapshot)
    channel.echoSent()

    expect(received).toEqual([{ type: 'control', text: CONTROL_TEXT }, snapshot])
  })

  it('reassembly cap: a message claiming more than maxPeerMessageBytes is dropped and the link stays open', async () => {
    const { channel, link, received } = await setupOpenHost()
    const total = LIMITS.maxPeerMessageBytes + 1

    channel.receive(frame(1, total, 0, patternBytes(CHUNK_BODY_BYTES)))
    channel.receive(frame(1, total, CHUNK_BODY_BYTES, patternBytes(CHUNK_BODY_BYTES)))
    channel.receive(controlFrame())

    expect(received).toEqual([{ type: 'control', text: CONTROL_TEXT }])
    expect(link.getStatus()).toBe('open')
  })

  it('malformed frames: dropped without closing the link', async () => {
    const { channel, link, received } = await setupOpenHost()
    const body = patternBytes(10)
    const stateLongerThanPayload = new Uint8Array([0, 0, 1, 0, 7, 7])

    channel.receive(frame(9, body.length, 0, body))
    channel.receive(new Uint8Array([1, 0, 0]))
    channel.receive('{"type":"bye"}')
    channel.receive(frame(1, 20, 0, patternBytes(30)))
    channel.receive(frame(1, 20, 10, body))
    channel.receive(frame(3, stateLongerThanPayload.length, 0, stateLongerThanPayload))
    channel.receive(controlFrame())

    expect(received).toEqual([{ type: 'control', text: CONTROL_TEXT }])
    expect(link.getStatus()).toBe('open')
  })

  it('reassembly: a chunk that is neither full nor the last drops the whole message', async () => {
    const { channel, link, received } = await setupOpenHost()
    const body = patternBytes(10)

    channel.receive(frame(1, 20, 0, body))
    channel.receive(frame(1, 20, 10, body))
    channel.receive(controlFrame())

    expect(received).toEqual([{ type: 'control', text: CONTROL_TEXT }])
    expect(link.getStatus()).toBe('open')
  })

  it('reassembly: an empty-body chunk that is not the end drops the whole message', async () => {
    const { channel, link, received } = await setupOpenHost()
    const update = patternBytes(CHUNK_BODY_BYTES + 10)

    channel.receive(frame(1, update.length, 0, update.subarray(0, CHUNK_BODY_BYTES)))
    channel.receive(frame(1, update.length, CHUNK_BODY_BYTES, new Uint8Array(0)))
    channel.receive(frame(1, update.length, CHUNK_BODY_BYTES, update.subarray(CHUNK_BODY_BYTES)))

    expect(received).toEqual([])
    expect(link.getStatus()).toBe('open')
  })

  it('close: a half-received message is dropped, even if its last chunk still arrives', async () => {
    const { channel, link, received } = await setupOpenHost()
    const update = patternBytes(CHUNK_BODY_BYTES + 10)
    // The handler kept from before close() shows what the reassembler still holds.
    const receiveAfterClose = channel.onmessage
    const lastChunk = frame(1, update.length, CHUNK_BODY_BYTES, update.subarray(CHUNK_BODY_BYTES))

    channel.receive(frame(1, update.length, 0, update.subarray(0, CHUNK_BODY_BYTES)))
    link.close()
    receiveAfterClose?.(new MessageEvent('message', { data: lastChunk.slice().buffer }))

    expect(received).toEqual([])
  })

  it('createOffer: when the browser cannot make a description, gives an error and closes the connection', async () => {
    const connection = new FakePeerConnection({}, HOST_SDP, true)
    vi.spyOn(connection, 'setLocalDescription').mockRejectedValue(new Error('no description'))

    const offer = await createPeerConnector({
      createPeerConnection: () => connection,
    }).createOffer()

    expect(offer).toEqual({ ok: false, error: 'Could not start a direct connection' })
    expect(connection.isClosed).toBe(true)
  })

  it('send queue: pauses above 1 MB buffered and resumes on bufferedamountlow', async () => {
    const { link, channel, received } = await setupOpenHost()
    const update = patternBytes(20 * CHUNK_BODY_BYTES)

    link.send({ type: 'update', update })
    const sentWhilePaused = channel.sent.length
    const bufferedWhilePaused = channel.bufferedAmount
    channel.drain()
    channel.echoSent()

    expect(sentWhilePaused).toBe(17)
    expect(bufferedWhilePaused).toBeGreaterThan(ONE_MB)
    expect(channel.sent).toHaveLength(20)
    expect(received).toEqual([{ type: 'update', update }])
  })
})
