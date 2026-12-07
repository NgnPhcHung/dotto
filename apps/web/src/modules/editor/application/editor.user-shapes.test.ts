import type { Op } from '@pixel-drawer/contract'
import { describe, expect, it } from 'vitest'
import { celOf } from '../domain/layer.ts'
import { readPixel } from '../domain/pixel-tiles.ts'
import { createEditorService } from './editor.service.ts'

const make = () => {
  let n = 0
  return createEditorService(
    {
      now: () => new Date(0),
      newId: () => `l${++n}`,
      setTimer: () => undefined,
      clearTimer: () => undefined,
    },
    { width: 4, height: 4 },
  )
}
const layerOf = (s: ReturnType<typeof make>) => {
  const layer = s.getSnapshot().document.layers[0]
  if (!layer) throw new Error('no layer')
  return layer
}
const painted = (s: ReturnType<typeof make>, x: number, y: number) =>
  readPixel(celOf(layerOf(s), 0).pixels, x, y) !== 0

const rect = (layer: string): Op => ({
  op: 'rect',
  layer,
  color: '#ff0000ff',
  from: { x: -5, y: -5 },
  to: { x: 2, y: 2 },
  filled: true,
})

describe('shapes at the canvas edge', () => {
  it('user rect is clipped and is one undo step', () => {
    const s = make()
    const r = s.applyOps([rect(layerOf(s).id)], 'user')
    expect(r.ok).toBe(true)
    expect(painted(s, 0, 0)).toBe(true)
    expect(painted(s, 2, 2)).toBe(true)
    expect(painted(s, 3, 3)).toBe(false)
    expect(s.undo()).toBe(true)
    expect(painted(s, 0, 0)).toBe(false)
    expect(s.undo()).toBe(false)
  })

  it('user line with outside ends paints row 1', () => {
    const s = make()
    const op: Op = {
      op: 'line',
      layer: layerOf(s).id,
      color: '#ff0000ff',
      from: { x: -3, y: 1 },
      to: { x: 6, y: 1 },
    }
    expect(s.applyOps([op], 'user').ok).toBe(true)
    expect([0, 1, 2, 3].every((x) => painted(s, x, 1))).toBe(true)
    expect(painted(s, 0, 0)).toBe(false)
  })

  it('ai rect is still rejected', () => {
    const s = make()
    const r = s.applyOps([rect(layerOf(s).id)], 'ai')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors[0]?.path).toMatch(/^ops\[0\]/)
    expect(painted(s, 0, 0)).toBe(false)
  })
})
