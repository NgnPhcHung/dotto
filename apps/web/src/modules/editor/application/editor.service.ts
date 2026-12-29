import {
  type DocumentInfo,
  HexSchema,
  LIMITS,
  type Op,
  type OpError,
  type RegionArgs,
} from '@dotto/contract'
import { err, ok, type Result } from '../../../shared/result.ts'
import { parseHex, type Rgba, toHex } from '../domain/color.ts'
import { compositePixels, type FrameView } from '../domain/composite.ts'
import { DEFAULT_PALETTE } from '../domain/default-palette.ts'
import { inBounds, type Point, type Rect, unionRect } from '../domain/geometry.ts'
import { type HandStep, handDelays, handPath } from '../domain/hand.ts'
import { createHistory, type HistoryEntry, type LayersSnapshot } from '../domain/history.ts'
import {
  type Cel,
  celOf,
  createLayer,
  DEFAULT_FPS,
  type EditorDocument,
  frameCount,
  type Layer,
} from '../domain/layer.ts'
import {
  applyPatch,
  createPatchBuilder,
  type Patch,
  type PatchBuilder,
  patchBounds,
} from '../domain/patch.ts'
import {
  clonePixelTiles,
  createPixelTiles,
  type PixelTiles,
  readPixel,
  writePixel,
} from '../domain/pixel-tiles.ts'
import { MAX_RECENT_COLORS, pushRecentColor } from '../domain/recent-colors.ts'
import { fillTool } from '../domain/tools/fill.tool.ts'
import { linePoints, lineTool } from '../domain/tools/line.tool.ts'
import { moveTool } from '../domain/tools/move.tool.ts'
import { pencilTool } from '../domain/tools/pencil.tool.ts'
import { rectTool } from '../domain/tools/rect.tool.ts'
import type { DocumentStore, RecentColorsStore } from './editor.ports.ts'

// -- Types --

export const MAX_BRUSH_SIZE = LIMITS.maxBrushSize

export type Tool = 'pencil' | 'eraser' | 'line' | 'rect' | 'fill' | 'picker' | 'select'

/** What the hand draws to get the canvas from revision `from` to the current one. */
export type Reveal = { readonly from: number; readonly steps: readonly HandStep[] }

export type EditorState = {
  readonly document: EditorDocument
  readonly activeLayerId: string
  readonly activeFrame: number
  readonly onionSkin: boolean
  readonly playing: boolean
  readonly activeColor: string
  readonly activeTool: Tool
  /** Side of the square brush shared by the pencil and the eraser; not saved. */
  readonly brushSize: number
  /** Colors the user painted with, newest first. AI batches, the eraser, the picker and see-through (alpha 0) colors never add. */
  readonly recentColors: readonly string[]
  readonly canUndo: boolean
  readonly canRedo: boolean
  readonly revision: number
  readonly dirty: Rect | 'all'
  /** Frames whose pixels the last commit changed. */
  readonly dirtyFrames: readonly number[]
  readonly saveError: boolean
  /** Set only when the last change was made inside `animate`. */
  readonly reveal: Reveal | undefined
  /** True when the last change is a person's undo or redo: the canvas must not go on drawing. */
  readonly endsPlayback: boolean
  /** True during a shared session: the document structure, fps and palette cannot change. */
  readonly sessionLocked: boolean
}

/** Pixels written on one cel. `colors[n]` is the packed 0xRRGGBBAA value for `indices[n]` (y * width + x). */
export type PixelChange = {
  readonly layerId: string
  /** 0-based frame index. */
  readonly frame: number
  readonly indices: Uint32Array
  readonly colors: Uint32Array
}

export type EditorDeps = {
  now(): Date
  newId(): string
  store?: DocumentStore
  recentColors?: RecentColorsStore
  setTimer(fn: () => void, ms: number): unknown
  clearTimer(handle: unknown): void
}

type OpenStroke = {
  builder: PatchBuilder
  cel: Cel
  color: Rgba
  last: Point
  /** The hex to add to the recent colors when the stroke changed pixels; unset for the eraser. */
  recent: string | undefined
}

export type ApplyOpsResult = { ok: true; applied: number } | { ok: false; errors: OpError[] }

export type EditorService = {
  subscribe(listener: () => void): () => void
  getSnapshot(): EditorState
  applyOps(ops: readonly Op[], source: 'user' | 'ai'): ApplyOpsResult
  /** Runs a synchronous change whose pixels the canvas shows as drawn by hand (`reveal`). */
  animate<TValue>(run: () => TValue): TValue
  /** Shows the finished drawing at once, also while the hand still draws. */
  redraw(): void
  addLayer(name?: string): Result<string>
  deleteLayer(id: string): Result<void>
  renameLayer(id: string, name: string): Result<void>
  moveLayer(id: string, toIndex: number): Result<void>
  setLayerVisible(id: string, visible: boolean): Result<void>
  setActiveLayer(id: string): Result<void>
  setActiveFrame(index: number): void
  addFrame(): Result<void>
  duplicateFrame(): Result<void>
  deleteFrame(): Result<void>
  moveFrame(delta: -1 | 1): Result<void>
  /** Moves frame `from` to index `to` in every layer; the moved frame becomes active. */
  moveFrameTo(from: number, to: number): Result<void>
  setFps(fps: number): Result<void>
  setOnionSkin(on: boolean): void
  setPlaying(on: boolean): Result<void>
  setActiveColor(hex: string): Result<void>
  setActiveTool(tool: Tool): void
  /** Floors and clamps to 1..MAX_BRUSH_SIZE; NaN is ignored. Works during a session lock. */
  setBrushSize(size: number): void
  addPaletteColor(hex: string): Result<void>
  removePaletteColor(hex: string): void
  clearPalette(): void
  /** While set, undo and redo only call it, and a document replace calls it first; each call clears it. */
  setMoveInterrupt(cancel: (() => void) | null): void
  /** The canvas sets how to drop a floating move; export and save call placeMove before they read. */
  setMovePlace(place: (() => void) | null): void
  placeMove(): void
  undo(): boolean
  redo(): boolean
  /** `'ai'` keeps the current drawing as one undo step; the default `'user'` clears the history. */
  newDocument(width: number, height: number, source?: 'user' | 'ai'): Result<void>
  /** `source` works as in `newDocument`. */
  openDocument(doc: EditorDocument, source?: 'user' | 'ai'): void
  getDocumentInfo(): DocumentInfo
  getRegion(args: RegionArgs): Result<string[][]>
  beginStroke(p: Point): void
  strokeTo(p: Point): void
  endStroke(): void
  cancelStroke(): void
  pickColor(p: Point): void
  /** Called after every local pixel write. The arrays are never changed later by the editor; listeners must not change them, because the undo history shares them. */
  subscribePixels(listener: (change: PixelChange) => void): () => void
  /** Writes pixels from a peer: no history, no recent colors, no `subscribePixels` call. */
  applyRemotePixels(changes: readonly PixelChange[]): Result<void>
  setSessionLock(on: boolean): void
  /** Writes a pending autosave now instead of after the debounce; does nothing when none is pending. */
  flushSave(): void
}

