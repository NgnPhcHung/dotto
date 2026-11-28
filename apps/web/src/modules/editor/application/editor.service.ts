import {
  type DocumentInfo,
  HexSchema,
  LIMITS,
  type Op,
  type OpError,
  type RegionArgs,
} from '@pixel-drawer/contract'
import { err, ok, type Result } from '../../../shared/result.ts'
import { parseHex, toHex } from '../domain/color.ts'
import { inBounds, type Point, type Rect, unionRect } from '../domain/geometry.ts'
import { createHistory, type HistoryEntry, type LayersSnapshot } from '../domain/history.ts'
import { createLayer, type EditorDocument, type Layer, readPixel } from '../domain/layer.ts'
import {
  applyPatch,
  createPatchBuilder,
  type Patch,
  type PatchBuilder,
  patchBounds,
} from '../domain/patch.ts'
import { fillTool } from '../domain/tools/fill.tool.ts'
import { lineTool } from '../domain/tools/line.tool.ts'
import { pencilTool } from '../domain/tools/pencil.tool.ts'
import { rectTool } from '../domain/tools/rect.tool.ts'
import type { DocumentStore } from './editor.ports.ts'

// -- Types --

export type Tool = 'pencil' | 'eraser' | 'line' | 'rect' | 'fill' | 'picker'

export type EditorState = {
  readonly document: EditorDocument
  readonly activeLayerId: string
  readonly activeColor: string
  readonly activeTool: Tool
  readonly canUndo: boolean
  readonly canRedo: boolean
  readonly revision: number
  readonly dirty: Rect | 'all'
  readonly saveError: boolean
}

export type EditorDeps = {
  now(): Date
  newId(): string
  store?: DocumentStore
  setTimer(fn: () => void, ms: number): unknown
  clearTimer(handle: unknown): void
}

export type ApplyOpsResult = { ok: true; applied: number } | { ok: false; errors: OpError[] }

export type EditorService = {
  subscribe(listener: () => void): () => void
  getSnapshot(): EditorState
  applyOps(ops: readonly Op[], source: 'user' | 'ai'): ApplyOpsResult
  addLayer(name?: string): Result<string>
  deleteLayer(id: string): Result<void>
  renameLayer(id: string, name: string): Result<void>
  moveLayer(id: string, toIndex: number): Result<void>
  setLayerVisible(id: string, visible: boolean): Result<void>
  setActiveLayer(id: string): Result<void>
  setActiveColor(hex: string): Result<void>
  setActiveTool(tool: Tool): void
  addPaletteColor(hex: string): Result<void>
  removePaletteColor(hex: string): void
  undo(): boolean
  redo(): boolean
  newDocument(width: number, height: number): Result<void>
  openDocument(doc: EditorDocument): void
  getDocumentInfo(): DocumentInfo
  getRegion(args: RegionArgs): Result<string[][]>
}

// -- Pure helpers --

const DEFAULT_SIDE = 32
const MAX_LAYER_NAME = 32

const isValidSide = (side: number): boolean =>
  Number.isInteger(side) && side >= 1 && side <= LIMITS.maxSide

const normalizeHex = (hex: string): Result<string> =>
  HexSchema.safeParse(hex).success ? ok(toHex(parseHex(hex))) : err(`invalid color: ${hex}`)

const checkLayerName = (name: string): Result<string> => {
  const trimmed = name.trim()
  if (trimmed.length < 1 || trimmed.length > MAX_LAYER_NAME) {
    return err(`a layer name has 1 to ${MAX_LAYER_NAME} characters`)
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
  palette: [],
  modifiedAt: args.modifiedAt,
})

const findOutsidePoint = (doc: EditorDocument, op: Op): readonly [string, Point] | undefined => {
  const isOutside = (p: Point): boolean => !inBounds(doc.width, doc.height, p)
  switch (op.op) {
    case 'pixels': {
      const j = op.points.findIndex(isOutside)
      const p = op.points[j]
      return p ? [`points[${j}]`, p] : undefined
    }
    case 'line':
    case 'rect':
      if (isOutside(op.from)) return ['from', op.from]
      return isOutside(op.to) ? ['to', op.to] : undefined
    case 'fill':
      return isOutside(op.at) ? ['at', op.at] : undefined
  }
}

