import type { Result } from '../../../shared/result.ts'

// closed and failed are final. failed: the link never opened (host-only 45 s timeout, or setup error), or it was
// open and the other person could not keep up (the send queue passed the cap).
export type LinkStatus = 'connecting' | 'open' | 'closed' | 'failed'

// control text is not checked by the link: the session parses it with PeerControlSchema.
export type LinkMessage =
  | { type: 'update'; update: Uint8Array }
  | { type: 'control'; text: string }
  | { type: 'snapshot'; documentText: string; state: Uint8Array }

export type PeerLink = {
  // err when the link is not open or the message passes LIMITS.maxPeerMessageBytes.
  send(message: LinkMessage): Result<void>
  onMessage(listener: (message: LinkMessage) => void): () => void
  onStatus(listener: (status: LinkStatus) => void): () => void
  getStatus(): LinkStatus
  close(): void
}

export type HostOffer = {
  link: PeerLink
  offerCode: string
  acceptAnswer(answerCode: string): Promise<Result<void>>
}

export type GuestAnswer = { link: PeerLink; answerCode: string }

// The host calls createOffer once per guest; the guest calls acceptOffer with the host's code.
export type PeerConnector = {
  createOffer(): Promise<Result<HostOffer>>
  acceptOffer(offerCode: string): Promise<Result<GuestAnswer>>
}
