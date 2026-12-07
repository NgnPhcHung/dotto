import { describe, expect, it } from 'vitest'
import { createEditorService, type EditorService } from '../../editor/editor.public.ts'
import { handleBridgeRequest } from './mcp-handlers.ts'

const makeService = (): EditorService => {
  let n = 0
  return createEditorService(
    {
      now: () => new Date('2026-11-28T10:00:00.000Z'),
      newId: () => {
        n += 1
        return `l${n}`
      },
      setTimer: () => undefined,
      clearTimer: () => undefined,
    },
    { width: 8, height: 8 },
  )
}

describe('handleBridgeRequest', () => {
  it('get_document_info: returns the size, palette and layers', () => {
    const response = handleBridgeRequest(makeService(), { id: 'r1', tool: 'get_document_info' })

    expect(response).toEqual({
      id: 'r1',
      ok: true,
      result: {
        width: 8,
        height: 8,
        modifiedAt: '2026-11-28T10:00:00.000Z',
        palette: [
          '#000000ff',
          '#ffffffff',
          '#d32f2fff',
          '#f57c00ff',
          '#fbc02dff',
          '#388e3cff',
          '#1976d2ff',
          '#7b1fa2ff',
        ],
        layers: [{ id: 'l1', name: 'Layer 1', visible: true }],
      },
    })
  })

  it('unknown tool: returns an error on the tool path and keeps the id', () => {
    const response = handleBridgeRequest(makeService(), { id: 'r2', tool: 'erase_everything' })

    expect(response).toMatchObject({ id: 'r2', ok: false, errors: [{ path: 'tool' }] })
  })

  it('a request that is not an object: returns an error with an empty id', () => {
    const response = handleBridgeRequest(makeService(), 'hello')

    expect(response).toMatchObject({ id: '', ok: false, errors: [{ path: '' }] })
  })

  it('apply_ops with a bad color: returns an error with the op path and draws nothing', () => {
    const service = makeService()
    const ops = [{ op: 'pixels', layer: 'l1', color: 'red', points: [{ x: 1, y: 1 }] }]

    const response = handleBridgeRequest(service, { id: 'r3', tool: 'apply_ops', args: { ops } })

    expect(response).toMatchObject({ id: 'r3', ok: false, errors: [{ path: 'ops[0].color' }] })
    expect(service.getSnapshot().revision).toBe(0)
  })

  it('apply_ops with an unknown layer: returns the service error path', () => {
    const ops = [{ op: 'fill', layer: 'l9', color: '#ff0000', at: { x: 0, y: 0 } }]

    const response = handleBridgeRequest(makeService(), {
      id: 'r4',
      tool: 'apply_ops',
      args: { ops },
    })

    expect(response).toMatchObject({ id: 'r4', ok: false, errors: [{ path: 'ops[0].layer' }] })
  })

  it('apply_ops happy path: changes the pixels as one AI undo step', () => {
    const service = makeService()
    const ops = [
      { op: 'pixels', layer: 'l1', color: '#ff0000', points: [{ x: 2, y: 3 }] },
      { op: 'line', layer: 'l1', color: '#00ff00ff', from: { x: 0, y: 0 }, to: { x: 1, y: 0 } },
    ]

    const response = handleBridgeRequest(service, { id: 'r5', tool: 'apply_ops', args: { ops } })
    const region = service.getRegion({ layer: 'l1', x: 0, y: 0, w: 3, h: 4 })

    expect(response).toEqual({ id: 'r5', ok: true, result: { applied: 2 } })
    expect(region).toMatchObject({
      ok: true,
      value: [
        ['#00ff00ff', '#00ff00ff', '#00000000'],
        ['#00000000', '#00000000', '#00000000'],
        ['#00000000', '#00000000', '#00000000'],
        ['#00000000', '#00000000', '#ff0000ff'],
      ],
    })
    expect(service.undo()).toBe(true)
    expect(service.getSnapshot().canUndo).toBe(false)
  })

  it('apply_ops with reveal: the batch is marked for a reveal in paint order', () => {
    const service = makeService()
    const ops = [{ op: 'pixels', layer: 'l1', color: '#ff0000', points: [{ x: 2, y: 3 }] }]

    handleBridgeRequest(service, { id: 'r10', tool: 'apply_ops', args: { ops } }, { reveal: true })

    expect(service.getSnapshot().reveal).toEqual(Uint32Array.from([3 * 8 + 2]))
  })

  it('apply_ops without options: the batch is not revealed', () => {
    const service = makeService()
    const ops = [{ op: 'pixels', layer: 'l1', color: '#ff0000', points: [{ x: 2, y: 3 }] }]

    handleBridgeRequest(service, { id: 'r11', tool: 'apply_ops', args: { ops } })

    expect(service.getSnapshot().revision).toBe(1)
    expect(service.getSnapshot().reveal).toBeUndefined()
  })

  it('get_region inside the canvas: returns the rows', () => {
    const response = handleBridgeRequest(makeService(), {
      id: 'r6',
      tool: 'get_region',
      args: { layer: 'l1', x: 7, y: 6, w: 1, h: 2 },
    })

    expect(response).toEqual({
      id: 'r6',
      ok: true,
      result: { rows: [['#00000000'], ['#00000000']] },
    })
  })

  it('get_region out of bounds: returns an error', () => {
    const response = handleBridgeRequest(makeService(), {
      id: 'r7',
      tool: 'get_region',
      args: { layer: 'l1', x: 6, y: 0, w: 4, h: 1 },
    })

    expect(response).toEqual({
      id: 'r7',
      ok: false,
      errors: [{ path: '', message: 'region is outside the canvas' }],
    })
  })

  it('get_region with a too wide region: returns an error on the w path', () => {
    const response = handleBridgeRequest(makeService(), {
      id: 'r8',
      tool: 'get_region',
      args: { layer: 'l1', x: 0, y: 0, w: 65, h: 1 },
    })

    expect(response).toMatchObject({ id: 'r8', ok: false, errors: [{ path: 'w' }] })
  })

  it('a service that throws: returns a generic error without the stack', () => {
    const service: EditorService = {
      ...makeService(),
      getDocumentInfo: () => {
        throw new Error('secret internal detail')
      },
    }

    const response = handleBridgeRequest(service, { id: 'r9', tool: 'get_document_info' })

    expect(response).toEqual({
      id: 'r9',
      ok: false,
      errors: [{ path: '', message: 'The editor could not run this tool.' }],
    })
  })
})
