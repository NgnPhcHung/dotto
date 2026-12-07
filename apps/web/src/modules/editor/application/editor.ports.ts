import type { FrameView } from '../domain/composite.ts'
import type { Rect } from '../domain/geometry.ts'
import type { EditorDocument } from '../domain/layer.ts'

export type StoreLoadResult =
  | { status: 'empty' }
  | { status: 'ok'; document: EditorDocument }
  | { status: 'corrupt'; message: string }

export type DocumentStore = {
  save(doc: EditorDocument): Promise<void>
  load(): Promise<StoreLoadResult>
}

export type RecentColorsStore = {
  load(): readonly string[]
  save(colors: readonly string[]): void
}

export type Renderer = { render(doc: EditorDocument, dirty: Rect | 'all', view: FrameView): void }
