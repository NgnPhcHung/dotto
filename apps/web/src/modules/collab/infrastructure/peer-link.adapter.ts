import { LIMITS } from '@dotto/contract'
import { err, ok, type Result } from '../../../shared/result.ts'
import type {
  GuestAnswer,
  HostOffer,
  LinkMessage,
  LinkStatus,
  PeerConnector,
  PeerLink,
} from '../application/peer-link.port.ts'
import {
  decodeConnectionCode,
  encodeConnectionCode,
  INVALID_CODE_MESSAGE,
} from './connection-code.ts'

// -- Browser surface --

/** The part of `RTCDataChannel` the link uses; the real class fits it. */
export type LinkChannel = {
  binaryType: BinaryType
  readonly bufferedAmount: number
  bufferedAmountLowThreshold: number
  readonly readyState: RTCDataChannelState
  onopen: ((event: Event) => void) | null
  onclose: ((event: Event) => void) | null
  onmessage: ((event: MessageEvent) => void) | null
  onbufferedamountlow: ((event: Event) => void) | null
  send(data: Uint8Array<ArrayBuffer>): void
  close(): void
}

/** The part of `RTCPeerConnection` the link uses; the real class fits it. */
export type LinkPeerConnection = {
  readonly iceGatheringState: RTCIceGatheringState
  readonly connectionState: RTCPeerConnectionState
  readonly localDescription: { readonly sdp: string } | null
  onicegatheringstatechange: ((event: Event) => void) | null
  onconnectionstatechange: ((event: Event) => void) | null
  createDataChannel(label: string, init: RTCDataChannelInit): LinkChannel
  setLocalDescription(): Promise<void>
  setRemoteDescription(description: RTCSessionDescriptionInit): Promise<void>
  close(): void
}

export type CreatePeerConnection = (config: RTCConfiguration) => LinkPeerConnection

// -- Constants --

// REQ-07: the public STUN server is the only server the link contacts. Room codes pass the
// connection codes through /api/room before the link exists; the link itself never uses it.
const RTC_CONFIG: RTCConfiguration = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] }
// Both sides create the same channel, so no ondatachannel round trip is needed.
const CHANNEL_INIT: RTCDataChannelInit = { negotiated: true, id: 0, ordered: true }
const ICE_GATHERING_TIMEOUT_MS = 5_000
const CONNECT_TIMEOUT_MS = 45_000
const CHUNK_BYTES = 64 * 1024
const MAX_BUFFERED_BYTES = 1024 * 1024
// type byte, total length, offset: both u32 big-endian
const HEADER_BYTES = 9
const CHUNK_BODY_BYTES = CHUNK_BYTES - HEADER_BYTES
const SNAPSHOT_STATE_LENGTH_BYTES = 4
const CONNECT_ERROR_MESSAGE = 'Could not start a direct connection'

const TYPE_BYTE = { update: 1, control: 2, snapshot: 3 } as const satisfies Record<
  LinkMessage['type'],
  number
>

// -- Message bytes --

type Payload = { typeByte: number; bytes: Uint8Array }

const encodeSnapshot = (documentText: string, state: Uint8Array): Uint8Array => {
  const documentBytes = new TextEncoder().encode(documentText)
  const bytes = new Uint8Array(SNAPSHOT_STATE_LENGTH_BYTES + state.length + documentBytes.length)
  new DataView(bytes.buffer).setUint32(0, state.length)
  bytes.set(state, SNAPSHOT_STATE_LENGTH_BYTES)
  bytes.set(documentBytes, SNAPSHOT_STATE_LENGTH_BYTES + state.length)

  return bytes
}

const encodePayload = (message: LinkMessage): Payload => {
  switch (message.type) {
    case 'update':
      return { typeByte: TYPE_BYTE.update, bytes: message.update }
    case 'control':
      return { typeByte: TYPE_BYTE.control, bytes: new TextEncoder().encode(message.text) }
    case 'snapshot':
      return {
        typeByte: TYPE_BYTE.snapshot,
        bytes: encodeSnapshot(message.documentText, message.state),
      }
  }
}

