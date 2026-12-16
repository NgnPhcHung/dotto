import type { Rect } from '../domain/geometry.ts'
import { celOf, type EditorDocument, frameCount } from '../domain/layer.ts'
import { type PixelTiles, readPixel } from '../domain/pixel-tiles.ts'

export const PREVIEW_HEIGHT = 40
export const PREVIEW_MIN_WIDTH = 24
export const PREVIEW_MAX_WIDTH = 72

/** Time one animation frame may spend on previews; the rest waits for the next one. */
const FRAME_BUDGET_MS = 8

export type PreviewBox = { readonly width: number; readonly height: number }

/** Preview canvas size: fixed height, width from the document aspect ratio, clamped. */
export const previewBox = (docWidth: number, docHeight: number): PreviewBox => ({
  width: Math.min(
    PREVIEW_MAX_WIDTH,
    Math.max(PREVIEW_MIN_WIDTH, Math.round((PREVIEW_HEIGHT * docWidth) / docHeight)),
  ),
  height: PREVIEW_HEIGHT,
})

/** Where the document lands in the box: scaled to fit and centred; the letterbox stays clear. */
export const previewContent = (docWidth: number, docHeight: number, box: PreviewBox): Rect => {
  const scale = Math.min(box.width / docWidth, box.height / docHeight)
  const w = Math.max(1, Math.min(box.width, Math.round(docWidth * scale)))
  const h = Math.max(1, Math.min(box.height, Math.round(docHeight * scale)))
  return { x: Math.floor((box.width - w) / 2), y: Math.floor((box.height - h) / 2), w, h }
}

const visibleCels = (doc: EditorDocument, frame: number): PixelTiles[] =>
  doc.layers.filter((layer) => layer.visible).map((layer) => celOf(layer, frame).pixels)

/**
 * Fills `out` (box.width x box.height RGBA) with one frame of the visible layers. Each preview
 * pixel reads the one source pixel under its centre, so the cost depends on the box, never on
 * the document size. Layers are read top down and stop at the first opaque pixel.
 */
export const samplePreview = (
  doc: EditorDocument,
  frame: number,
  box: PreviewBox,
  out: Uint8ClampedArray,
): void => {
  out.fill(0)
  const cels = visibleCels(doc, frame)
  if (cels.length === 0) return
  const area = previewContent(doc.width, doc.height, box)
  const stack = new Uint32Array(cels.length)
  for (let py = 0; py < area.h; py++) {
    const sy = Math.min(doc.height - 1, Math.floor(((py + 0.5) * doc.height) / area.h))
    for (let px = 0; px < area.w; px++) {
      const sx = Math.min(doc.width - 1, Math.floor(((px + 0.5) * doc.width) / area.w))
      let n = 0
      for (let l = cels.length - 1; l >= 0; l--) {
        const cel = cels[l]
        const c = cel ? readPixel(cel, sx, sy) : 0
        const a = c & 0xff
        if (a === 0) continue
        stack[n++] = c
        if (a === 0xff) break
      }
      if (n === 0) continue
      let r = 0
      let g = 0
      let b = 0
      let da = 0
      for (let i = n - 1; i >= 0; i--) {
        const c = stack[i] ?? 0
        const sa = (c & 0xff) / 255
        const outA = sa + da * (1 - sa)
        const destWeight = da * (1 - sa)
        r = ((c >>> 24) * sa + r * destWeight) / outA
        g = (((c >>> 16) & 0xff) * sa + g * destWeight) / outA
        b = (((c >>> 8) & 0xff) * sa + b * destWeight) / outA
        da = outA
      }
      const o = ((area.y + py) * box.width + area.x + px) * 4
      out[o] = Math.round(r)
      out[o + 1] = Math.round(g)
      out[o + 2] = Math.round(b)
      out[o + 3] = Math.round(da * 255)
    }
  }
}

/** Draws one frame into `canvas` at preview size; does nothing without a 2D context. */
export const drawFramePreview = (
  canvas: HTMLCanvasElement,
  doc: EditorDocument,
  frame: number,
): void => {
  const box = previewBox(doc.width, doc.height)
  if (canvas.width !== box.width) canvas.width = box.width
  if (canvas.height !== box.height) canvas.height = box.height
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const image = ctx.createImageData(box.width, box.height)
  samplePreview(doc, frame, box, image.data)
  ctx.putImageData(image, 0, 0)
}

