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
  maxFrames: 64,
  // frames x width x height
  maxFramePixels: 16_777_216,
  // layers x frames x width x height; the Story 1 worst case 8 x 2000 x 2000
  maxDocPixels: 32_000_000,
  maxFps: 30,
} as const