// -- Pure helpers --

const AUTOSAVE_MS = 1000
const DEFAULT_SIDE = 32
const STROKE_PAUSE_MS = 220
const STAGE_PAUSE_MS = 2000
// A bigger batch shows at once: its steps would take hundreds of MB.
const MAX_HAND_PIXELS = 1_000_000
const MAX_POINTER_COORD = 65_536
// Palette and fps commits change the saved document but no pixel, so the canvas redraws nothing.
const NO_PIXELS: Rect = Object.freeze({ x: 0, y: 0, w: 0, h: 0 })
export const LOCKED_MESSAGE = 'Locked during a shared session'

const isValidSide = (side: number): boolean =>
  Number.isInteger(side) && side >= 1 && side <= LIMITS.maxSide

const normalizeHex = (hex: string): Result<string> =>
  HexSchema.safeParse(hex).success ? ok(toHex(parseHex(hex))) : err(`invalid color: ${hex}`)

const loadRecentColors = (store: RecentColorsStore | undefined): readonly string[] => {
  const valid = (store?.load() ?? []).flatMap((c) => {
    const color = normalizeHex(c)
    return color.ok ? [color.value] : []
  })
  return [...new Set(valid)].slice(0, MAX_RECENT_COLORS)
}

const checkLayerName = (name: string): Result<string> => {
  const trimmed = name.trim()
  if (trimmed.length < 1 || trimmed.length > LIMITS.maxLayerName) {
    return err(`a layer name has 1 to ${LIMITS.maxLayerName} characters`)
  }
  return ok(trimmed)
}

const createBlankDocument = (args: {
  width: number
  height: number
  layerId: string
  modifiedAt: string
}): EditorDocument => ({
  width: args.width,
  height: args.height,
  layers: [createLayer(args.layerId, 'Layer 1', args.width, args.height)],
  palette: [...DEFAULT_PALETTE],
  fps: DEFAULT_FPS,
  modifiedAt: args.modifiedAt,
})

const findOutsidePoint = (
  doc: EditorDocument,
  op: Op,
  source: 'user' | 'ai',
): readonly [string, Point] | undefined => {
  const isOutside = (p: Point): boolean => !inBounds(doc.width, doc.height, p)
  switch (op.op) {
    case 'pixels': {
      const j = op.points.findIndex(isOutside)
      const p = op.points[j]
      return p ? [`points[${j}]`, p] : undefined
    }
    case 'line':
    case 'rect':
      // The tools clip; only the AI contract needs in-bounds corners.
      if (source === 'user') return undefined
      if (isOutside(op.from)) return ['from', op.from]
      return isOutside(op.to) ? ['to', op.to] : undefined
    case 'fill':
      return isOutside(op.at) ? ['at', op.at] : undefined
    case 'move':
      if (isOutside(op.from)) return ['from', op.from]
      return isOutside(op.to) ? ['to', op.to] : undefined
  }
}

const checkOp = (doc: EditorDocument, op: Op, i: number, source: 'user' | 'ai'): OpError[] => {
  const errors: OpError[] = []
  if (!doc.layers.some((l) => l.id === op.layer)) {
    errors.push({ path: `ops[${i}].layer`, message: `unknown layer: ${op.layer}` })
  }
  if (op.op !== 'move' && !HexSchema.safeParse(op.color).success) {
    errors.push({ path: `ops[${i}].color`, message: `invalid color: ${op.color}` })
  }
  // One error per op is enough to fix the batch; a bad 65k-point list must not flood the reply.
  const outside = findOutsidePoint(doc, op, source)
  if (outside) {
    const [key, p] = outside
    errors.push({
      path: `ops[${i}].${key}`,
      message: `point (${p.x}, ${p.y}) is outside the ${doc.width}x${doc.height} canvas`,
    })
  }
  return errors
}

// Product decision: only explicit point lists count toward the cap, not line/rect/fill.
const countPoints = (ops: readonly Op[]): number =>
  ops.reduce((n, op) => n + (op.op === 'pixels' ? op.points.length : 0), 0)

const checkOps = (doc: EditorDocument, ops: readonly Op[], source: 'user' | 'ai'): OpError[] => {
  if (countPoints(ops) > LIMITS.maxPointsPerBatch) {
    return [{ path: 'ops', message: `at most ${LIMITS.maxPointsPerBatch} points per batch` }]
  }
  return ops.flatMap((op, i) => checkOp(doc, op, i, source))
}

