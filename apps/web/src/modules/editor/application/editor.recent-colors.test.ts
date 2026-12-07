import type { Op } from '@pixel-drawer/contract'
import { describe, expect, it, vi } from 'vitest'
import type { RecentColorsStore } from './editor.ports.ts'
import { createEditorService } from './editor.service.ts'

const make = (recentColors?: RecentColorsStore) => {
  let n = 0
  return createEditorService(
    {
      now: () => new Date(0),
      newId: () => `l${++n}`,
      setTimer: () => undefined,
      clearTimer: () => undefined,
      recentColors,
    },
    { width: 8, height: 8 },
  )
}
type Service = ReturnType<typeof make>

const recent = (s: Service) => s.getSnapshot().recentColors
const layerId = (s: Service) => s.getSnapshot().activeLayerId

const paint = (s: Service, hex: string, x = 0, y = 0) => {
  s.setActiveColor(hex)
  s.beginStroke({ x, y })
  s.endStroke()
}

const fakeStore = (initial: readonly string[] = []) => ({
  load: vi.fn(() => initial),
  save: vi.fn<(colors: readonly string[]) => void>(),
})

describe('recent colors', () => {
  it('starts empty without a store', () => {
    expect(recent(make())).toEqual([])
  })

  it('a pencil stroke adds the active color, normalized', () => {
    const s = make()
    s.setActiveColor('#FF0000')
    s.beginStroke({ x: 1, y: 1 })
    s.strokeTo({ x: 3, y: 1 })
    expect(recent(s)).toEqual([])
    s.endStroke()
    expect(recent(s)).toEqual(['#ff0000ff'])
  })

  it('the eraser does not add', () => {
    const s = make()
    paint(s, '#ff0000ff')
    s.setActiveColor('#00ff00ff')
    s.setActiveTool('eraser')
    s.beginStroke({ x: 0, y: 0 })
    s.endStroke()
    expect(recent(s)).toEqual(['#ff0000ff'])
  })

  it('the picker and setActiveColor alone do not add', () => {
    const s = make()
    s.applyOps(
      [{ op: 'pixels', layer: layerId(s), color: '#123456ff', points: [{ x: 2, y: 2 }] }],
      'ai',
    )
    s.setActiveTool('picker')
    s.pickColor({ x: 2, y: 2 })
    expect(s.getSnapshot().activeColor).toBe('#123456ff')
    s.setActiveColor('#abcdefff')
    expect(recent(s)).toEqual([])
  })

  it('a stroke outside the canvas does not add', () => {
    const s = make()
    s.setActiveColor('#ff0000ff')
    s.beginStroke({ x: -5, y: -5 })
    s.strokeTo({ x: -1, y: -9 })
    s.endStroke()
    expect(recent(s)).toEqual([])
  })

  it('a stroke that changes no pixel does not add', () => {
    const s = make()
    paint(s, '#ff0000ff')
    paint(s, '#00ff00ff', 5, 5)
    s.setActiveColor('#ff0000ff')
    s.beginStroke({ x: 0, y: 0 })
    s.endStroke()
    expect(recent(s)).toEqual(['#00ff00ff', '#ff0000ff'])
  })

  it('user line, rect and fill add their color', () => {
    const s = make()
    const layer = layerId(s)
    const ops: Op[] = [
      { op: 'line', layer, color: '#ff0000ff', from: { x: 0, y: 0 }, to: { x: 3, y: 0 } },
      {
        op: 'rect',
        layer,
        color: '#00ff00ff',
        from: { x: 0, y: 2 },
        to: { x: 3, y: 4 },
        filled: false,
      },
      { op: 'fill', layer, color: '#0000FF', at: { x: 7, y: 7 } },
    ]
    for (const op of ops) expect(s.applyOps([op], 'user').ok).toBe(true)
    expect(recent(s)).toEqual(['#0000ffff', '#00ff00ff', '#ff0000ff'])
  })

  it('a user op that changes no pixel does not add', () => {
    const s = make()
    expect(
      s.applyOps(
        [{ op: 'fill', layer: layerId(s), color: '#00000000', at: { x: 0, y: 0 } }],
        'user',
      ).ok,
    ).toBe(true)
    expect(recent(s)).toEqual([])
  })

  it('a see-through pencil stroke over a painted pixel does not add', () => {
    const s = make()
    paint(s, '#ff0000ff')
    paint(s, '#ff000000')
    expect(recent(s)).toEqual(['#ff0000ff'])
  })

  it('a see-through user fill that clears pixels does not add', () => {
    const s = make()
    paint(s, '#ff0000ff')
    expect(
      s.applyOps(
        [{ op: 'fill', layer: layerId(s), color: '#00ff0000', at: { x: 0, y: 0 } }],
        'user',
      ).ok,
    ).toBe(true)
    expect(recent(s)).toEqual(['#ff0000ff'])
  })

  it('an AI batch does not add', () => {
    const s = make()
    const layer = layerId(s)
    const r = s.applyOps(
      [
        { op: 'pixels', layer, color: '#ff0000ff', points: [{ x: 0, y: 0 }] },
        { op: 'fill', layer, color: '#00ff00ff', at: { x: 4, y: 4 } },
      ],
      'ai',
    )
    expect(r.ok).toBe(true)
    expect(recent(s)).toEqual([])
  })

  it('keeps newest first, no duplicates, at most 10', () => {
    const s = make()
    const hexes = Array.from(
      { length: 12 },
      (_, i) => `#0000${(i + 1).toString(16).padStart(2, '0')}ff`,
    )
    for (const [i, hex] of hexes.entries()) paint(s, hex, i % 8, Math.floor(i / 8))
    expect(recent(s)).toEqual(hexes.slice(2).reverse())
    paint(s, hexes[5] ?? '', 0, 7)
    const list = recent(s)
    expect(list).toHaveLength(10)
    expect(list[0]).toBe(hexes[5])
    expect(new Set(list).size).toBe(list.length)
  })

  it('does not publish a new list when the color is already first', () => {
    const s = make()
    paint(s, '#ff0000ff', 0, 0)
    const before = recent(s)
    paint(s, '#ff0000ff', 1, 0)
    expect(recent(s)).toBe(before)
  })

  it('loads from the store at start, dropping bad entries', () => {
    const store = fakeStore(['#FF0000', 'red', '#00ff00ff', '#12', '#ff0000ff', '#0000ffff'])
    const s = make(store)
    expect(store.load).toHaveBeenCalledTimes(1)
    expect(recent(s)).toEqual(['#ff0000ff', '#00ff00ff', '#0000ffff'])
    expect(store.save).not.toHaveBeenCalled()
  })

  it('loads at most 10 colors', () => {
    const many = Array.from({ length: 15 }, (_, i) => `#0000${i.toString(16).padStart(2, '0')}ff`)
    expect(recent(make(fakeStore(many)))).toEqual(many.slice(0, 10))
  })

  it('saves each time the list changes, and only then', () => {
    const store = fakeStore(['#00ff00ff'])
    const s = make(store)
    paint(s, '#ff0000ff', 0, 0)
    expect(store.save).toHaveBeenCalledTimes(1)
    expect(store.save).toHaveBeenLastCalledWith(['#ff0000ff', '#00ff00ff'])
    paint(s, '#ff0000ff', 1, 0)
    s.setActiveTool('eraser')
    paint(s, '#0000ffff', 0, 0)
    expect(store.save).toHaveBeenCalledTimes(1)
  })
})
