import { describe, expect, it } from 'vitest'
import { celKey, type LogChange, resolveTail } from './op-log.ts'

const RED = 0xff0000ff
const GREEN = 0x00ff00ff
const BLUE = 0x0000ffff

const op = (
  layerId: string,
  frame: number,
  indices: readonly number[],
  colors: readonly number[],
): LogChange => ({
  layerId,
  frame,
  indices: Uint32Array.from(indices),
  colors: Uint32Array.from(colors),
})

const plain = (changes: readonly LogChange[]): unknown =>
  changes.map((c) => ({ ...c, indices: [...c.indices], colors: [...c.colors] }))

const NO_PENDING = new Map<string, ReadonlySet<number>>()

// A tab's pixels as a plain map: "layer:frame/index" -> color.
const applyTo = (pixels: Map<string, number>, changes: readonly LogChange[]): void => {
  for (const change of changes) {
    change.indices.forEach((index, n) => {
      pixels.set(`${celKey(change.layerId, change.frame)}/${index}`, change.colors[n] ?? 0)
    })
  }
}

describe('resolveTail', () => {
  it('applies an op inserted at the end as is', () => {
    const tail = [op('bg', 0, [4, 9, 2], [RED, GREEN, BLUE])]

    const result = resolveTail(tail, new Set([0]), NO_PENDING)

    expect(plain(result)).toEqual([
      { layerId: 'bg', frame: 0, indices: [4, 9, 2], colors: [RED, GREEN, BLUE] },
    ])
  })

  it('lets a later op win shared pixels when the remote op lands before it', () => {
    const tail = [op('bg', 0, [1, 2, 3], [RED, RED, RED]), op('bg', 0, [2, 7], [GREEN, GREEN])]

    const result = resolveTail(tail, new Set([0]), NO_PENDING)

    expect(plain(result)).toEqual([
      { layerId: 'bg', frame: 0, indices: [1, 2, 3], colors: [RED, GREEN, RED] },
    ])
  })

  it('skips pixels drawn locally and not yet flushed', () => {
    const tail = [op('bg', 0, [1, 2, 3], [RED, RED, RED])]
    const pending = new Map([[celKey('bg', 0), new Set([2])]])

    const result = resolveTail(tail, new Set([0]), pending)

    expect(plain(result)).toEqual([
      { layerId: 'bg', frame: 0, indices: [1, 3], colors: [RED, RED] },
    ])
  })

  it('drops a cel whose pixels are all pending', () => {
    const tail = [op('bg', 0, [5], [RED])]
    const pending = new Map([[celKey('bg', 0), new Set([5])]])

    expect(resolveTail(tail, new Set([0]), pending)).toEqual([])
  })

  it('groups two layers and two frames apart, in order of first appearance', () => {
    const tail = [
      op('ink', 1, [3], [RED]),
      op('bg', 0, [3], [GREEN]),
      op('ink', 0, [3], [BLUE]),
      op('ink', 1, [4], [GREEN]),
    ]

    const result = resolveTail(tail, new Set([0, 1, 2, 3]), NO_PENDING)

    expect(plain(result)).toEqual([
      { layerId: 'ink', frame: 1, indices: [3, 4], colors: [RED, GREEN] },
      { layerId: 'bg', frame: 0, indices: [3], colors: [GREEN] },
      { layerId: 'ink', frame: 0, indices: [3], colors: [BLUE] },
    ])
  })

  it('keeps the later color for a duplicate index inside one op', () => {
    const tail = [op('bg', 0, [6, 8, 6], [RED, GREEN, BLUE])]

    const result = resolveTail(tail, new Set([0]), NO_PENDING)

    expect(plain(result)).toEqual([
      { layerId: 'bg', frame: 0, indices: [6, 8], colors: [BLUE, GREEN] },
    ])
  })

  it('leaves out pixels touched only by ops that were not inserted', () => {
    const tail = [op('bg', 0, [1], [RED]), op('bg', 0, [9], [GREEN]), op('fg', 0, [1], [BLUE])]

    const result = resolveTail(tail, new Set([0]), NO_PENDING)

    expect(plain(result)).toEqual([{ layerId: 'bg', frame: 0, indices: [1], colors: [RED] }])
  })

  it('returns nothing when no op was inserted', () => {
    const tail = [op('bg', 0, [1], [RED])]

    expect(resolveTail(tail, new Set(), NO_PENDING)).toEqual([])
  })

  it('does not mutate its inputs', () => {
    const tail = [op('bg', 0, [1, 1], [RED, GREEN]), op('bg', 0, [1], [BLUE])]
    const before = plain(tail)

    resolveTail(tail, new Set([0]), NO_PENDING)

    expect(plain(tail)).toEqual(before)
  })

  it('skips a pending pixel for every inserted op of a cel, not only the first', () => {
    const tail = [op('bg', 0, [1], [1]), op('bg', 0, [2], [2])]
    const pending = new Map([[celKey('bg', 0), new Set([2])]])

    const result = resolveTail(tail, new Set([0, 1]), pending)

    expect(plain(result)).toEqual([{ layerId: 'bg', frame: 0, indices: [1], colors: [1] }])
  })

  it('lets an applied op between two inserted ops win their shared pixel, and skips a pending pixel only in its own cel', () => {
    const tail = [
      op('bg', 0, [1, 9], [5, 5]),
      op('bg', 0, [1, 2], [6, 6]),
      op('bg', 0, [2, 3], [7, 7]),
      op('ink', 0, [9], [8]),
    ]
    const pending = new Map([[celKey('ink', 0), new Set([9])]])

    const result = resolveTail(tail, new Set([0, 2, 3]), pending)

    expect(plain(result)).toEqual([
      { layerId: 'bg', frame: 0, indices: [1, 9, 2, 3], colors: [6, 5, 7, 7] },
    ])
  })

  it('makes two tabs converge when the same ops arrive in different orders', () => {
    // Final log order chosen by Yjs: a (tab 1), b (tab 2), c (tab 3).
    const a = op('bg', 0, [1, 2, 3], [RED, RED, RED])
    const b = op('bg', 0, [2, 3, 4], [GREEN, GREEN, GREEN])
    const c = op('bg', 0, [3, 5], [BLUE, BLUE])
    const tab1 = new Map<string, number>()
    const tab2 = new Map<string, number>()

    // Tab 1 draws a, receives c at the end, then b lands between a and c.
    applyTo(tab1, [a])
    applyTo(tab1, resolveTail([c], new Set([0]), NO_PENDING))
    applyTo(tab1, resolveTail([b, c], new Set([0]), NO_PENDING))
    // Tab 2 draws b, receives a before b, then c at the end.
    applyTo(tab2, [b])
    applyTo(tab2, resolveTail([a, b], new Set([0]), NO_PENDING))
    applyTo(tab2, resolveTail([c], new Set([0]), NO_PENDING))

    expect(tab1).toEqual(tab2)
    expect(tab1).toEqual(
      new Map([
        ['bg:0/1', RED],
        ['bg:0/2', GREEN],
        ['bg:0/3', BLUE],
        ['bg:0/4', GREEN],
        ['bg:0/5', BLUE],
      ]),
    )
  })
})
