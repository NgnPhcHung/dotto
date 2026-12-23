export const VERSION = 2

export const LIMITS = {
  maxSide: 2000,
  maxLayers: 8,
  maxLayerName: 32,
  maxPalette: 256,
  maxOps: 1_000,
  maxPointsPerBatch: 65_536,
  maxRegionSide: 64,
  maxFileBytes: 180_000_000,
  // 2 MiB tab message cap (2_097_152 chars) - 1_500_000 leaves ~597k chars (40%) for JSON escaping and the envelope
  maxOpenDocumentChars: 1_500_000,
  maxFrames: 64,
  // frames x width x height
  maxFramePixels: 16_777_216,
  // layers x frames x width x height; the Story 1 worst case 8 x 2000 x 2000
  maxDocPixels: 32_000_000,
  // pixels in one live log entry; a live update stays near 512 KB and is cheap to decode; bigger cels are sent in chunks
  maxLiveOpPixels: 65_536,
  maxFps: 30,
  // how long the tab's confirm dialog waits for the user; both servers wait up to 10 s longer,
  // which must stay under the 60 s default request timeout of MCP clients
  confirmTimeoutMs: 45_000,
  // the brush size slider of the pencil and the eraser
  maxBrushSize: 32,
  // the canvas zoom range (MIN_ZOOM and MAX_ZOOM in the editor camera)
  minZoom: 1 / 16,
  maxZoom: 64,
  // the scale range of the Export dialog
  maxExportScale: 16,
  // the longest side of an exported PNG or sprite sheet, after scale
  maxPngSide: 4096,
  // base64 grows 4/3, so an export_png reply stays under the 2 MiB reply cap with room for the JSON
  maxExportPngBytes: 1_400_000,
  maxPeers: 4,
  maxPeerName: 16,
  maxCodeChars: 16_384,
  // equals maxFileBytes because the join snapshot is a whole file
  maxPeerMessageBytes: 180_000_000,
} as const