const decodeSnapshot = (bytes: Uint8Array): LinkMessage | null => {
  if (bytes.length < SNAPSHOT_STATE_LENGTH_BYTES) return null
  const stateLength = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0)
  const stateEnd = SNAPSHOT_STATE_LENGTH_BYTES + stateLength
  if (stateEnd > bytes.length) return null

  return {
    type: 'snapshot',
    state: bytes.slice(SNAPSHOT_STATE_LENGTH_BYTES, stateEnd),
    documentText: new TextDecoder().decode(bytes.subarray(stateEnd)),
  }
}

const DECODE_BY_TYPE_BYTE: Readonly<Record<number, (bytes: Uint8Array) => LinkMessage | null>> = {
  [TYPE_BYTE.update]: (bytes) => ({ type: 'update', update: bytes }),
  [TYPE_BYTE.control]: (bytes) => ({ type: 'control', text: new TextDecoder().decode(bytes) }),
  [TYPE_BYTE.snapshot]: decodeSnapshot,
}

const decodePayload = ({ typeByte, bytes }: Payload): LinkMessage | null =>
  DECODE_BY_TYPE_BYTE[typeByte]?.(bytes) ?? null

// -- Chunks --

type ChunkHeader = { typeByte: number; total: number; offset: number }

const makeChunk = (payload: Payload, offset: number): Uint8Array<ArrayBuffer> => {
  const body = payload.bytes.subarray(offset, offset + CHUNK_BODY_BYTES)
  const chunk = new Uint8Array(HEADER_BYTES + body.length)
  const view = new DataView(chunk.buffer)
  view.setUint8(0, payload.typeByte)
  view.setUint32(1, payload.bytes.length)
  view.setUint32(5, offset)
  chunk.set(body, HEADER_BYTES)

  return chunk
}

const readChunkHeader = (chunk: Uint8Array): ChunkHeader | null => {
  if (chunk.length < HEADER_BYTES) return null
  const view = new DataView(chunk.buffer, chunk.byteOffset)
  const header = { typeByte: view.getUint8(0), total: view.getUint32(1), offset: view.getUint32(5) }
  const bodyLength = chunk.length - HEADER_BYTES
  const isKnownType = DECODE_BY_TYPE_BYTE[header.typeByte] !== undefined
  // Every chunk but the last is full: small chunks would grow the part list far faster than the
  // bytes they carry. An empty body passes only as the whole of an empty message.
  const isFullOrLast =
    bodyLength === CHUNK_BODY_BYTES || header.offset + bodyLength === header.total
  const fitsTotal = header.offset + bodyLength <= header.total
  const isUnderCap = header.total <= LIMITS.maxPeerMessageBytes

  return isKnownType && isFullOrLast && fitsTotal && isUnderCap ? header : null
}

const concatParts = (parts: ReadonlyArray<Uint8Array>, total: number): Uint8Array => {
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    bytes.set(part, offset)
    offset += part.length
  }

  return bytes
}

type Assembly = ChunkHeader & { parts: Array<Uint8Array>; received: number }

type Reassembler = { receive(chunk: Uint8Array): void; reset(): void }

// Chunks arrive in order on the one ordered channel. Parts are kept as they come and all but the
// last are full, so memory follows the bytes really received, not the total a peer claims.
// A bad chunk drops the whole message.
const createReassembler = (deliver: (payload: Payload) => void): Reassembler => {
  let assembly: Assembly | null = null

  const continues = (current: Assembly | null, header: ChunkHeader): current is Assembly =>
    current !== null &&
    current.typeByte === header.typeByte &&
    current.total === header.total &&
    current.received === header.offset

  return {
    receive(chunk) {
      const header = readChunkHeader(chunk)
      const body = chunk.subarray(HEADER_BYTES)
      if (header?.offset === 0) assembly = { ...header, parts: [], received: 0 }
      if (!header || !continues(assembly, header)) {
        assembly = null
        return
      }
      assembly.parts.push(body)
      assembly.received += body.length
      if (assembly.received < assembly.total) return
      deliver({ typeByte: assembly.typeByte, bytes: concatParts(assembly.parts, assembly.total) })
      assembly = null
    },
    reset() {
      assembly = null
    },
  }
}

