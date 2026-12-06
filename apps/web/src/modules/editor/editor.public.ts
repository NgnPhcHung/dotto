export type { DocumentStore, Renderer, StoreLoadResult } from './application/editor.ports.ts'
export {
  type ApplyOpsResult,
  createEditorService,
  type EditorDeps,
  type EditorService,
  type EditorState,
  type Tool,
} from './application/editor.service.ts'
export { parseHex, type Rgba, toHex } from './domain/color.ts'
export { compositeLayers } from './domain/composite.ts'
export type { Point, Rect } from './domain/geometry.ts'
export { createLayer, type EditorDocument, type Layer } from './domain/layer.ts'
export {
  clonePixelTiles,
  fromDense,
  type PixelTiles,
  tileBytes,
  toDense,
  writePixel,
} from './domain/pixel-tiles.ts'
export {
  type Camera,
  fitCamera,
  MAX_ZOOM,
  MIN_ZOOM,
  panBy,
  screenToDoc,
  zoomAt,
} from './infrastructure/camera.ts'
export {
  type CanvasRenderer,
  createCanvasRenderer,
} from './infrastructure/canvas-renderer.adapter.ts'
export { EditorProvider, useEditorService } from './interface/EditorContext.tsx'