const runOp = (cel: Cel, doc: EditorDocument, op: Op): Patch => {
  const { width, height } = doc
  if (op.op === 'move') return moveTool(cel, width, height, op)
  const color = parseHex(op.color)
  switch (op.op) {
    case 'pixels':
      return pencilTool(cel, width, height, { color, points: op.points })
    case 'line':
      return lineTool(cel, width, height, { color, from: op.from, to: op.to })
    case 'rect':
      return rectTool(cel, width, height, { color, from: op.from, to: op.to, filled: op.filled })
    case 'fill':
      return fillTool(cel, width, height, { color, at: op.at })
  }
}

// Must run before the patch is applied: the builder reads the current pixel as the first `before`.
const recordPatch = (builder: PatchBuilder, patch: Patch, width: number): void => {
  patch.indices.forEach((index, n) => {
    const x = index % width
    builder.set(x, (index - x) / width, patch.after[n] ?? 0)
  })
}

const patchesDirty = (patches: readonly Patch[], width: number): Rect | 'all' => {
  let dirty: Rect | undefined
  for (const patch of patches) {
    const bounds = patchBounds(patch, width)
    if (bounds) dirty = dirty ? unionRect(dirty, bounds) : bounds
  }
  return dirty ?? 'all'
}

const isRegionInside = (doc: EditorDocument, args: RegionArgs): boolean =>
  args.w >= 1 &&
  args.h >= 1 &&
  args.w <= LIMITS.maxRegionSide &&
  args.h <= LIMITS.maxRegionSide &&
  inBounds(doc.width, doc.height, args) &&
  inBounds(doc.width, doc.height, { x: args.x + args.w - 1, y: args.y + args.h - 1 })

// The first pixel of a brush square: odd sizes centre on the point, even ones grow right and down.
export const brushStart = (point: number, size: number): number =>
  point - Math.floor((size - 1) / 2)

// -- Service --