// -- Link --

type LinkControl = { link: PeerLink; startConnectTimer(): void; fail(): void }

const createLink = (connection: LinkPeerConnection, channel: LinkChannel): LinkControl => {
  const messageListeners = new Set<(message: LinkMessage) => void>()
  const statusListeners = new Set<(status: LinkStatus) => void>()
  const queue: Array<{ payload: Payload; offset: number }> = []
  // Body bytes still in the queue: the local side of the send cap.
  let queuedBytes = 0
  let status: LinkStatus = 'connecting'
  let connectTimer: ReturnType<typeof setTimeout> | undefined

  const setStatus = (next: LinkStatus): void => {
    if (next === status) return
    status = next
    for (const listener of statusListeners) {
      // A listener may end the link; the rest then hear only the newer status, once.
      if (status !== next) return
      listener(next)
    }
  }

  const reassembler = createReassembler((payload) => {
    const message = decodePayload(payload)
    if (!message) return
    for (const listener of messageListeners) listener(message)
  })

  const end = (next: 'closed' | 'failed'): void => {
    if (status === 'closed' || status === 'failed') return
    clearTimeout(connectTimer)
    queue.length = 0
    queuedBytes = 0
    reassembler.reset()
    channel.onopen = null
    channel.onclose = null
    channel.onmessage = null
    channel.onbufferedamountlow = null
    connection.onconnectionstatechange = null
    channel.close()
    connection.close()
    setStatus(next)
  }

  // Once open, any end is a close; before that it is a failure to connect.
  const endByNetwork = (): void => end(status === 'open' ? 'closed' : 'failed')

  const pump = (): void => {
    while (
      queue[0] &&
      channel.readyState === 'open' &&
      channel.bufferedAmount <= MAX_BUFFERED_BYTES
    ) {
      const head = queue[0]
      const chunk = makeChunk(head.payload, head.offset)
      head.offset += CHUNK_BODY_BYTES
      if (head.offset >= head.payload.bytes.length) queue.shift()
      queuedBytes -= chunk.length - HEADER_BYTES
      channel.send(chunk)
    }
  }

  channel.binaryType = 'arraybuffer'
  channel.bufferedAmountLowThreshold = MAX_BUFFERED_BYTES
  channel.onbufferedamountlow = pump
  channel.onopen = () => {
    clearTimeout(connectTimer)
    setStatus('open')
  }
  channel.onclose = endByNetwork
  channel.onmessage = (event) => {
    if (event.data instanceof ArrayBuffer) reassembler.receive(new Uint8Array(event.data))
  }
  connection.onconnectionstatechange = () => {
    if (connection.connectionState === 'failed') endByNetwork()
  }

  const link: PeerLink = {
    send(message) {
      if (status !== 'open') return err('The link is not open')
      const payload = encodePayload(message)
      if (payload.bytes.length > LIMITS.maxPeerMessageBytes) return err('The message is too large')
      // Dropping an update would leave the other tab out of sync, so a peer this far behind ends the link.
      if (queuedBytes + payload.bytes.length > LIMITS.maxPeerMessageBytes) {
        end('failed')
        return err('The other person is too slow to keep up')
      }
      queue.push({ payload, offset: 0 })
      queuedBytes += payload.bytes.length
      pump()

      return ok(undefined)
    },
    onMessage(listener) {
      messageListeners.add(listener)
      return () => {
        messageListeners.delete(listener)
      }
    },
    onStatus(listener) {
      statusListeners.add(listener)
      return () => {
        statusListeners.delete(listener)
      }
    },
    getStatus: () => status,
    close: () => end('closed'),
  }

  return {
    link,
    // Host only: armed once the answer is pasted. The guest has no timer, it waits for the host's paste.
    startConnectTimer() {
      if (status !== 'connecting') return
      connectTimer = setTimeout(() => end('failed'), CONNECT_TIMEOUT_MS)
    },
    fail: () => end('failed'),
  }
}

