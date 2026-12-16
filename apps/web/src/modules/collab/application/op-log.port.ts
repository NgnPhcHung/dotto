import type { Result } from '../../../shared/result.ts'
import type { LogChange } from '../domain/op-log.ts'

// `from` is the peer slot an update came from; null means it was made in this tab.
export type OpLog = {
  push(change: LogChange): void
  applyUpdate(update: Uint8Array, from: number): Result<void>
  // A loaded state is not reported: the peer that sent it already has it.
  onUpdate(listener: (update: Uint8Array, from: number | null) => void): () => void
  onRemoteChanges(listener: (changes: LogChange[]) => void): () => void
  encodeState(): Uint8Array
  loadState(state: Uint8Array): Result<void>
  compact(now: number): void
  destroy(): void
}