export type PreviewState = {
  readonly document: EditorDocument
  readonly activeFrame: number
  readonly dirty: Rect | 'all'
  readonly dirtyFrames: readonly number[]
}

const sameCels = (a: readonly PixelTiles[], b: readonly PixelTiles[]): boolean =>
  a.length === b.length && a.every((cel, i) => cel === b[i])

/**
 * Which previews an editor update makes stale. Pixels change in place, on the frames the
 * commit reports in `dirtyFrames` (the active frame for local edits, undo and redo; any frame for
 * remote batches), so a new `document` with the same `layers` stales those frames alone, whatever
 * `dirty` says (palette or fps changes touch no pixels). New `layers` (frame or layer
 * ops, visibility) only stale the frames whose visible cels differ. The same `document` is a view
 * change (frame switch, onion skin), so playback redraws nothing.
 */
export const staleFrames = (
  prev: PreviewState | undefined,
  next: PreviewState,
): 'all' | readonly number[] => {
  const before = prev?.document
  const after = next.document
  if (!before || before.width !== after.width || before.height !== after.height) return 'all'
  if (before === after) return []
  if (before.layers === after.layers) return next.dirtyFrames
  const beforeFrames = frameCount(before)
  const stale = new Set<number>()
  for (let frame = 0; frame < frameCount(after); frame++) {
    const changed =
      frame >= beforeFrames || !sameCels(visibleCels(before, frame), visibleCels(after, frame))
    if (changed) stale.add(frame)
  }
  if (next.dirty !== 'all') stale.add(next.activeFrame)
  return [...stale]
}

export type FramePreviews = {
  /** A stable ref callback per frame index for that frame's preview canvas. */
  ref(index: number): (canvas: HTMLCanvasElement | null) => void
  /** Call with every editor snapshot; schedules redraws of the stale frames only. */
  update(state: PreviewState): void
  /** Drops pending work and forgets the last state, so the next update redraws everything. */
  reset(): void
}

/**
 * Keeps frame preview canvases up to date. Work is coalesced into one animation frame and
 * capped by a time budget per frame, so a document with many big frames never blocks the page.
 */
export const createFramePreviews = (): FramePreviews => {
  const canvases = new Map<number, HTMLCanvasElement>()
  const refs = new Map<number, (canvas: HTMLCanvasElement | null) => void>()
  const stale = new Set<number>()
  let state: PreviewState | undefined
  let pending: number | undefined

  const flush = (): void => {
    pending = undefined
    if (!state) return
    const { document: doc, activeFrame } = state
    const frames = frameCount(doc)
    const start = performance.now()
    const order = stale.has(activeFrame) ? [activeFrame, ...stale] : [...stale]
    for (const frame of order) {
      if (!stale.delete(frame)) continue
      const canvas = canvases.get(frame)
      if (canvas && frame < frames) drawFramePreview(canvas, doc, frame)
      if (performance.now() - start >= FRAME_BUDGET_MS) break
    }
    schedule()
  }

  const schedule = (): void => {
    if (pending === undefined && state && stale.size > 0) pending = requestAnimationFrame(flush)
  }

  const markAll = (): void => {
    if (!state) return
    for (let frame = 0; frame < frameCount(state.document); frame++) stale.add(frame)
  }

  return {
    ref(index) {
      let callback = refs.get(index)
      if (!callback) {
        callback = (canvas) => {
          if (!canvas) {
            canvases.delete(index)
            return
          }
          canvases.set(index, canvas)
          stale.add(index)
          schedule()
        }
        refs.set(index, callback)
      }
      return callback
    },
    update(next) {
      const frames = staleFrames(state, next)
      state = next
      if (frames === 'all') markAll()
      else for (const frame of frames) stale.add(frame)
      schedule()
    },
    reset() {
      if (pending !== undefined) cancelAnimationFrame(pending)
      pending = undefined
      state = undefined
      stale.clear()
    },
  }
}