// -- Code exchange --

// Non-trickle: the code carries every candidate gathered, so one paste each way is enough.
const waitForIceGathering = (connection: LinkPeerConnection): Promise<void> =>
  new Promise((resolve) => {
    if (connection.iceGatheringState === 'complete') {
      resolve()
      return
    }
    const done = (): void => {
      clearTimeout(timer)
      connection.onicegatheringstatechange = null
      resolve()
    }
    const timer = setTimeout(done, ICE_GATHERING_TIMEOUT_MS)
    connection.onicegatheringstatechange = () => {
      if (connection.iceGatheringState === 'complete') done()
    }
  })

const describeLocal = async (
  connection: LinkPeerConnection,
  type: 'offer' | 'answer',
): Promise<string | null> => {
  try {
    await connection.setLocalDescription()
    await waitForIceGathering(connection)
    const sdp = connection.localDescription?.sdp

    return sdp ? await encodeConnectionCode({ v: 1, type, sdp }) : null
  } catch {
    // The browser could not make a description; the caller closes the link and shows the error.
    return null
  }
}

type OpenedLink = LinkControl & { connection: LinkPeerConnection }

const openLink = (createPeerConnection: CreatePeerConnection): OpenedLink | null => {
  try {
    const connection = createPeerConnection(RTC_CONFIG)
    const control = createLink(connection, connection.createDataChannel('dotto', CHANNEL_INIT))

    return { ...control, connection }
  } catch {
    // WebRTC is missing or blocked in this browser.
    return null
  }
}

export type PeerConnectorOptions = { createPeerConnection?: CreatePeerConnection }

export const createPeerConnector = ({
  createPeerConnection = (config) => new RTCPeerConnection(config),
}: PeerConnectorOptions = {}): PeerConnector => ({
  async createOffer(): Promise<Result<HostOffer>> {
    const control = openLink(createPeerConnection)
    if (!control) return err(CONNECT_ERROR_MESSAGE)
    const { connection } = control
    const offerCode = await describeLocal(connection, 'offer')
    if (!offerCode) {
      control.fail()
      return err(CONNECT_ERROR_MESSAGE)
    }
    let isAnswerAccepted = false

    return ok({
      link: control.link,
      offerCode,
      async acceptAnswer(answerCode) {
        const decoded = await decodeConnectionCode(answerCode)
        if (!decoded.ok || decoded.value.type !== 'answer') return err(INVALID_CODE_MESSAGE)
        if (isAnswerAccepted || control.link.getStatus() !== 'connecting') {
          return err('This invite is no longer open')
        }
        isAnswerAccepted = true
        try {
          await connection.setRemoteDescription({ type: 'answer', sdp: decoded.value.sdp })
        } catch {
          // The browser refused the SDP: the code decoded but does not describe a usable peer.
          control.fail()
          return err(INVALID_CODE_MESSAGE)
        }
        control.startConnectTimer()

        return ok(undefined)
      },
    })
  },

  async acceptOffer(offerCode): Promise<Result<GuestAnswer>> {
    const decoded = await decodeConnectionCode(offerCode)
    if (!decoded.ok || decoded.value.type !== 'offer') return err(INVALID_CODE_MESSAGE)
    const control = openLink(createPeerConnection)
    if (!control) return err(CONNECT_ERROR_MESSAGE)
    const { connection } = control
    try {
      await connection.setRemoteDescription({ type: 'offer', sdp: decoded.value.sdp })
    } catch {
      control.fail()
      return err(INVALID_CODE_MESSAGE)
    }
    const answerCode = await describeLocal(connection, 'answer')
    if (!answerCode) {
      control.fail()
      return err(CONNECT_ERROR_MESSAGE)
    }

    return ok({ link: control.link, answerCode })
  },
})