const checkOp = (doc: EditorDocument, op: Op, i: number): OpError[] => {
  const errors: OpError[] = []
  if (!doc.layers.some((l) => l.id === op.layer)) {
    errors.push({ path: `ops[${i}].layer`, message: `unknown layer: ${op.layer}` })
  }
  if (!HexSchema.safeParse(op.color).success) {
    errors.push({ path: `ops[${i}].color`, message: `invalid color: ${op.color}` })
  }
  // One error per op is enough to fix the batch; a bad 65k-point list must not flood the reply.
  const outside = findOutsidePoint(doc, op)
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

const checkOps = (doc: EditorDocument, ops: readonly Op[]): OpError[] => {
  if (countPoints(ops) > LIMITS.maxPointsPerBatch) {
    return [{ path: 'ops', message: `at most ${LIMITS.maxPointsPerBatch} points per batch` }]
  }
  return ops.flatMap((op, i) => checkOp(doc, op, i))
}

const runOp = (layer: Layer, doc: EditorDocument, op: Op): Patch => {
  const { width, height } = doc
  const color = parseHex(op.color)
  switch (op.op) {
    case 'pixels':
      return pencilTool(layer, width, height, { color, points: op.points })
    case 'line':
      return lineTool(layer, width, height, { color, from: op.from, to: op.to })
    case 'rect':
      return rectTool(layer, width, height, { color, from: op.from, to: op.to, filled: op.filled })
    case 'fill':
      return fillTool(layer, width, height, { color, at: op.at })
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
  let doc = createBlankDocument({
    ...init,
    layerId: deps.newId(),
    modifiedAt: deps.now().toISOString(),
  })
  let activeLayerId = doc.layers[0]?.id ?? ''
  let activeColor = '#000000ff'
  let activeTool: Tool = 'pencil'
  let revision = 0
  let dirty: Rect | 'all' = 'all'

  const buildSnapshot = (): EditorState => ({
    document: doc,
    activeLayerId,
    activeColor,
    activeTool,
    canUndo: history.canUndo(),
    canRedo: history.canRedo(),
    revision,
    dirty,
    saveError: false,
  })
  let snapshot = buildSnapshot()

  const publish = (): void => {
    snapshot = buildSnapshot()
    for (const listener of listeners) listener()
  }

  const replaceDocument = (next: EditorDocument, nextDirty: Rect | 'all'): void => {
    doc = next
    revision += 1
    dirty = nextDirty
    publish()
  }

  const commitDocument = (next: EditorDocument, nextDirty: Rect | 'all'): void => {
    replaceDocument({ ...next, modifiedAt: deps.now().toISOString() }, nextDirty)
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
    commitDocument({ ...doc, layers }, 'all')
  }

  // `before` holds the live Layer objects, so history counts the bytes of a deleted layer once.
  const commitLayers = (label: string, after: LayersSnapshot): void => {
    history.push({ kind: 'layers', label, before: { layers: doc.layers, activeLayerId }, after })
    restoreLayers(after)
  }

  const addLayer = (name?: string): Result<string> => {
    if (doc.layers.length >= LIMITS.maxLayers) {
      return err(`a document has at most ${LIMITS.maxLayers} layers`)
    }
    const checked = checkLayerName(name ?? `Layer ${doc.layers.length + 1}`)
    if (!checked.ok) return checked
    const layer = createLayer(deps.newId(), checked.value, doc.width, doc.height)
    const layers = doc.layers.toSpliced(indexOfLayer(activeLayerId) + 1, 0, layer)
    commitLayers('Add layer', { layers, activeLayerId: layer.id })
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
    commitLayers('Rename layer', { layers, activeLayerId })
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
    commitLayers('Move layer', { layers, activeLayerId })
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

  // -- Pixels --

  const applyOps = (ops: readonly Op[], source: 'user' | 'ai'): ApplyOpsResult => {
    const errors = checkOps(doc, ops)
    if (errors.length > 0) return { ok: false, errors }
    // One builder per layer for the whole batch keeps the cost linear in the pixels changed.
    const builders = new Map<string, PatchBuilder>()
    for (const op of ops) {
      const layer = findLayer(op.layer)
      if (!layer) continue
      const patch = runOp(layer, doc, op)
      if (patch.indices.length === 0) continue
      const builder = builders.get(layer.id) ?? createPatchBuilder(layer, doc.width, doc.height)
      builders.set(layer.id, builder)
      recordPatch(builder, patch, doc.width)
      // Applied at once so a later op in the batch (e.g. fill) sees the earlier ones.
      applyPatch(layer, patch, 'forward')
    }
    const patches = [...builders.values()].map((b) => b.build()).filter((p) => p.indices.length > 0)
    if (patches.length > 0) {
      const label = source === 'ai' ? `AI · ${ops.length} ops` : 'Draw'
      history.push({ kind: 'pixels', label, patches })
      commitDocument(doc, patchesDirty(patches, doc.width))
    }
    return { ok: true, applied: ops.length }
  }

  const replay = (entry: HistoryEntry, direction: 'forward' | 'backward'): void => {
    if (entry.kind === 'layers') {
      restoreLayers(direction === 'backward' ? entry.before : entry.after)
      return
    }
    for (const patch of entry.patches) {
      const layer = findLayer(patch.layerId)
      if (layer) applyPatch(layer, patch, direction)
    }
    commitDocument(doc, patchesDirty(entry.patches, doc.width))
  }

  const undo = (): boolean => {
    const entry = history.undo()
    if (!entry) return false
    replay(entry, 'backward')
    return true
  }

  const redo = (): boolean => {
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

  const addPaletteColor = (hex: string): Result<void> => {
    const color = normalizeHex(hex)
    if (!color.ok) return color
    if (doc.palette.includes(color.value)) return err(`${color.value} is already in the palette`)
    if (doc.palette.length >= LIMITS.maxPalette) {
      return err(`a palette has at most ${LIMITS.maxPalette} colors`)
    }
    commitDocument({ ...doc, palette: [...doc.palette, color.value] }, 'all')
    return ok(undefined)
  }

  const removePaletteColor = (hex: string): void => {
    const color = normalizeHex(hex)
    if (!color.ok || !doc.palette.includes(color.value)) return
    commitDocument({ ...doc, palette: doc.palette.filter((c) => c !== color.value) }, 'all')
  }

  // -- Documents --

  const resetDocument = (next: EditorDocument): void => {
    const top = next.layers.at(-1)
    if (!top) throw new Error('a document needs at least one layer')
    history.clear()
    activeLayerId = top.id
    replaceDocument(next, 'all')
  }

  const newDocument = (width: number, height: number): Result<void> => {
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
    )
    return ok(undefined)
  }

  // -- Queries --

  const getDocumentInfo = (): DocumentInfo => ({
    width: doc.width,
    height: doc.height,
    modifiedAt: doc.modifiedAt,
    palette: doc.palette,
    layers: doc.layers.map(({ id, name, visible }) => ({ id, name, visible })),
  })

  const getRegion = (args: RegionArgs): Result<string[][]> => {
    const layer = findLayer(args.layer)
    if (!layer) return unknownLayer(args.layer)
    if (!isRegionInside(doc, args)) return err('region is outside the canvas')
    const rows = Array.from({ length: args.h }, (_, r) =>
      Array.from({ length: args.w }, (_, c) =>
        toHex(readPixel(layer, doc.width, args.x + c, args.y + r)),
      ),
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
    addLayer,
    deleteLayer,
    renameLayer,
    moveLayer,
    setLayerVisible,
    setActiveLayer,
    setActiveColor,
    setActiveTool,
    addPaletteColor,
    removePaletteColor,
    undo,
    redo,
    newDocument,
    openDocument: resetDocument,
    getDocumentInfo,
    getRegion,
  }
}
