import { describe, expect, it } from 'vitest'
import { createEditorService, type EditorService } from '../../editor/editor.public.ts'
import { type ConfirmNewDocument, handleBridgeRequest } from './mcp-handlers.ts'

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
  it('get_document_info: returns the size, palette and layers', async () => {
    const response = await handleBridgeRequest(makeService(), {
      id: 'r1',
      tool: 'get_document_info',
    })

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
        frames: 1,
        activeFrame: 1,
        fps: 8,
        onionSkin: false,
        playing: false,
      },
    })
  })

  it('unknown tool: returns an error on the tool path and keeps the id', async () => {
    const response = await handleBridgeRequest(makeService(), {
      id: 'r2',
      tool: 'erase_everything',
    })

    expect(response).toMatchObject({ id: 'r2', ok: false, errors: [{ path: 'tool' }] })
  })

  it('a request that is not an object: returns an error with an empty id', async () => {
    const response = await handleBridgeRequest(makeService(), 'hello')

    expect(response).toMatchObject({ id: '', ok: false, errors: [{ path: '' }] })
  })

  it('apply_ops with a bad color: returns an error with the op path and draws nothing', async () => {
    const service = makeService()
    const ops = [{ op: 'pixels', layer: 'l1', color: 'red', points: [{ x: 1, y: 1 }] }]

    const response = await handleBridgeRequest(service, {
      id: 'r3',
      tool: 'apply_ops',
      args: { ops },
    })

    expect(response).toMatchObject({ id: 'r3', ok: false, errors: [{ path: 'ops[0].color' }] })
    expect(service.getSnapshot().revision).toBe(0)
  })

  it('apply_ops with an unknown layer: returns the service error path', async () => {
    const ops = [{ op: 'fill', layer: 'l9', color: '#ff0000', at: { x: 0, y: 0 } }]

    const response = await handleBridgeRequest(makeService(), {
      id: 'r4',
      tool: 'apply_ops',
      args: { ops },
    })

    expect(response).toMatchObject({ id: 'r4', ok: false, errors: [{ path: 'ops[0].layer' }] })
  })

  it('apply_ops happy path: changes the pixels as one AI undo step', async () => {
    const service = makeService()
    const ops = [
      { op: 'pixels', layer: 'l1', color: '#ff0000', points: [{ x: 2, y: 3 }] },
      { op: 'line', layer: 'l1', color: '#00ff00ff', from: { x: 0, y: 0 }, to: { x: 1, y: 0 } },
    ]

    const response = await handleBridgeRequest(service, {
      id: 'r5',
      tool: 'apply_ops',
      args: { ops },
    })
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

  it('apply_ops with reveal: the batch is marked for a reveal in paint order', async () => {
    const service = makeService()
    const ops = [{ op: 'pixels', layer: 'l1', color: '#ff0000', points: [{ x: 2, y: 3 }] }]

    await handleBridgeRequest(
      service,
      { id: 'r10', tool: 'apply_ops', args: { ops } },
      { reveal: true },
    )

    expect(service.getSnapshot().reveal).toEqual(Uint32Array.from([3 * 8 + 2]))
  })

  it('apply_ops without options: the batch is not revealed', async () => {
    const service = makeService()
    const ops = [{ op: 'pixels', layer: 'l1', color: '#ff0000', points: [{ x: 2, y: 3 }] }]

    await handleBridgeRequest(service, { id: 'r11', tool: 'apply_ops', args: { ops } })

    expect(service.getSnapshot().revision).toBe(1)
    expect(service.getSnapshot().reveal).toBeUndefined()
  })

  it('get_region inside the canvas: returns the rows', async () => {
    const response = await handleBridgeRequest(makeService(), {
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

  it('get_region out of bounds: returns an error', async () => {
    const response = await handleBridgeRequest(makeService(), {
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

  it('get_region with a too wide region: returns an error on the w path', async () => {
    const response = await handleBridgeRequest(makeService(), {
      id: 'r8',
      tool: 'get_region',
      args: { layer: 'l1', x: 0, y: 0, w: 65, h: 1 },
    })

    expect(response).toMatchObject({ id: 'r8', ok: false, errors: [{ path: 'w' }] })
  })

  it('a service that throws: returns a generic error without the stack', async () => {
    const service: EditorService = {
      ...makeService(),
      getDocumentInfo: () => {
        throw new Error('secret internal detail')
      },
    }

    const response = await handleBridgeRequest(service, { id: 'r9', tool: 'get_document_info' })

    expect(response).toEqual({
      id: 'r9',
      ok: false,
      errors: [{ path: '', message: 'The editor could not run this tool.' }],
    })
  })
})

const RED = '#ff0000ff'
const CLEAR = '#00000000'

const redDot = (frame?: number): unknown => ({
  ops: [{ op: 'pixels', layer: 'l1', color: RED, points: [{ x: 1, y: 1 }] }],
  frame,
})

/** Pixel (1, 1) of layer l1 on a 1-based frame, read through the bridge. */
const readDot = async (service: EditorService, frame: number): Promise<unknown> => {
  const response = await handleBridgeRequest(service, {
    id: 'read',
    tool: 'get_region',
    args: { layer: 'l1', x: 1, y: 1, w: 1, h: 1, frame },
  })

  return response.ok ? response.result : response.errors
}

/** Two frames, the first one active, playing. */
const makePlayingService = (): EditorService => {
  const service = makeService()
  service.addFrame()
  service.setActiveFrame(0)
  service.setPlaying(true)

  return service
}

describe('handleBridgeRequest: frame tools', () => {
  it('add_frame: adds a frame after the active one and stops playback', async () => {
    const service = makePlayingService()

    const response = await handleBridgeRequest(service, { id: 'f1', tool: 'add_frame' })

    expect(response).toEqual({ id: 'f1', ok: true, result: null })
    expect(service.getDocumentInfo()).toMatchObject({ frames: 3, activeFrame: 2, playing: false })
  })

  it('add_frame with an extra key: returns an error and adds nothing', async () => {
    const service = makeService()

    const response = await handleBridgeRequest(service, {
      id: 'f2',
      tool: 'add_frame',
      args: { count: 2 },
    })

    expect(response).toMatchObject({ id: 'f2', ok: false })
    expect(service.getDocumentInfo().frames).toBe(1)
  })

  it('duplicate_frame: copies the active frame and stops playback', async () => {
    const service = makePlayingService()
    await handleBridgeRequest(service, { id: 'd0', tool: 'apply_ops', args: redDot() })

    const response = await handleBridgeRequest(service, {
      id: 'f3',
      tool: 'duplicate_frame',
      args: {},
    })

    expect(response).toEqual({ id: 'f3', ok: true, result: null })
    expect(service.getDocumentInfo()).toMatchObject({ frames: 3, activeFrame: 2, playing: false })
    expect(await readDot(service, 2)).toEqual({ rows: [[RED]] })
  })

  it('delete_frame on the only frame: returns the refusal and keeps the frame', async () => {
    const service = makeService()

    const response = await handleBridgeRequest(service, { id: 'f4', tool: 'delete_frame' })

    expect(response).toEqual({
      id: 'f4',
      ok: false,
      errors: [{ path: '', message: 'cannot delete the only frame' }],
    })
    expect(service.getDocumentInfo().frames).toBe(1)
  })

  it('delete_frame while playing: deletes the frame and stops playback', async () => {
    const service = makePlayingService()

    await handleBridgeRequest(service, { id: 'f5', tool: 'delete_frame' })

    expect(service.getDocumentInfo()).toMatchObject({ frames: 1, playing: false })
  })

  it('move_frame right: swaps the active frame with the next one and stops playback', async () => {
    const service = makePlayingService()
    await handleBridgeRequest(service, { id: 'd0', tool: 'apply_ops', args: redDot() })

    const response = await handleBridgeRequest(service, {
      id: 'f6',
      tool: 'move_frame',
      args: { direction: 'right' },
    })

    expect(response).toEqual({ id: 'f6', ok: true, result: null })
    expect(service.getDocumentInfo()).toMatchObject({ activeFrame: 2, playing: false })
    expect(await readDot(service, 1)).toEqual({ rows: [[CLEAR]] })
    expect(await readDot(service, 2)).toEqual({ rows: [[RED]] })
  })

  it('move_frame left on the first frame: returns an error, stops playback anyway', async () => {
    const service = makePlayingService()

    const response = await handleBridgeRequest(service, {
      id: 'f7',
      tool: 'move_frame',
      args: { direction: 'left' },
    })

    expect(response).toMatchObject({ id: 'f7', ok: false, errors: [{ path: '' }] })
    expect(service.getDocumentInfo()).toMatchObject({ activeFrame: 1, playing: false })
  })

  it('set_active_frame: selects the 1-based frame', async () => {
    const service = makePlayingService()

    const response = await handleBridgeRequest(service, {
      id: 'f8',
      tool: 'set_active_frame',
      args: { frame: 2 },
    })

    expect(response).toEqual({ id: 'f8', ok: true, result: null })
    expect(service.getSnapshot().activeFrame).toBe(1)
  })

  it('set_active_frame past the last frame: returns an error on frame and stays', async () => {
    const service = makePlayingService()

    const response = await handleBridgeRequest(service, {
      id: 'f9',
      tool: 'set_active_frame',
      args: { frame: 3 },
    })

    expect(response).toEqual({
      id: 'f9',
      ok: false,
      errors: [{ path: 'frame', message: 'frame 3 does not exist: the drawing has 2 frames' }],
    })
    expect(service.getSnapshot().activeFrame).toBe(0)
  })

  it('set_fps: changes the playback speed', async () => {
    const service = makeService()

    const response = await handleBridgeRequest(service, {
      id: 'f10',
      tool: 'set_fps',
      args: { fps: 12 },
    })

    expect(response).toEqual({ id: 'f10', ok: true, result: null })
    expect(service.getDocumentInfo().fps).toBe(12)
  })

  it('set_onion_skin: turns the onion skin on', async () => {
    const service = makeService()

    const response = await handleBridgeRequest(service, {
      id: 'f11',
      tool: 'set_onion_skin',
      args: { on: true },
    })

    expect(response).toEqual({ id: 'f11', ok: true, result: null })
    expect(service.getSnapshot().onionSkin).toBe(true)
  })

  it('set_playing with one frame: returns the refusal', async () => {
    const service = makeService()

    const response = await handleBridgeRequest(service, {
      id: 'f12',
      tool: 'set_playing',
      args: { on: true },
    })

    expect(response).toEqual({
      id: 'f12',
      ok: false,
      errors: [{ path: '', message: 'playback needs at least 2 frames' }],
    })
    expect(service.getSnapshot().playing).toBe(false)
  })

  it('set_playing with two frames: starts playback', async () => {
    const service = makeService()
    service.addFrame()

    await handleBridgeRequest(service, { id: 'f13', tool: 'set_playing', args: { on: true } })

    expect(service.getSnapshot().playing).toBe(true)
  })
})

describe('handleBridgeRequest: apply_ops and get_region on a frame', () => {
  it('apply_ops with frame: draws on that frame and makes it the active one', async () => {
    const service = makePlayingService()

    const response = await handleBridgeRequest(service, {
      id: 'o1',
      tool: 'apply_ops',
      args: redDot(2),
    })

    expect(response).toEqual({ id: 'o1', ok: true, result: { applied: 1 } })
    expect(service.getSnapshot().activeFrame).toBe(1)
    expect(await readDot(service, 1)).toEqual({ rows: [[CLEAR]] })
    expect(await readDot(service, 2)).toEqual({ rows: [[RED]] })
  })

  it('apply_ops with a frame that does not exist: changes nothing', async () => {
    const service = makePlayingService()
    const { revision } = service.getSnapshot()

    const response = await handleBridgeRequest(service, {
      id: 'o2',
      tool: 'apply_ops',
      args: redDot(3),
    })

    expect(response).toEqual({
      id: 'o2',
      ok: false,
      errors: [{ path: 'frame', message: 'frame 3 does not exist: the drawing has 2 frames' }],
    })
    expect(service.getSnapshot()).toMatchObject({ activeFrame: 0, revision })
  })

  it('apply_ops with frame and a bad op: keeps the active frame and draws nothing', async () => {
    const service = makePlayingService()
    const ops = [{ op: 'fill', layer: 'l9', color: '#ff0000', at: { x: 0, y: 0 } }]

    const response = await handleBridgeRequest(service, {
      id: 'o3',
      tool: 'apply_ops',
      args: { ops, frame: 2 },
    })

    expect(response).toMatchObject({ id: 'o3', ok: false, errors: [{ path: 'ops[0].layer' }] })
    expect(service.getSnapshot().activeFrame).toBe(0)
    expect(service.getSnapshot().canUndo).toBe(true)
    expect(service.undo()).toBe(true)
    expect(service.getSnapshot().canUndo).toBe(false)
  })

  it('apply_ops with frame during a user drag: ends the drag on the old frame', async () => {
    const service = makePlayingService()
    service.beginStroke({ x: 5, y: 5 })

    await handleBridgeRequest(service, { id: 'o4', tool: 'apply_ops', args: redDot(2) })
    service.strokeTo({ x: 6, y: 5 })

    const dragRow = { layer: 'l1', x: 5, y: 5, w: 2, h: 1 }
    expect(service.getRegion(dragRow)).toEqual({ ok: true, value: [[CLEAR, CLEAR]] })
    service.setActiveFrame(0)
    expect(service.getRegion(dragRow)).toEqual({ ok: true, value: [['#000000ff', CLEAR]] })
  })

  it('get_region with frame: reads that frame and makes it the active one', async () => {
    const service = makePlayingService()
    await handleBridgeRequest(service, { id: 'd0', tool: 'apply_ops', args: redDot(2) })
    service.setActiveFrame(0)

    expect(await readDot(service, 2)).toEqual({ rows: [[RED]] })
    expect(service.getSnapshot().activeFrame).toBe(1)
  })

  it('get_region with frame and a bad region: keeps the active frame', async () => {
    const service = makePlayingService()

    const response = await handleBridgeRequest(service, {
      id: 'o5',
      tool: 'get_region',
      args: { layer: 'l1', x: 6, y: 0, w: 4, h: 1, frame: 2 },
    })

    expect(response).toMatchObject({ id: 'o5', ok: false })
    expect(service.getSnapshot().activeFrame).toBe(0)
  })
})

describe('handleBridgeRequest: new_document', () => {
  const request = { id: 'n1', tool: 'new_document', args: { width: 16, height: 4 } }

  it('the user picks Replace: creates the drawing with the asked size', async () => {
    const service = makeService()
    const asked: Array<unknown> = []
    const confirmNewDocument: ConfirmNewDocument = async (size) => {
      asked.push(size)

      return 'replace'
    }

    const response = await handleBridgeRequest(service, request, { confirmNewDocument })

    expect(response).toEqual({ id: 'n1', ok: true, result: null })
    expect(asked).toEqual([{ width: 16, height: 4 }])
    expect(service.getDocumentInfo()).toMatchObject({ width: 16, height: 4 })
  })

  it.each([
    ['cancel', 'The user did not allow the new drawing. Nothing changed.'],
    ['timeout', 'The user did not answer in time. Nothing changed.'],
    ['busy', 'Another new_document call is still waiting for the user. Nothing changed.'],
  ] as const)(
    'the confirm ends with %s: returns an error and keeps the drawing',
    async (answer, message) => {
      const service = makeService()

      const response = await handleBridgeRequest(service, request, {
        confirmNewDocument: async () => answer,
      })

      expect(response).toEqual({ id: 'n1', ok: false, errors: [{ path: '', message }] })
      expect(service.getDocumentInfo()).toMatchObject({ width: 8, height: 8 })
    },
  )

  it('no confirm in this tab: returns an error and keeps the drawing', async () => {
    const service = makeService()

    const response = await handleBridgeRequest(service, request)

    expect(response).toMatchObject({ id: 'n1', ok: false })
    expect(service.getDocumentInfo().width).toBe(8)
  })

  it('the editor is locked: refuses without asking the user', async () => {
    const service = makeService()
    const asked: Array<unknown> = []

    service.setSessionLock(true)

    const response = await handleBridgeRequest(service, request, {
      confirmNewDocument: async (size) => {
        asked.push(size)

        return 'replace'
      },
    })

    expect(response).toEqual({
      id: 'n1',
      ok: false,
      errors: [{ path: '', message: 'Locked during a shared session' }],
    })
    expect(asked).toEqual([])
    expect(service.getDocumentInfo()).toMatchObject({ width: 8, height: 8 })
  })

  it('a size over the limit: returns an error without asking the user', async () => {
    const asked: Array<unknown> = []

    const response = await handleBridgeRequest(
      makeService(),
      { id: 'n2', tool: 'new_document', args: { width: 0, height: 4 } },
      {
        confirmNewDocument: async (size) => {
          asked.push(size)

          return 'replace'
        },
      },
    )

    expect(response).toMatchObject({ id: 'n2', ok: false, errors: [{ path: 'width' }] })
    expect(asked).toEqual([])
  })
})
