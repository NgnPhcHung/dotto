import type { EditorDocument, Layer } from './layer.ts'
import type { Patch } from './patch.ts'
import { tileBytes } from './pixel-tiles.ts'

export type LayersSnapshot = {
  readonly layers: readonly Layer[]
  readonly activeLayerId: string
  readonly activeFrame: number
}

export type DocumentSnapshot = {
  readonly document: EditorDocument
  readonly activeLayerId: string
  readonly activeFrame: number
}

export type HistoryEntry =
  | { kind: 'pixels'; label: string; patches: readonly Patch[] }
  | { kind: 'layers'; label: string; before: LayersSnapshot; after: LayersSnapshot }
  /**
   * `other` is the drawing that is not on screen. Undo and redo swap it with the live one, since
   * fixed before and after copies would lose palette, fps and visibility changes (no undo step).
   */
  | { kind: 'document'; label: string; other: DocumentSnapshot }

export type History = {
  push(entry: HistoryEntry): void
  undo(): HistoryEntry | undefined
  redo(): HistoryEntry | undefined
  canUndo(): boolean
  canRedo(): boolean
  clear(): void
}

type Item = { entry: HistoryEntry; size: number }

const sizeOf = (entry: HistoryEntry): number => {
  if (entry.kind === 'pixels') {
    return entry.patches.reduce((sum, p) => sum + p.indices.byteLength * 3, 0)
  }
  if (entry.kind === 'document') {
    return entry.other.document.layers
      .flatMap((l) => l.cels)
      .reduce((sum, cel) => sum + tileBytes(cel), 0)
  }
  // By identity: a deleted layer or frame is held only by this entry.
  const kept = new Set(entry.after.layers.flatMap((l) => l.cels))
  return entry.before.layers
    .flatMap((l) => l.cels)
    .filter((cel) => !kept.has(cel))
    .reduce((sum, cel) => sum + tileBytes(cel), 0)
}

export const createHistory = (maxBytes = 64 * 1024 * 1024): History => {
  const undos: Item[] = []
  let redos: Item[] = []
  let total = 0
  return {
    push(entry) {
      for (const r of redos) total -= r.size
      redos = []
      const size = sizeOf(entry)
      undos.push({ entry, size })
      total += size
      // The newest entry always stays, even alone over the cap, so every action can be undone.
      while (total > maxBytes && undos.length > 1) total -= undos.shift()?.size ?? 0
    },
    undo() {
      const item = undos.pop()
      if (!item) return undefined
      redos.push(item)
      return item.entry
    },
    redo() {
      const item = redos.pop()
      if (!item) return undefined
      undos.push(item)
      return item.entry
    },
    canUndo: () => undos.length > 0,
    canRedo: () => redos.length > 0,
    clear() {
      undos.length = 0
      redos = []
      total = 0
    },
  }
}
