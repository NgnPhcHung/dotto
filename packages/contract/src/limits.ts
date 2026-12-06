export const VERSION = 1

export const LIMITS = {
  maxSide: 2000,
  maxLayers: 8,
  maxLayerName: 32,
  maxPalette: 256,
  maxOps: 1_000,
  maxPointsPerBatch: 65_536,
  maxRegionSide: 64,
  maxFileBytes: 180_000_000,
} as const