export const createEditorService = (
  deps: EditorDeps,
  init: { width: number; height: number } = { width: DEFAULT_SIDE, height: DEFAULT_SIDE },
): EditorService => {
  if (!isValidSide(init.width) || !isValidSide(init.height)) {
    throw new Error(`document side must be 1 to ${LIMITS.maxSide}`)
  }
  const history = createHistory()
  const listeners = new Set<() => void>()
  const pixelListeners = new Set<(change: PixelChange) => void>()
  let doc = createBlankDocument({
    ...init,
    layerId: deps.newId(),
    modifiedAt: deps.now().toISOString(),
  })
  let activeLayerId = doc.layers[0]?.id ?? ''
  let activeFrame = 0
  let onionSkin = false
  let playing = false
  let activeColor = '#000000ff'
  let activeTool: Tool = 'pencil'
  let brushSize = 1
  let recentColors = loadRecentColors(deps.recentColors)
  let revision = 0
  let dirty: Rect | 'all' = 'all'
  let dirtyFrames: readonly number[] = [0]
  let saveError = false
  let reveal: Reveal | undefined
  let recording: { readonly from: number; readonly steps: HandStep[] } | undefined
  let saveTimer: unknown
  let saveSeq = 0
  let stroke: OpenStroke | undefined
  let sessionLocked = false
  /** The revision made by the last undo or redo outside `animate`. */
  let personReplay: number | undefined
  let moveInterrupt: (() => void) | null = null
  let movePlace: (() => void) | null = null

  const buildSnapshot = (): EditorState => ({
    document: doc,
    activeLayerId,
    activeFrame,
    onionSkin,
    playing,
    activeColor,
    activeTool,
    brushSize,
    recentColors,
    canUndo: history.canUndo(),
    canRedo: history.canRedo(),
    revision,
    dirty,
    dirtyFrames,
    saveError,
    reveal,
    endsPlayback: revision === personReplay,
    sessionLocked,
  })
  let snapshot = buildSnapshot()

  const publish = (): void => {
    snapshot = buildSnapshot()
    for (const listener of listeners) listener()
  }

  const emitPixels = (change: PixelChange): void => {
    if (change.indices.length === 0) return
    for (const listener of pixelListeners) listener(change)
  }

  // History never mutates patch arrays, so they can be handed out as they are.
  const emitPatch = (patch: Patch, colors: Uint32Array): void =>
    emitPixels({ layerId: patch.layerId, frame: patch.frame, indices: patch.indices, colors })

  const writeSave = (store: DocumentStore): void => {
    saveTimer = undefined
    // Saves can settle out of order; only the newest one may set or clear the error.
    const seq = ++saveSeq
    store.save(doc).then(
      () => {
        if (seq === saveSeq) setSaveError(false)
      },
      () => {
        if (seq === saveSeq) setSaveError(true)
      },
    )
  }

  const scheduleSave = (): void => {
    const { store } = deps
    if (!store) return
    if (saveTimer !== undefined) deps.clearTimer(saveTimer)
    saveTimer = deps.setTimer(() => writeSave(store), AUTOSAVE_MS)
  }

  const flushSave = (): void => {
    const { store } = deps
    if (!store || saveTimer === undefined) return
    deps.clearTimer(saveTimer)
    writeSave(store)
  }

  const setSaveError = (value: boolean): void => {
    if (saveError === value) return
    saveError = value
    publish()
  }

  // -- Drawn by hand --

  const frameView = (): FrameView => ({ frame: activeFrame, onion: onionSkin && !playing })

  const instantStep = (indices: Uint32Array): HandStep => {
    const delays = new Float32Array(indices.length)
    delays[0] = STROKE_PAUSE_MS
    return {
      indices,
      colors: compositePixels(doc, frameView(), indices),
      delays,
    }
  }

  const redrawSteps = (area: Rect | 'all'): HandStep[] => {
    const { x, y, w, h } = area === 'all' ? { x: 0, y: 0, w: doc.width, h: doc.height } : area
    if (w === 0 || h === 0) return []
    const indices = new Uint32Array(w * h)
    for (let i = 0; i < indices.length; i++) {
      indices[i] = (y + Math.floor(i / w)) * doc.width + x + (i % w)
    }
    return [instantStep(indices)]
  }

  const strokeStep = (op: Op, changed: Uint32Array): HandStep => {
    if (op.op === 'move') return instantStep(changed)
    const { indices, brush } = handPath(op, changed, doc)
    const delays = handDelays(indices, brush, doc)
    delays[0] = STROKE_PAUSE_MS
    return {
      indices,
      colors: compositePixels(doc, frameView(), indices),
      delays,
    }
  }

  /** Must run right after the op: later ops change the colors it reads. */
  const handStep = (op: Op, changed: Uint32Array, startsStage: boolean): HandStep => {
    const step = strokeStep(op, changed)
    if (!startsStage) return step
    step.delays[0] = 0
    return { ...step, pauseMs: STAGE_PAUSE_MS }
  }

  const record = (area: Rect | 'all', steps?: readonly HandStep[]): Reveal | undefined => {
    if (!recording) return undefined
    recording.steps.push(...(steps ?? redrawSteps(area)))
    return { from: recording.from, steps: [...recording.steps] }
  }

  const animate = <TValue>(run: () => TValue): TValue => {
    recording = { from: revision, steps: [] }
    try {
      return run()
    } finally {
      recording = undefined
    }
  }

  const redraw = (): void => changeView(() => {})

  const replaceDocument = (
    next: EditorDocument,
    nextDirty: Rect | 'all',
    steps?: readonly HandStep[],
    nextDirtyFrames: readonly number[] = [activeFrame],
  ): void => {
    doc = next
    if (frameCount(doc) <= 1) playing = false
    reveal = record(nextDirty, steps)
    revision += 1
    dirty = nextDirty
    dirtyFrames = nextDirtyFrames
    scheduleSave()
    publish()
  }

  const commitDocument = (
    next: EditorDocument,
    nextDirty: Rect | 'all',
    steps?: readonly HandStep[],
    nextDirtyFrames?: readonly number[],
  ): void => {
    replaceDocument(
      { ...next, modifiedAt: deps.now().toISOString() },
      nextDirty,
      steps,
      nextDirtyFrames,
    )
  }

  const commitWithoutPixels = (next: EditorDocument): void =>
    commitDocument(next, NO_PIXELS, undefined, [])

  /** Updates and saves the list, but does not publish: the caller does. */
  const rememberColors = (hexes: readonly string[]): void => {
    const next = hexes
      .filter((hex) => (parseHex(hex) & 0xff) !== 0)
      .reduce((list, hex) => pushRecentColor(list, hex), recentColors)
    if (next === recentColors) return
    recentColors = next
    deps.recentColors?.save(next)
  }

  const findLayer = (id: string): Layer | undefined => doc.layers.find((l) => l.id === id)
  const indexOfLayer = (id: string): number => doc.layers.findIndex((l) => l.id === id)
  const unknownLayer = <TValue>(id: string): Result<TValue> => err(`unknown layer: ${id}`)

  // -- Layers --

  // Visibility has no undo entry of its own, so a restored layer keeps its current `visible`.
  const restoreLayers = (state: LayersSnapshot): void => {
    const visibleById = new Map(doc.layers.map((l) => [l.id, l.visible]))
    const layers = state.layers.map((l) => {
      const visible = visibleById.get(l.id) ?? l.visible
      return visible === l.visible ? l : { ...l, visible }
    })
    activeLayerId = state.activeLayerId
    activeFrame = state.activeFrame
    commitDocument({ ...doc, layers }, 'all')
  }

  // `before` holds the live cels, so history counts the bytes of a deleted layer or frame once.
  const commitLayers = (label: string, after: LayersSnapshot): void => {
    endStroke()
    const before = { layers: doc.layers, activeLayerId, activeFrame }
    history.push({ kind: 'layers', label, before, after })
    restoreLayers(after)
  }

  // How many layers (or frames) of this size fit in maxDocPixels when `n` is the other count.
  const docPixelCap = (n: number, d: EditorDocument): number =>
    Math.floor(LIMITS.maxDocPixels / (n * d.width * d.height))

  // The frame cap from the sheet limits alone, before the layers count against maxDocPixels.
  const sheetCap = (d: EditorDocument): number =>
    Math.min(LIMITS.maxFrames, Math.floor(LIMITS.maxFramePixels / (d.width * d.height)))

  const addLayer = (name?: string): Result<string> => {
    const frames = frameCount(doc)
    const pixelCap = docPixelCap(frames, doc)
    if (doc.layers.length >= Math.min(LIMITS.maxLayers, pixelCap)) {
      return err(
        pixelCap < LIMITS.maxLayers
          ? `a ${doc.width}x${doc.height} document with ${frames} frames has at most ${pixelCap} ${pixelCap === 1 ? 'layer' : 'layers'}`
          : `a document has at most ${LIMITS.maxLayers} layers`,
      )
    }
    const checked = checkLayerName(name ?? `Layer ${doc.layers.length + 1}`)
    if (!checked.ok) return checked
    const layer = createLayer(deps.newId(), checked.value, doc.width, doc.height, frames)
    const layers = doc.layers.toSpliced(indexOfLayer(activeLayerId) + 1, 0, layer)
    commitLayers('Add layer', { layers, activeLayerId: layer.id, activeFrame })
    return ok(layer.id)
  }

  const deleteLayer = (id: string): Result<void> => {
    const index = indexOfLayer(id)
    if (index < 0) return unknownLayer(id)
    if (doc.layers.length <= 1) return err('cannot delete the only layer')
    const layers = doc.layers.toSpliced(index, 1)
    const below = layers[Math.max(index - 1, 0)]?.id ?? activeLayerId
    commitLayers('Delete layer', {
      layers,
      activeLayerId: id === activeLayerId ? below : activeLayerId,
      activeFrame,
    })
    return ok(undefined)
  }

  const renameLayer = (id: string, name: string): Result<void> => {
    const index = indexOfLayer(id)
    const layer = doc.layers[index]
    if (!layer) return unknownLayer(id)
    const checked = checkLayerName(name)
    if (!checked.ok) return checked
    if (checked.value === layer.name) return ok(undefined)
    const layers = doc.layers.with(index, { ...layer, name: checked.value })
    commitLayers('Rename layer', { layers, activeLayerId, activeFrame })
    return ok(undefined)
  }

  const moveLayer = (id: string, toIndex: number): Result<void> => {
    const index = indexOfLayer(id)
    const layer = doc.layers[index]
    if (!layer) return unknownLayer(id)
    const isValidIndex = Number.isInteger(toIndex) && toIndex >= 0 && toIndex < doc.layers.length
    if (!isValidIndex) return err(`layer index must be 0 to ${doc.layers.length - 1}`)
    if (toIndex === index) return ok(undefined)
    const layers = doc.layers.toSpliced(index, 1).toSpliced(toIndex, 0, layer)
    commitLayers('Move layer', { layers, activeLayerId, activeFrame })
    return ok(undefined)
  }

  const setLayerVisible = (id: string, visible: boolean): Result<void> => {
    const index = indexOfLayer(id)
    const layer = doc.layers[index]
    if (!layer) return unknownLayer(id)
    if (layer.visible === visible) return ok(undefined)
    commitDocument({ ...doc, layers: doc.layers.with(index, { ...layer, visible }) }, 'all')
    return ok(undefined)
  }

  const setActiveLayer = (id: string): Result<void> => {
    if (!findLayer(id)) return unknownLayer(id)
    if (id === activeLayerId) return ok(undefined)
    activeLayerId = id
    publish()
    return ok(undefined)
  }

  // -- Frames --

  // View-only change: redraws everything, but never saves and never touches modifiedAt.
  const changeView = (apply: () => void): void => {
    endStroke()
    apply()
    reveal = record('all')
    revision += 1
    dirty = 'all'
    publish()
  }

  const setActiveFrame = (index: number): void => {
    const isValid = Number.isInteger(index) && index >= 0 && index < frameCount(doc)
    if (!isValid || index === activeFrame) return
    changeView(() => {
      activeFrame = index
    })
  }

  const setOnionSkin = (on: boolean): void => {
    if (on === onionSkin) return
    changeView(() => {
      onionSkin = on
    })
  }

  const setPlaying = (on: boolean): Result<void> => {
    if (on && frameCount(doc) <= 1) return err('playback needs at least 2 frames')
    if (on === playing) return ok(undefined)
    playing = on
    publish()
    return ok(undefined)
  }

  // All caps in one number: maxFrames, maxFramePixels for the sheet, maxDocPixels with the layers.
  const maxFramesOf = (d: EditorDocument): number =>
    Math.min(sheetCap(d), docPixelCap(d.layers.length, d))

  const insertFrame = (label: string, celFor: (layer: Layer) => PixelTiles): Result<void> => {
    const max = maxFramesOf(doc)
    if (frameCount(doc) >= max) {
      const n = doc.layers.length
      const withLayers = docPixelCap(n, doc) < sheetCap(doc)
      return err(
        `a ${doc.width}x${doc.height} document${withLayers ? ` with ${n} layers` : ''} has at most ${max} ${max === 1 ? 'frame' : 'frames'}`,
      )
    }
    const at = activeFrame + 1
    const layers = doc.layers.map((l) => ({ ...l, cels: l.cels.toSpliced(at, 0, celFor(l)) }))
    commitLayers(label, { layers, activeLayerId, activeFrame: at })
    return ok(undefined)
  }

  const addFrame = (): Result<void> =>
    insertFrame('Add frame', () => createPixelTiles(doc.width, doc.height))

  const duplicateFrame = (): Result<void> =>
    insertFrame('Duplicate frame', (l) => clonePixelTiles(celOf(l, activeFrame).pixels))

  const deleteFrame = (): Result<void> => {
    const frames = frameCount(doc)
    if (frames <= 1) return err('cannot delete the only frame')
    const layers = doc.layers.map((l) => ({ ...l, cels: l.cels.toSpliced(activeFrame, 1) }))
    commitLayers('Delete frame', {
      layers,
      activeLayerId,
      activeFrame: Math.min(activeFrame, frames - 2),
    })
    return ok(undefined)
  }

  const moveFrameTo = (from: number, to: number): Result<void> => {
    const count = frameCount(doc)
    const isInRange = (i: number): boolean => Number.isInteger(i) && i >= 0 && i < count
    if (!isInRange(from) || !isInRange(to)) return err(`frame index must be 0 to ${count - 1}`)
    if (from === to) return ok(undefined)
    const layers = doc.layers.map((l) => ({
      ...l,
      cels: l.cels.toSpliced(from, 1).toSpliced(to, 0, celOf(l, from).pixels),
    }))
    commitLayers('Move frame', { layers, activeLayerId, activeFrame: to })
    return ok(undefined)
  }

  const moveFrame = (delta: -1 | 1): Result<void> => {
    const to = activeFrame + delta
    if (to < 0 || to >= frameCount(doc)) return err('the frame is already at the edge')
    return moveFrameTo(activeFrame, to)
  }

  const setFps = (fps: number): Result<void> => {
    const isValid = Number.isInteger(fps) && fps >= 1 && fps <= LIMITS.maxFps
    if (!isValid) return err(`fps must be an integer from 1 to ${LIMITS.maxFps}`)
    if (fps === doc.fps) return ok(undefined)
    commitWithoutPixels({ ...doc, fps })
    return ok(undefined)
  }

  // -- Pixels --

  // An op batch (AI or user) first closes the open stroke. The stroke entry is pushed before the
  // batch entry, so each patch's `before` is the state right before it ran and undo is exact.
  // The drag then goes on as a new stroke, so the rest of it is its own undo entry.
  const applyOps = (ops: readonly Op[], source: 'user' | 'ai'): ApplyOpsResult => {
    const open = stroke
    endStroke()
    const result = runBatch(ops, source)
    if (open) resumeStroke(open)
    return result
  }

  const runBatch = (ops: readonly Op[], source: 'user' | 'ai'): ApplyOpsResult => {
    const errors = checkOps(doc, ops, source)
    if (errors.length > 0) return { ok: false, errors }
    // One builder per layer for the whole batch keeps the cost linear in the pixels changed.
    const builders = new Map<string, PatchBuilder>()
    let steps: HandStep[] | undefined = recording ? [] : undefined
    let handPixels = 0
    const painted: string[] = []
    let startsStage = true
    for (const op of ops) {
      // Read before any `continue`: a stage whose first op changes nothing keeps its pause.
      if (op.newStage) startsStage = true
      const layer = findLayer(op.layer)
      if (!layer) continue
      const cel = celOf(layer, activeFrame)
      const patch = runOp(cel, doc, op)
      if (patch.indices.length === 0) continue
      const builder = builders.get(layer.id) ?? createPatchBuilder(cel, doc.width, doc.height)
      builders.set(layer.id, builder)
      recordPatch(builder, patch, doc.width)
      // Applied at once so a later op in the batch (e.g. fill) sees the earlier ones.
      applyPatch(cel, patch, 'forward')
      if (source === 'user' && op.op !== 'move') painted.push(toHex(parseHex(op.color)))
      if (steps) {
        handPixels += patch.indices.length
        if (handPixels > MAX_HAND_PIXELS) steps = undefined
        else {
          steps.push(handStep(op, patch.indices, startsStage))
          startsStage = false
        }
      }
    }
    const patches = [...builders.values()].map((b) => b.build()).filter((p) => p.indices.length > 0)
    if (patches.length > 0) {
      const label = source === 'ai' ? `AI · ${ops.length} ops` : 'Draw'
      history.push({ kind: 'pixels', label, patches })
      rememberColors(painted)
      commitDocument(doc, patchesDirty(patches, doc.width), steps)
      for (const patch of patches) emitPatch(patch, patch.after)
    }
    return { ok: true, applied: ops.length }
  }

  const resumeStroke = ({ cel, color, last, recent }: OpenStroke): void => {
    const live = findLayer(cel.layerId)
    if (!live) return
    const liveCel = celOf(live, cel.frame)
    stroke = {
      builder: createPatchBuilder(liveCel, doc.width, doc.height),
      cel: liveCel,
      color,
      last,
      recent,
    }
  }

  // Pointer input may be fractional; NaN or Infinity is dropped rather than thrown on.
  // A far point is dropped too: linePoints would build one object per pixel up to it.
  const isNearCanvas = (v: number): boolean =>
    Number.isFinite(v) && Math.abs(v) <= MAX_POINTER_COORD
  const toPixel = (p: Point): Point | undefined =>
    isNearCanvas(p.x) && isNearCanvas(p.y) ? { x: Math.floor(p.x), y: Math.floor(p.y) } : undefined

  const strokeColor = (): Rgba | undefined =>
    activeTool === 'pencil' ? parseHex(activeColor) : activeTool === 'eraser' ? 0 : undefined

  const strokeSegment = (from: Point, to: Point): void => {
    if (!stroke) return
    const { builder, cel, color } = stroke
    let bounds: Rect | undefined
    const written: number[] = []
    const seen = new Set<number>()
    for (const p of linePoints(from, to)) {
      const bx = brushStart(p.x, brushSize)
      const by = brushStart(p.y, brushSize)
      const x0 = Math.max(0, bx)
      const y0 = Math.max(0, by)
      const x1 = Math.min(doc.width, bx + brushSize)
      const y1 = Math.min(doc.height, by + brushSize)
      if (x0 >= x1 || y0 >= y1) continue
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const index = y * doc.width + x
          if (seen.has(index)) continue
          seen.add(index)
          builder.set(x, y, color)
          writePixel(cel.pixels, x, y, color)
          written.push(index)
        }
      }
      const r = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
      bounds = bounds ? unionRect(bounds, r) : r
    }
    stroke.last = to
    if (!bounds) return
    commitDocument(doc, bounds)
    emitPixels({
      layerId: cel.layerId,
      frame: cel.frame,
      indices: Uint32Array.from(written),
      colors: new Uint32Array(written.length).fill(color),
    })
  }

  const beginStroke = (point: Point): void => {
    const p = toPixel(point)
    const color = strokeColor()
    const layer = findLayer(activeLayerId)
    if (!p || color === undefined || !layer) return
    endStroke()
    const cel = celOf(layer, activeFrame)
    stroke = {
      builder: createPatchBuilder(cel, doc.width, doc.height),
      cel,
      color,
      last: p,
      recent: activeTool === 'pencil' ? activeColor : undefined,
    }
    strokeSegment(p, p)
  }

  const strokeTo = (point: Point): void => {
    const p = toPixel(point)
    if (stroke && p) strokeSegment(stroke.last, p)
  }

  function endStroke(): void {
    if (!stroke) return
    const { builder, recent } = stroke
    const patch = builder.build()
    stroke = undefined
    if (patch.indices.length > 0) {
      history.push({ kind: 'pixels', label: 'Draw', patches: [patch] })
      if (recent) rememberColors([recent])
    }
    publish()
  }

  const cancelStroke = (): void => {
    if (!stroke) return
    const { builder, cel } = stroke
    const patch = builder.build()
    stroke = undefined
    applyPatch(cel, patch, 'backward')
    const dirty = patchBounds(patch, doc.width)
    if (dirty) commitDocument(doc, dirty)
    emitPatch(patch, patch.before)
  }

  const pickColor = (p: Point): void => {
    const layer = findLayer(activeLayerId)
    if (!layer || !inBounds(doc.width, doc.height, p)) return
    setActiveColor(toHex(readPixel(celOf(layer, activeFrame).pixels, p.x, p.y)))
  }

  const replay = (entry: HistoryEntry, direction: 'forward' | 'backward'): void => {
    // Every branch below makes exactly one revision.
    if (!recording) personReplay = revision + 1
    if (entry.kind === 'document') {
      const taken = entry.other
      entry.other = { document: doc, activeLayerId, activeFrame }
      activeLayerId = taken.activeLayerId
      activeFrame = taken.activeFrame
      playing = false
      commitDocument(taken.document, 'all')
      return
    }
    if (entry.kind === 'layers') {
      restoreLayers(direction === 'backward' ? entry.before : entry.after)
      return
    }
    const applied: Patch[] = []
    for (const patch of entry.patches) {
      const layer = findLayer(patch.layerId)
      if (!layer) continue
      applyPatch(celOf(layer, patch.frame), patch, direction)
      applied.push(patch)
    }
    // Undo and redo show the frame the step drew on; a new frame needs a full redraw.
    const frame = entry.patches[0]?.frame ?? activeFrame
    const isSameFrame = frame === activeFrame
    activeFrame = frame
    commitDocument(doc, isSameFrame ? patchesDirty(entry.patches, doc.width) : 'all')
    for (const patch of applied) {
      emitPatch(patch, direction === 'forward' ? patch.after : patch.before)
    }
  }

  /** Returns true when a floating move was cancelled. */
  const interruptMove = (): boolean => {
    const cancel = moveInterrupt
    if (!cancel) return false
    // Cleared before the call, so a cancel that undoes or replaces the document does not loop.
    moveInterrupt = null
    cancel()
    return true
  }

  const undo = (): boolean => {
    if (interruptMove()) return false
    endStroke()
    const entry = history.undo()
    if (!entry) return false
    replay(entry, 'backward')
    return true
  }

  const redo = (): boolean => {
    if (interruptMove()) return false
    endStroke()
    const entry = history.redo()
    if (!entry) return false
    replay(entry, 'forward')
    return true
  }

  // -- Color, tool, palette --

  const setActiveColor = (hex: string): Result<void> => {
    const color = normalizeHex(hex)
    if (!color.ok) return color
    if (color.value === activeColor) return ok(undefined)
    activeColor = color.value
    publish()
    return ok(undefined)
  }

  const setActiveTool = (tool: Tool): void => {
    if (tool === activeTool) return
    activeTool = tool
    publish()
  }

  const setBrushSize = (size: number): void => {
    if (Number.isNaN(size)) return
    const next = Math.min(MAX_BRUSH_SIZE, Math.max(1, Math.floor(size)))
    if (next === brushSize) return
    brushSize = next
    publish()
  }

  const addPaletteColor = (hex: string): Result<void> => {
    const color = normalizeHex(hex)
    if (!color.ok) return color
    if (doc.palette.includes(color.value)) return err(`${color.value} is already in the palette`)
    if (doc.palette.length >= LIMITS.maxPalette) {
      return err(`a palette has at most ${LIMITS.maxPalette} colors`)
    }
    commitWithoutPixels({ ...doc, palette: [...doc.palette, color.value] })
    return ok(undefined)
  }

  const removePaletteColor = (hex: string): void => {
    const color = normalizeHex(hex)
    if (!color.ok || !doc.palette.includes(color.value)) return
    commitWithoutPixels({ ...doc, palette: doc.palette.filter((c) => c !== color.value) })
  }

  const clearPalette = (): void => {
    if (doc.palette.length === 0) return
    commitWithoutPixels({ ...doc, palette: [] })
  }

  // -- Documents --

  const resetDocument = (next: EditorDocument, source: 'user' | 'ai' = 'user'): void => {
    const top = next.layers.at(-1)
    if (!top) throw new Error('a document needs at least one layer')
    const frames = frameCount(next)
    if (frames < 1 || next.layers.some((l) => l.cels.length !== frames)) {
      throw new Error('every layer needs one cel per frame, and at least one frame')
    }
    if (!Number.isInteger(next.fps) || next.fps < 1 || next.fps > LIMITS.maxFps) {
      throw new Error(`fps must be an integer from 1 to ${LIMITS.maxFps}`)
    }
    if (frames > maxFramesOf(next) || next.layers.length > LIMITS.maxLayers) {
      throw new Error('the document is over the size budget')
    }
    interruptMove()
    endStroke()
    if (source === 'ai') {
      const other = { document: doc, activeLayerId, activeFrame }
      history.push({ kind: 'document', label: 'AI · Replace drawing', other })
    } else history.clear()
    activeLayerId = top.id
    activeFrame = 0
    playing = false
    replaceDocument(next, 'all')
  }

  const newDocument = (width: number, height: number, source?: 'user' | 'ai'): Result<void> => {
    if (!isValidSide(width) || !isValidSide(height)) {
      return err(`document side must be 1 to ${LIMITS.maxSide}`)
    }
    resetDocument(
      createBlankDocument({
        width,
        height,
        layerId: deps.newId(),
        modifiedAt: deps.now().toISOString(),
      }),
      source,
    )
    return ok(undefined)
  }

  // -- Shared session --

  const checkRemotePixels = (change: PixelChange): Result<Cel> => {
    const layer = findLayer(change.layerId)
    if (!layer) return unknownLayer(change.layerId)
    const { frame, indices, colors } = change
    const isFrame = Number.isInteger(frame) && frame >= 0 && frame < frameCount(doc)
    if (!isFrame) return err(`unknown frame: ${frame}`)
    if (indices.length !== colors.length) return err('indices and colors differ in length')
    const maxPixels = LIMITS.maxSide ** 2
    if (indices.length > maxPixels) return err(`at most ${maxPixels} pixels per change`)
    const size = doc.width * doc.height
    if (indices.some((index) => index >= size)) return err('a pixel index is outside the canvas')
    return ok(celOf(layer, frame))
  }

  const applyRemotePixels = (changes: readonly PixelChange[]): Result<void> => {
    let skipped = 0
    let firstError = ''
    let bounds: Rect | undefined
    const frames = new Set<number>()
    for (const change of changes) {
      const checked = checkRemotePixels(change)
      if (!checked.ok) {
        if (skipped === 0) firstError = checked.error
        skipped += 1
        continue
      }
      const { layerId, frame, indices, colors } = change
      // Never pushed to history, so `before` is never read.
      const patch: Patch = { layerId, frame, indices, before: colors, after: colors }
      applyPatch(checked.value, patch, 'forward')
      const patchDirty = patchBounds(patch, doc.width)
      if (!patchDirty) continue
      bounds = bounds ? unionRect(bounds, patchDirty) : patchDirty
      frames.add(frame)
    }
    // One commit for the whole batch, so the canvas redraws once.
    if (bounds) commitDocument(doc, bounds, undefined, [...frames])
    return skipped === 0
      ? ok(undefined)
      : err(`${skipped} of ${changes.length} changes skipped: ${firstError}`)
  }

  const setSessionLock = (on: boolean): void => {
    if (on === sessionLocked) return
    sessionLocked = on
    if (on) {
      endStroke()
      history.clear()
    }
    publish()
  }

  const unlessLocked =
    <TArgs extends unknown[], TValue>(fn: (...args: TArgs) => Result<TValue>) =>
    (...args: TArgs): Result<TValue> =>
      sessionLocked ? err(LOCKED_MESSAGE) : fn(...args)

  const skipWhenLocked =
    <TArgs extends unknown[]>(fn: (...args: TArgs) => void) =>
    (...args: TArgs): void => {
      if (!sessionLocked) fn(...args)
    }

  // -- Queries --

  const getDocumentInfo = (): DocumentInfo => ({
    width: doc.width,
    height: doc.height,
    modifiedAt: doc.modifiedAt,
    palette: doc.palette,
    layers: doc.layers.map(({ id, name, visible }) => ({ id, name, visible })),
    frames: frameCount(doc),
    activeFrame: activeFrame + 1,
    fps: doc.fps,
    onionSkin,
    playing,
    activeLayerId,
    activeColor,
    activeTool,
    brushSize,
    canUndo: history.canUndo(),
    canRedo: history.canRedo(),
    recentColors,
    sessionLocked,
  })

  const getRegion = (args: RegionArgs): Result<string[][]> => {
    const layer = findLayer(args.layer)
    if (!layer) return unknownLayer(args.layer)
    if (!isRegionInside(doc, args)) return err('region is outside the canvas')
    const { pixels } = celOf(layer, activeFrame)
    const rows = Array.from({ length: args.h }, (_, r) =>
      Array.from({ length: args.w }, (_, c) => toHex(readPixel(pixels, args.x + c, args.y + r))),
    )
    return ok(rows)
  }

  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getSnapshot: () => snapshot,
    applyOps,
    animate,
    redraw,
    addLayer: unlessLocked(addLayer),
    deleteLayer: unlessLocked(deleteLayer),
    renameLayer: unlessLocked(renameLayer),
    moveLayer: unlessLocked(moveLayer),
    setLayerVisible: unlessLocked(setLayerVisible),
    setActiveLayer,
    setActiveFrame,
    addFrame: unlessLocked(addFrame),
    duplicateFrame: unlessLocked(duplicateFrame),
    deleteFrame: unlessLocked(deleteFrame),
    moveFrame: unlessLocked(moveFrame),
    moveFrameTo: unlessLocked(moveFrameTo),
    setFps: unlessLocked(setFps),
    setOnionSkin,
    setPlaying,
    setActiveColor,
    setActiveTool,
    setBrushSize,
    addPaletteColor: unlessLocked(addPaletteColor),
    removePaletteColor: skipWhenLocked(removePaletteColor),
    clearPalette: skipWhenLocked(clearPalette),
    setMoveInterrupt(cancel) {
      moveInterrupt = cancel
    },
    setMovePlace(place) {
      movePlace = place
    },
    placeMove() {
      movePlace?.()
    },
    undo,
    redo,
    newDocument: unlessLocked(newDocument),
    openDocument: skipWhenLocked(resetDocument),
    getDocumentInfo,
    getRegion,
    beginStroke,
    strokeTo,
    endStroke,
    cancelStroke,
    pickColor,
    subscribePixels(listener) {
      pixelListeners.add(listener)
      return () => {
        pixelListeners.delete(listener)
      }
    },
    applyRemotePixels,
    setSessionLock,
    flushSave,
  }
}
