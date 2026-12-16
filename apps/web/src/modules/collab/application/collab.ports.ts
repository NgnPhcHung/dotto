import type { EditorService } from '../../editor/editor.public.ts'
import type { OpLog } from './op-log.port.ts'
import type { PeerConnector } from './peer-link.port.ts'

/** The editor calls a session makes. */
export type CollabEditor = Pick<
  EditorService,
  'subscribePixels' | 'applyRemotePixels' | 'setSessionLock' | 'openDocument' | 'getSnapshot'
>

export type OpLogDeps = {
  /** Cel key -> local pixel indices not flushed yet; the log skips them in remote changes. */
  pending: () => ReadonlyMap<string, ReadonlySet<number>>
  now: () => number
}

export type CollabDeps = {
  editor: CollabEditor
  connector: PeerConnector
  createOpLog(deps: OpLogDeps): OpLog
  /** One clock for the op log and for compact(now): compaction ages entries by their arrival time. */
  now(): number
  setInterval(fn: () => void, ms: number): unknown
  clearInterval(handle: unknown): void
  /** Errors the user cannot act on, for example a remote batch the editor refused. */
  logError(message: string): void
}
