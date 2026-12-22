export type {
  DocumentStore,
  RecentColorsStore,
  Renderer,
  StoreLoadResult,
} from './application/editor.ports.ts'
export {
  type ApplyOpsResult,
  createEditorService,
  type EditorDeps,
  type EditorService,
  type EditorState,
  LOCKED_MESSAGE,
  type PixelChange,
  type Tool,
} from './application/editor.service.ts'
export { parseHex, type Rgba, toHex } from './domain/color.ts'
export { compositeLayers, type FrameView } from './domain/composite.ts'
export type { Point, Rect } from './domain/geometry.ts'
export {
  createLayer,
  DEFAULT_FPS,
  type EditorDocument,
  frameCount,
  type Layer,
} from './domain/layer.ts'
export {
  clonePixelTiles,
  createPixelTiles,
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
export { createLocalRecentColorsStore } from './infrastructure/recent-colors.storage.ts'
export type { ViewControls } from './interface/CanvasView.tsx'
export { EditorProvider, useEditorService } from './interface/EditorContext.tsx'
