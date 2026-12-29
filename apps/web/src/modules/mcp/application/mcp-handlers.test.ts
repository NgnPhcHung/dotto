import { ExportPngResultSchema, LIMITS, type SessionInfo } from '@dotto/contract'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { downloadBlob } from '../../../shared/download.ts'
import { err, ok, type Result } from '../../../shared/result.ts'
import { parseDocumentText, toDocumentV2 } from '../../document/document.public.ts'
import { createEditorService, type EditorService } from '../../editor/editor.public.ts'
import { exportPngBytes } from '../../export/export.public.ts'
import {
  type ConfirmAction,
  type ConfirmRequest,
  handleBridgeRequest,
  type SessionControls,
  type ViewControls,
} from './mcp-handlers.ts'

// Records what export_png saves; the real helper needs a DOM.
vi.mock('../../../shared/download.ts', () => ({ downloadBlob: vi.fn() }))
// The real encoder by default; a test swaps in a PNG of a set size, since real noise this big is slow.
vi.mock('../../export/export.public.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../export/export.public.ts')>()

  return { ...real, exportPngBytes: vi.fn(real.exportPngBytes) }
})

const makeService = (size = { width: 8, height: 8 }): EditorService => {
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
    size,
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
        activeLayerId: 'l1',
        activeColor: '#000000ff',
        activeTool: 'pencil',
        brushSize: 1,
        canUndo: false,
        canRedo: false,
        recentColors: [],
        sessionLocked: false,
        drawMode: 'blast',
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

  it('apply_ops with a move op: get_region shows the pixel at the new place only', async () => {
    const service = makeService()
    service.applyOps(
      [{ op: 'pixels', layer: 'l1', color: '#ff0000', points: [{ x: 1, y: 1 }] }],
      'ai',
    )
    const ops = [
      { op: 'move', layer: 'l1', from: { x: 0, y: 0 }, to: { x: 2, y: 2 }, by: { x: 2, y: 1 } },
    ]

    const response = await handleBridgeRequest(service, {
      id: 'r12',
      tool: 'apply_ops',
      args: { ops },
    })
    const region = await handleBridgeRequest(service, {
      id: 'r13',
      tool: 'get_region',
      args: { layer: 'l1', x: 1, y: 1, w: 3, h: 2 },
    })

    expect(response).toEqual({ id: 'r12', ok: true, result: { applied: 1 } })
    expect(region).toEqual({
      id: 'r13',
      ok: true,
      result: {
        rows: [
          ['#00000000', '#00000000', '#00000000'],
          ['#00000000', '#00000000', '#ff0000ff'],
        ],
      },
    })
  })

  it('apply_ops in realtime: the batch is drawn by hand', async () => {
    const service = makeService()
    const ops = [{ op: 'pixels', layer: 'l1', color: '#ff0000', points: [{ x: 2, y: 3 }] }]

    await handleBridgeRequest(
      service,
      { id: 'r10', tool: 'apply_ops', args: { ops } },
      { drawMode: 'realtime' },
    )

    const steps = service.getSnapshot().reveal?.steps ?? []
    expect(steps.map((s) => [...s.indices])).toEqual([[3 * 8 + 2]])
  })

  it('a deleted layer in realtime waits for the hand, a new color does not count', async () => {
    const service = makeService()
    const added = service.addLayer('Sketch')
    if (!added.ok) throw new Error(added.error)
    const options = { drawMode: 'realtime' } as const

    await handleBridgeRequest(
      service,
      { id: 'r12', tool: 'delete_layer', args: { layer: added.value } },
      options,
    )
    expect(service.getSnapshot().reveal?.steps).toHaveLength(1)

    await handleBridgeRequest(
      service,
      { id: 'r13', tool: 'add_palette_color', args: { color: '#123456' } },
      options,
    )
    expect(service.getSnapshot().reveal).toBeUndefined()
    expect(service.getSnapshot().dirty).toEqual({ x: 0, y: 0, w: 0, h: 0 })
  })

  it.each(['blast', undefined] as const)(
    'apply_ops in mode %s: shows at once',
    async (drawMode) => {
      const service = makeService()
      const ops = [{ op: 'pixels', layer: 'l1', color: '#ff0000', points: [{ x: 2, y: 3 }] }]

      await handleBridgeRequest(
        service,
        { id: 'r11', tool: 'apply_ops', args: { ops } },
        drawMode ? { drawMode } : undefined,
      )

      expect(service.getSnapshot().revision).toBe(1)
      expect(service.getSnapshot().reveal).toBeUndefined()
    },
  )

  it('get_document_info tells the AI the drawing mode', async () => {
    const response = await handleBridgeRequest(
      makeService(),
      { id: 'r14', tool: 'get_document_info' },
      { drawMode: 'realtime' },
    )

    expect(response).toMatchObject({ ok: true, result: { drawMode: 'realtime' } })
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

const CANCEL_MESSAGE = 'The user did not allow it. Nothing changed.'
const TIMEOUT_MESSAGE = 'The user did not answer in time. Nothing changed.'
const HIDDEN_TIMEOUT_MESSAGE =
  'The user did not answer in time because the Dotto tab was in the background. Nothing changed. Ask the user to open the Dotto tab, then try again.'
const BUSY_MESSAGE = 'Another call is still waiting for the user to confirm. Nothing changed.'
const LOCKED = 'Locked during a shared session'
const REPLACE_NOTE =
  'The current drawing will be replaced. Undo brings it back until this tab is reloaded or closed.'

describe('handleBridgeRequest: new_document', () => {
  const request = { id: 'n1', tool: 'new_document', args: { width: 16, height: 4 } }

  it('the user picks Replace: creates the drawing with the asked size', async () => {
    const service = makeService()
    const asked: Array<unknown> = []
    const confirm: ConfirmAction = async (question) => {
      asked.push(question)

      return 'ok'
    }

    const response = await handleBridgeRequest(service, request, { confirm })

    expect(response).toEqual({ id: 'n1', ok: true, result: null })
    expect(asked).toEqual([
      {
        title: 'New drawing from AI',
        message: 'The AI wants to start a new drawing of 16 × 4 pixels.',
        note: REPLACE_NOTE,
        action: 'Replace',
      },
    ])
    expect(service.getDocumentInfo()).toMatchObject({ width: 16, height: 4 })
    await handleBridgeRequest(service, { id: 'u1', tool: 'undo' })
    expect(service.getDocumentInfo()).toMatchObject({ width: 8, height: 8, canUndo: false })
  })

  it.each([
    ['cancel', CANCEL_MESSAGE],
    ['timeout', TIMEOUT_MESSAGE],
    ['timeout-hidden', HIDDEN_TIMEOUT_MESSAGE],
    ['busy', BUSY_MESSAGE],
  ] as const)(
    'the confirm ends with %s: returns an error and keeps the drawing',
    async (answer, message) => {
      const service = makeService()

      const response = await handleBridgeRequest(service, request, {
        confirm: async () => answer,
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
      confirm: async (question) => {
        asked.push(question)

        return 'ok'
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
        confirm: async (question) => {
          asked.push(question)

          return 'ok'
        },
      },
    )

    expect(response).toMatchObject({ id: 'n2', ok: false, errors: [{ path: 'width' }] })
    expect(asked).toEqual([])
  })

  it.each([
    ['width', { width: 2001, height: 4 }],
    ['height', { width: 4, height: 0 }],
    ['height', { width: 4, height: 2001 }],
  ])('a bad %s: keeps the drawing and the undo history', async (path, args) => {
    const service = makeService()

    const response = await call(service, 'new_document', args, { confirm: async () => 'ok' })

    expect(response).toMatchObject({ ok: false, errors: [{ path }] })
    expect(service.getDocumentInfo()).toMatchObject({ width: 8, height: 8, canUndo: false })
  })
})

// -- Editor tools --

type Options = Parameters<typeof handleBridgeRequest>[2]

const call = (
  service: EditorService,
  tool: string,
  args?: unknown,
  options?: Options,
): ReturnType<typeof handleBridgeRequest> =>
  handleBridgeRequest(service, { id: 't1', tool, args }, options)

const layerIds = (service: EditorService): Array<string> =>
  service.getDocumentInfo().layers.map((layer) => layer.id)

/** Layers l1 (bottom), l2, l3 (top); l1 is active. */
const makeThreeLayerService = (): EditorService => {
  const service = makeService()
  service.addLayer()
  service.addLayer()
  service.setActiveLayer('l1')

  return service
}

describe('handleBridgeRequest: layer tools', () => {
  it('add_layer with a name: adds it above the active layer, makes it active, returns its id', async () => {
    const service = makeService()

    const response = await call(service, 'add_layer', { name: 'Shadows' })

    expect(response).toEqual({ id: 't1', ok: true, result: { layerId: 'l2' } })
    expect(service.getDocumentInfo()).toMatchObject({
      layers: [{ id: 'l1' }, { id: 'l2', name: 'Shadows' }],
      activeLayerId: 'l2',
    })
  })

  it('add_layer without args: uses the default name', async () => {
    const service = makeService()

    await call(service, 'add_layer')

    expect(service.getDocumentInfo().layers[1]).toMatchObject({ name: 'Layer 2' })
  })

  it('add_layer at the layer limit: returns the refusal', async () => {
    const service = makeService()
    for (let i = 1; i < 8; i += 1) service.addLayer()

    const response = await call(service, 'add_layer', {})

    expect(response).toMatchObject({
      ok: false,
      errors: [{ message: 'a document has at most 8 layers' }],
    })
  })

  it('delete_layer then undo: the layer is gone, then back', async () => {
    const service = makeThreeLayerService()

    const deleted = await call(service, 'delete_layer', { layer: 'l2' })
    const idsAfterDelete = layerIds(service)
    await call(service, 'undo')

    expect(deleted).toEqual({ id: 't1', ok: true, result: null })
    expect(idsAfterDelete).toEqual(['l1', 'l3'])
    expect(layerIds(service)).toEqual(['l1', 'l2', 'l3'])
  })

  it('rename_layer: renames the layer', async () => {
    const service = makeService()

    const response = await call(service, 'rename_layer', { layer: 'l1', name: 'Sky' })

    expect(response).toEqual({ id: 't1', ok: true, result: null })
    expect(service.getDocumentInfo().layers[0]?.name).toBe('Sky')
  })

  it('move_layer up: moves it toward the top, like the Move layer up button', async () => {
    const service = makeThreeLayerService()

    const response = await call(service, 'move_layer', { layer: 'l1', direction: 'up' })

    expect(response).toEqual({ id: 't1', ok: true, result: null })
    expect(layerIds(service)).toEqual(['l2', 'l1', 'l3'])
  })

  it('move_layer down: moves it toward the bottom', async () => {
    const service = makeThreeLayerService()

    await call(service, 'move_layer', { layer: 'l3', direction: 'down' })

    expect(layerIds(service)).toEqual(['l1', 'l3', 'l2'])
  })

  it.each([
    ['l3', 'up', 'the layer is already at the top'],
    ['l1', 'down', 'the layer is already at the bottom'],
  ])('move_layer %s %s at the edge: refuses with "%s"', async (layer, direction, message) => {
    const service = makeThreeLayerService()

    const response = await call(service, 'move_layer', { layer, direction })

    expect(response).toEqual({ id: 't1', ok: false, errors: [{ path: '', message }] })
    expect(layerIds(service)).toEqual(['l1', 'l2', 'l3'])
  })

  it('move_layer with an unknown layer: returns the unknown layer refusal', async () => {
    const response = await call(makeService(), 'move_layer', { layer: 'l9', direction: 'up' })

    expect(response).toMatchObject({
      ok: false,
      errors: [{ message: expect.stringContaining('l9') }],
    })
  })

  it('set_layer_visible: hides the layer', async () => {
    const service = makeService()

    const response = await call(service, 'set_layer_visible', { layer: 'l1', visible: false })

    expect(response).toEqual({ id: 't1', ok: true, result: null })
    expect(service.getDocumentInfo().layers[0]?.visible).toBe(false)
  })

  it('set_active_layer: selects the layer', async () => {
    const service = makeThreeLayerService()

    const response = await call(service, 'set_active_layer', { layer: 'l3' })

    expect(response).toEqual({ id: 't1', ok: true, result: null })
    expect(service.getDocumentInfo().activeLayerId).toBe('l3')
  })
})

describe('handleBridgeRequest: undo and redo', () => {
  it('undo with an empty history: succeeds with undone false', async () => {
    const response = await call(makeService(), 'undo')

    expect(response).toEqual({
      id: 't1',
      ok: true,
      result: { undone: false, canUndo: false, canRedo: false },
    })
  })

  it('undo then redo: reverts the dot, brings it back and reports the history', async () => {
    const service = makeService()
    await call(service, 'apply_ops', redDot())

    const undone = await call(service, 'undo')
    const dotAfterUndo = await readDot(service, 1)
    const redone = await call(service, 'redo', {})

    expect(undone).toMatchObject({
      ok: true,
      result: { undone: true, canUndo: false, canRedo: true },
    })
    expect(dotAfterUndo).toEqual({ rows: [[CLEAR]] })
    expect(redone).toMatchObject({
      ok: true,
      result: { redone: true, canUndo: true, canRedo: false },
    })
    expect(await readDot(service, 1)).toEqual({ rows: [[RED]] })
  })

  it('redo with nothing undone: succeeds with redone false', async () => {
    const response = await call(makeService(), 'redo')

    expect(response).toMatchObject({ ok: true, result: { redone: false } })
  })
})

describe('handleBridgeRequest: palette tools', () => {
  it('add_palette_color: adds the color in #rrggbbaa form', async () => {
    const service = makeService()

    const response = await call(service, 'add_palette_color', { color: '#123456' })

    expect(response).toEqual({ id: 't1', ok: true, result: null })
    expect(service.getDocumentInfo().palette.at(-1)).toBe('#123456ff')
  })

  it('remove_palette_color: removes the color', async () => {
    const service = makeService()

    const response = await call(service, 'remove_palette_color', { color: '#FFFFFF' })

    expect(response).toEqual({ id: 't1', ok: true, result: null })
    expect(service.getDocumentInfo().palette).not.toContain('#ffffffff')
  })

  it('remove_palette_color with a color not in the palette: refuses instead of doing nothing', async () => {
    const response = await call(makeService(), 'remove_palette_color', { color: '#123456' })

    expect(response).toEqual({
      id: 't1',
      ok: false,
      errors: [{ path: 'color', message: '#123456 is not in the palette' }],
    })
  })

  it('remove_palette_color when locked: returns the lock message and keeps the palette', async () => {
    const service = makeService()
    service.setSessionLock(true)

    const response = await call(service, 'remove_palette_color', { color: '#ffffff' })

    expect(response).toEqual({
      id: 't1',
      ok: false,
      errors: [{ path: '', message: 'Locked during a shared session' }],
    })
    expect(service.getDocumentInfo().palette).toHaveLength(8)
  })
})

describe('handleBridgeRequest: clear_palette', () => {
  it('the user picks Clear: asks with the clear_palette copy and clears the palette', async () => {
    const service = makeService()
    const asked: Array<ConfirmRequest> = []

    const response = await call(service, 'clear_palette', undefined, {
      confirm: async (question) => {
        asked.push(question)

        return 'ok'
      },
    })

    expect(response).toEqual({ id: 't1', ok: true, result: null })
    expect(asked).toEqual([
      {
        title: 'Clear palette from AI',
        message: 'The AI wants to remove every colour from the palette.',
        note: 'Your drawing is not changed.',
        action: 'Clear',
      },
    ])
    expect(service.getDocumentInfo().palette).toEqual([])
  })

  it.each([
    ['cancel', CANCEL_MESSAGE],
    ['timeout', TIMEOUT_MESSAGE],
    ['timeout-hidden', HIDDEN_TIMEOUT_MESSAGE],
    ['busy', BUSY_MESSAGE],
  ] as const)(
    'the confirm ends with %s: keeps the palette and refuses',
    async (answer, message) => {
      const service = makeService()

      const response = await call(service, 'clear_palette', {}, { confirm: async () => answer })

      expect(response).toEqual({ id: 't1', ok: false, errors: [{ path: '', message }] })
      expect(service.getDocumentInfo().palette).toHaveLength(8)
    },
  )

  it('no confirm in this tab: keeps the palette and refuses', async () => {
    const service = makeService()

    const response = await call(service, 'clear_palette')

    expect(response).toMatchObject({ ok: false, errors: [{ message: CANCEL_MESSAGE }] })
    expect(service.getDocumentInfo().palette).toHaveLength(8)
  })

  it('the editor is locked: returns the lock message and never asks', async () => {
    const service = makeService()
    const asked: Array<ConfirmRequest> = []
    service.setSessionLock(true)

    const response = await call(service, 'clear_palette', undefined, {
      confirm: async (question) => {
        asked.push(question)

        return 'ok'
      },
    })

    expect(response).toEqual({ id: 't1', ok: false, errors: [{ path: '', message: LOCKED }] })
    expect(asked).toEqual([])
    expect(service.getDocumentInfo().palette).toHaveLength(8)
  })

  it('the lock turns on while the user confirms: refuses with the lock message and keeps the palette', async () => {
    const service = makeService()

    const response = await call(service, 'clear_palette', undefined, {
      confirm: async () => {
        service.setSessionLock(true)

        return 'ok'
      },
    })

    expect(response).toEqual({ id: 't1', ok: false, errors: [{ path: '', message: LOCKED }] })
    expect(service.getDocumentInfo().palette).toHaveLength(8)
  })
})

describe('handleBridgeRequest: tool, color and brush', () => {
  it('set_tool select: selects the tool', async () => {
    const service = makeService()

    const response = await call(service, 'set_tool', { tool: 'select' })

    expect(response).toEqual({ id: 't1', ok: true, result: null })
    expect(service.getDocumentInfo().activeTool).toBe('select')
  })

  it('set_color: sets the active color in #rrggbbaa form', async () => {
    const service = makeService()

    const response = await call(service, 'set_color', { color: '#00FF00' })

    expect(response).toEqual({ id: 't1', ok: true, result: null })
    expect(service.getDocumentInfo().activeColor).toBe('#00ff00ff')
  })

  it('set_brush_size: sets the brush size', async () => {
    const service = makeService()

    const response = await call(service, 'set_brush_size', { size: 4 })

    expect(response).toEqual({ id: 't1', ok: true, result: null })
    expect(service.getDocumentInfo().brushSize).toBe(4)
  })

  it('set_brush_size over 32: returns an error and keeps the size', async () => {
    const service = makeService()

    const response = await call(service, 'set_brush_size', { size: 33 })

    expect(response).toMatchObject({ ok: false, errors: [{ path: 'size' }] })
    expect(service.getDocumentInfo().brushSize).toBe(1)
  })
})

describe('handleBridgeRequest: move_frame_to', () => {
  it('moves frame 1 to place 2 (1-based), makes it active and stops playback', async () => {
    const service = makePlayingService()
    await call(service, 'apply_ops', redDot(1))

    const response = await call(service, 'move_frame_to', { from: 1, to: 2 })

    expect(response).toEqual({ id: 't1', ok: true, result: null })
    expect(service.getDocumentInfo()).toMatchObject({ activeFrame: 2, playing: false })
    expect(await readDot(service, 2)).toEqual({ rows: [[RED]] })
    expect(await readDot(service, 1)).toEqual({ rows: [[CLEAR]] })
  })

  it('the same place (from 2 to 2): moves nothing and makes frame 2 active', async () => {
    const service = makePlayingService()

    const response = await call(service, 'move_frame_to', { from: 2, to: 2 })

    expect(response).toEqual({ id: 't1', ok: true, result: null })
    expect(service.getDocumentInfo()).toMatchObject({ activeFrame: 2, playing: false })
  })

  it('a frame that does not exist: refuses on that arg and moves nothing', async () => {
    const service = makePlayingService()

    const response = await call(service, 'move_frame_to', { from: 1, to: 3 })

    expect(response).toEqual({
      id: 't1',
      ok: false,
      errors: [{ path: 'to', message: 'frame 3 does not exist: the drawing has 2 frames' }],
    })
    expect(service.getDocumentInfo().activeFrame).toBe(1)
  })
})

// -- View tools --

const NO_VIEW_MESSAGE = 'The canvas is not on screen. Keep the Dotto tab open.'

/** A camera that starts at the fitted zoom 8 and remembers what the handler asked. */
const makeView = () => {
  let zoom = 8

  return {
    zoom: () => zoom,
    setZoom: vi.fn((next: number) => {
      zoom = next
    }),
    panBy: vi.fn(),
    reset: vi.fn(() => {
      zoom = 8
    }),
  } satisfies ViewControls
}

describe('handleBridgeRequest: view tools', () => {
  it('set_zoom: asks the canvas for zoom 4 and returns the zoom it shows', async () => {
    const view = makeView()

    const response = await call(makeService(), 'set_zoom', { zoom: 4 }, { view })

    expect(view.setZoom).toHaveBeenCalledWith(4)
    expect(response).toEqual({ id: 't1', ok: true, result: { zoom: 4 } })
  })

  it('pan_view: moves the view by the screen pixels', async () => {
    const view = makeView()

    const response = await call(makeService(), 'pan_view', { dx: -40, dy: 12 }, { view })

    expect(view.panBy).toHaveBeenCalledWith(-40, 12)
    expect(response).toEqual({ id: 't1', ok: true, result: null })
  })

  it('reset_view: fits the drawing and returns the fitted zoom', async () => {
    const view = makeView()
    view.setZoom(2)

    const response = await call(makeService(), 'reset_view', undefined, { view })

    expect(view.reset).toHaveBeenCalled()
    expect(response).toEqual({ id: 't1', ok: true, result: { zoom: 8 } })
  })

  it('get_document_info: adds the zoom the canvas shows', async () => {
    const view = makeView()
    view.setZoom(3)

    const response = await call(makeService(), 'get_document_info', undefined, { view })

    expect(response).toMatchObject({ ok: true, result: { width: 8, zoom: 3 } })
  })

  it.each([
    ['no view', undefined],
    ['a null view', null],
  ])('get_document_info with %s: leaves zoom out', async (_, view) => {
    const response = await call(makeService(), 'get_document_info', undefined, { view })

    expect(response).toMatchObject({ ok: true })
    expect(response.ok && response.result).not.toHaveProperty('zoom')
  })

  it.each([
    ['set_zoom', { zoom: 4 }, undefined],
    ['pan_view', { dx: 1, dy: 1 }, null],
    ['reset_view', undefined, undefined],
  ])('%s with the canvas off screen: refuses, never silent', async (tool, args, view) => {
    const response = await call(makeService(), tool, args, { view })

    expect(response).toEqual({
      id: 't1',
      ok: false,
      errors: [{ path: '', message: NO_VIEW_MESSAGE }],
    })
  })
})

// -- export_png --

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47]

const decodeBase64 = (text: string): Uint8Array =>
  Uint8Array.from(atob(text), (char) => char.charCodeAt(0))

/** Stands in for the canvas: placing its floating move commits a new document. */
const floatToPlace = (service: EditorService) => {
  const place = vi.fn(() => {
    service.applyOps(
      [{ op: 'pixels', layer: 'l1', color: '#ff0000ff', points: [{ x: 1, y: 1 }] }],
      'user',
    )
  })
  service.setMovePlace(place)

  return place
}

describe('handleBridgeRequest: export_png', () => {
  it('places a floating move before it reads the document', async () => {
    const service = makeService()
    const place = floatToPlace(service)
    vi.mocked(exportPngBytes).mockClear()

    await call(service, 'export_png', undefined)

    expect(place).toHaveBeenCalledOnce()
    expect(vi.mocked(exportPngBytes).mock.lastCall?.[0]).toBe(service.getSnapshot().document)
  })

  it('a 2 x 2 drawing: returns base64 PNG bytes and their size', async () => {
    const response = await call(makeService({ width: 2, height: 2 }), 'export_png', undefined)

    if (!response.ok) throw new Error('export failed')
    const result = ExportPngResultSchema.parse(response.result)
    const bytes = decodeBase64(result.image)
    expect([...bytes.subarray(0, 4)]).toEqual(PNG_SIGNATURE)
    expect(result).toMatchObject({
      mimeType: 'image/png',
      width: 2,
      height: 2,
      bytes: bytes.length,
      downloaded: false,
    })
  })

  it('scale 3: makes each pixel 3 x 3', async () => {
    const response = await call(makeService({ width: 2, height: 2 }), 'export_png', { scale: 3 })

    expect(response).toMatchObject({ ok: true, result: { width: 6, height: 6 } })
  })

  it('kind sheet with 3 frames: returns a wider image than one frame', async () => {
    const service = makeService()
    service.addFrame()
    service.addFrame()

    const frame = await call(service, 'export_png', { kind: 'frame' })
    const sheet = await call(service, 'export_png', { kind: 'sheet' })

    expect(frame).toMatchObject({ ok: true, result: { width: 8, height: 8 } })
    expect(sheet).toMatchObject({ ok: true, result: { width: 16, height: 16 } })
  })

  it('a background colour: changes the PNG', async () => {
    const service = makeService({ width: 2, height: 2 })

    const clear = await call(service, 'export_png', { background: 'transparent' })
    const white = await call(service, 'export_png', { background: '#ffffff' })

    expect(clear.ok && white.ok).toBe(true)
    expect(white.ok && white.result).not.toEqual(clear.ok && clear.result)
  })

  it('a frame that does not exist, or a frame for a sheet: refuses on frame', async () => {
    const service = makeService()

    const missing = await call(service, 'export_png', { frame: 2 })
    const sheet = await call(service, 'export_png', { kind: 'sheet', frame: 1 })

    expect(missing).toEqual({
      id: 't1',
      ok: false,
      errors: [{ path: 'frame', message: 'frame 2 does not exist: the drawing has 1 frame' }],
    })
    expect(sheet).toEqual({
      id: 't1',
      ok: false,
      errors: [{ path: 'frame', message: 'frame is only for kind frame: a sheet has every frame' }],
    })
  })

  it('an image over 4096 pixels on a side: passes the export refusal through', async () => {
    const response = await call(makeService({ width: 300, height: 300 }), 'export_png', {
      scale: 16,
    })

    expect(response).toEqual({
      id: 't1',
      ok: false,
      errors: [
        {
          path: '',
          message: 'Image would be larger than 4096 pixels on a side. Use a smaller scale.',
        },
      ],
    })
  })

  it('a PNG one byte over the reply limit: refuses with the smaller-scale hint', async () => {
    vi.mocked(downloadBlob).mockClear()
    vi.mocked(exportPngBytes).mockResolvedValueOnce({
      ok: true,
      value: new Uint8Array(LIMITS.maxExportPngBytes + 1),
    })

    const response = await call(makeService(), 'export_png', { scale: 16, download: true })

    expect(response).toEqual({
      id: 't1',
      ok: false,
      errors: [
        {
          path: '',
          message: 'The PNG is 1400001 bytes, over the 1.4 MB reply limit. Use a smaller scale.',
        },
      ],
    })
    expect(downloadBlob).not.toHaveBeenCalled()
  })

  it('a PNG exactly at the reply limit: is sent, and its reply fits the 2 MiB relay and socket cap', async () => {
    vi.mocked(exportPngBytes).mockResolvedValueOnce({
      ok: true,
      value: new Uint8Array(LIMITS.maxExportPngBytes),
    })

    const response = await call(makeService(), 'export_png')

    expect(response).toMatchObject({ ok: true, result: { bytes: LIMITS.maxExportPngBytes } })
    // The tab posts exactly this JSON; the relay (handlers.ts) and the socket (bridge.ts) cap it at 2 MiB.
    expect(JSON.stringify(response).length).toBeLessThanOrEqual(2 * 1024 * 1024)
  })

  it('download true: also saves the same PNG in the tab', async () => {
    vi.mocked(downloadBlob).mockClear()

    const frame = await call(makeService({ width: 2, height: 2 }), 'export_png', { download: true })
    const sheet = await call(makeService(), 'export_png', { kind: 'sheet', download: true })

    expect(frame).toMatchObject({ ok: true, result: { downloaded: true } })
    expect(sheet).toMatchObject({ ok: true, result: { downloaded: true } })
    expect(vi.mocked(downloadBlob).mock.calls.map(([blob, name]) => [blob.type, name])).toEqual([
      ['image/png', 'drawing.png'],
      ['image/png', 'sprite-sheet.png'],
    ])
    const saved = vi.mocked(downloadBlob).mock.calls[0]?.[0]
    expect(frame).toMatchObject({ result: { bytes: saved?.size } })
  })

  it('a download that throws: still returns the image, with downloaded false', async () => {
    vi.mocked(downloadBlob).mockImplementationOnce(() => {
      throw new Error('blocked')
    })

    const response = await call(makeService({ width: 2, height: 2 }), 'export_png', {
      download: true,
    })

    expect(response).toMatchObject({
      ok: true,
      result: { mimeType: 'image/png', downloaded: false },
    })
  })
})

// -- Files and Draw together --

const recordConfirm = (answer: 'ok' | 'cancel' = 'ok') => {
  const asked: Array<ConfirmRequest> = []
  const confirm: ConfirmAction = async (question) => {
    asked.push(question)

    return answer
  }

  return { asked, confirm }
}

describe('handleBridgeRequest: save_document', () => {
  it('places a floating move before it reads the document', async () => {
    const service = makeService()
    const place = floatToPlace(service)
    vi.mocked(downloadBlob).mockClear()

    await call(service, 'save_document')
    const [blob] = vi.mocked(downloadBlob).mock.calls[0] ?? []
    const saved = await parseDocumentText((await blob?.text()) ?? '')
    if (!saved.ok) throw new Error(saved.error)
    const reader = makeService()
    reader.openDocument(saved.value)

    expect(place).toHaveBeenCalledOnce()
    expect(await call(reader, 'get_region', { layer: 'l1', x: 1, y: 1, w: 1, h: 1 })).toEqual({
      id: 't1',
      ok: true,
      result: { rows: [['#ff0000ff']] },
    })
  })

  it('saves drawing.pixel.json and returns the size of the saved text', async () => {
    vi.mocked(downloadBlob).mockClear()

    const response = await call(makeService(), 'save_document')

    expect(downloadBlob).toHaveBeenCalledOnce()
    const [blob, fileName] = vi.mocked(downloadBlob).mock.calls[0] ?? []
    expect(fileName).toMatch(/\.pixel\.json$/)
    expect(blob?.size).toBeGreaterThan(0)
    expect(response).toEqual({ id: 't1', ok: true, result: { fileName, bytes: blob?.size } })
  })
})

describe('handleBridgeRequest: open_document', () => {
  const drawingText = async (): Promise<string> => {
    const source = makeService({ width: 12, height: 5 })
    source.addFrame()

    return JSON.stringify(await toDocumentV2(source.getSnapshot().document))
  }

  it('the user picks Open: replaces the drawing with the file', async () => {
    const service = makeService()
    const { asked, confirm } = recordConfirm()

    const response = await call(
      service,
      'open_document',
      { document: await drawingText() },
      { confirm },
    )

    expect(response).toEqual({ id: 't1', ok: true, result: null })
    expect(asked).toEqual([
      {
        title: 'Open drawing from AI',
        message: 'The AI wants to open a 12 × 5 drawing with 2 frames.',
        note: REPLACE_NOTE,
        action: 'Open',
      },
    ])
    expect(service.getDocumentInfo()).toMatchObject({ width: 12, height: 5, frames: 2 })
    await call(service, 'undo')
    expect(service.getDocumentInfo()).toMatchObject({
      width: 8,
      height: 8,
      frames: 1,
      canUndo: false,
    })
  })

  it.each([
    ['cancel', CANCEL_MESSAGE],
    ['timeout', TIMEOUT_MESSAGE],
    ['timeout-hidden', HIDDEN_TIMEOUT_MESSAGE],
    ['busy', BUSY_MESSAGE],
  ] as const)('the confirm ends with %s: keeps the drawing', async (answer, message) => {
    const service = makeService()

    const response = await call(
      service,
      'open_document',
      { document: await drawingText() },
      { confirm: async () => answer },
    )

    expect(response).toEqual({ id: 't1', ok: false, errors: [{ path: '', message }] })
    expect(service.getDocumentInfo()).toMatchObject({ width: 8, height: 8 })
  })

  it('text that is not JSON: refuses with the file error and never asks', async () => {
    const { asked, confirm } = recordConfirm()
    const service = makeService()
    service.addLayer()
    const before = service.getSnapshot()

    const response = await call(service, 'open_document', { document: 'nope' }, { confirm })

    expect(service.getSnapshot()).toBe(before)

    expect(response).toEqual({
      id: 't1',
      ok: false,
      errors: [{ path: '', message: 'This file is not valid JSON.' }],
    })
    expect(asked).toEqual([])
  })

  it('the editor is locked: refuses with the lock message and never asks', async () => {
    const service = makeService()
    const { asked, confirm } = recordConfirm()
    service.setSessionLock(true)

    const response = await call(
      service,
      'open_document',
      { document: await drawingText() },
      { confirm },
    )

    expect(response).toEqual({ id: 't1', ok: false, errors: [{ path: '', message: LOCKED }] })
    expect(asked).toEqual([])
    expect(service.getDocumentInfo()).toMatchObject({ width: 8, height: 8 })
  })
})

const SESSION_OFF: SessionInfo = { phase: 'off', roomCode: null, message: null }
const NOT_AVAILABLE = 'Draw together is not available in this tab.'

/** A fake Draw together: like the room, host() resolves once the code is in, after `codeDelayMs`; null hangs. */
const makeSession = (start: SessionInfo = SESSION_OFF, codeDelayMs: number | null = 10) => {
  let info = start
  const update = (next: Partial<SessionInfo>): void => {
    info = { ...info, ...next }
  }
  const resolveAfter = (delayMs: number, change: Partial<SessionInfo>): Promise<Result<void>> =>
    new Promise((resolve) => {
      setTimeout(() => {
        update(change)
        resolve(ok(undefined))
      }, delayMs)
    })
  const session = {
    info: () => info,
    host: vi.fn((): Promise<Result<void>> => {
      update({ phase: 'hosting' })

      return codeDelayMs === null
        ? new Promise(() => undefined)
        : resolveAfter(codeDelayMs, { roomCode: 'K7Q4PX' })
    }),
    join: vi.fn(async (_code: string): Promise<Result<void>> => ok(undefined)),
    end: vi.fn(),
  } satisfies SessionControls

  return { session }
}

describe('handleBridgeRequest: start_session', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('the user picks Start: hosts once and returns the room code', async () => {
    const { session } = makeSession()
    const { asked, confirm } = recordConfirm()

    const response = await call(makeService(), 'start_session', undefined, { confirm, session })

    expect(asked).toEqual([
      {
        title: 'Draw together from AI',
        message: 'The AI wants to start a Draw together room.',
        note: 'Anyone with the room code can see and change this drawing. Undo history is cleared.',
        action: 'Start',
      },
    ])
    expect(session.host).toHaveBeenCalledOnce()
    expect(response).toEqual({
      id: 't1',
      ok: true,
      result: { phase: 'hosting', roomCode: 'K7Q4PX', message: null },
    })
  })

  it('the user cancels: never hosts', async () => {
    const { session } = makeSession()
    const { confirm } = recordConfirm('cancel')

    const response = await call(makeService(), 'start_session', {}, { confirm, session })

    expect(response).toEqual({
      id: 't1',
      ok: false,
      errors: [{ path: '', message: CANCEL_MESSAGE }],
    })
    expect(session.host).not.toHaveBeenCalled()
  })

  it('the confirm times out hidden: never hosts', async () => {
    const { session } = makeSession()

    const response = await call(makeService(), 'start_session', undefined, {
      confirm: async () => 'timeout-hidden',
      session,
    })

    expect(response).toEqual({
      id: 't1',
      ok: false,
      errors: [{ path: '', message: HIDDEN_TIMEOUT_MESSAGE }],
    })
    expect(session.host).not.toHaveBeenCalled()
  })

  it('a session is already running: refuses and never asks', async () => {
    const { session } = makeSession({ phase: 'hosting', roomCode: 'K7Q4PX', message: null })
    const { asked, confirm } = recordConfirm()

    const response = await call(makeService(), 'start_session', undefined, { confirm, session })

    expect(response).toEqual({
      id: 't1',
      ok: false,
      errors: [{ path: '', message: 'A session is already running.' }],
    })
    expect(asked).toEqual([])
    expect(session.host).not.toHaveBeenCalled()
  })

  it('the lock turns on while the user confirms: refuses with the lock message and never hosts', async () => {
    const service = makeService()
    const { session } = makeSession()

    const response = await call(service, 'start_session', undefined, {
      session,
      confirm: async () => {
        service.setSessionLock(true)

        return 'ok'
      },
    })

    expect(response).toEqual({ id: 't1', ok: false, errors: [{ path: '', message: LOCKED }] })
    expect(session.host).not.toHaveBeenCalled()
  })

  it('host() hangs: answers after 3 s with no code and tells the AI where to read it', async () => {
    vi.useFakeTimers()
    const { session } = makeSession(SESSION_OFF, null)
    let response: Awaited<ReturnType<typeof call>> | undefined

    void call(makeService(), 'start_session', undefined, {
      confirm: async () => 'ok',
      session,
    }).then((reply) => {
      response = reply
    })
    await vi.advanceTimersByTimeAsync(2_999)
    expect(response).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)

    expect(response).toEqual({
      id: 't1',
      ok: true,
      result: {
        phase: 'hosting',
        roomCode: null,
        message: null,
        note: 'Call get_document_info to read the room code.',
      },
    })
  })

  it('the room cannot open within 3 s: refused with the message, and the session is off', async () => {
    vi.useFakeTimers()
    const { session } = makeSession(SESSION_OFF, null)
    session.host.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          setTimeout(() => resolve(err('Sharing is not available, try again')), 2_000)
        }),
    )
    let response: Awaited<ReturnType<typeof call>> | undefined

    void call(makeService(), 'start_session', undefined, {
      confirm: async () => 'ok',
      session,
    }).then((reply) => {
      response = reply
    })
    await vi.advanceTimersByTimeAsync(2_000)

    expect(response).toEqual({
      id: 't1',
      ok: false,
      errors: [{ path: '', message: 'Sharing is not available, try again' }],
    })
    expect(session.info().phase).toBe('off')
  })

  it('host fails: returns its error', async () => {
    const { session } = makeSession()
    session.host.mockResolvedValueOnce(err('A room is already open'))

    const response = await call(makeService(), 'start_session', undefined, {
      confirm: async () => 'ok',
      session,
    })

    expect(response).toEqual({
      id: 't1',
      ok: false,
      errors: [{ path: '', message: 'A room is already open' }],
    })
  })
})

describe('handleBridgeRequest: join_session', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('join hangs: answers phase joining after 3 s, without waiting for the host', async () => {
    vi.useFakeTimers()
    const { session } = makeSession()
    session.join.mockReturnValueOnce(new Promise(() => undefined))
    const { asked, confirm } = recordConfirm()
    let response: Awaited<ReturnType<typeof call>> | undefined

    void call(makeService(), 'join_session', { code: 'abc 123' }, { confirm, session }).then(
      (reply) => {
        response = reply
      },
    )
    await vi.advanceTimersByTimeAsync(2_999)
    expect(response).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)

    expect(asked).toEqual([
      {
        title: 'Join from AI',
        message: 'The AI wants to join room ABC-123.',
        note: "Your current drawing will be replaced by the host's drawing.",
        action: 'Join',
      },
    ])
    expect(session.join).toHaveBeenCalledWith('ABC123')
    expect(response).toEqual({
      id: 't1',
      ok: true,
      result: {
        phase: 'joining',
        note: 'Call get_document_info until session.phase is joined. If phase becomes off, the join failed.',
      },
    })
  })

  it('join fails after 10 ms, inside the 3 s wait: returns that error', async () => {
    vi.useFakeTimers()
    const { session } = makeSession()
    session.join.mockReturnValueOnce(
      new Promise((resolve) => {
        setTimeout(() => resolve(err('No room has this code. Check the code with the host.')), 10)
      }),
    )
    let response: Awaited<ReturnType<typeof call>> | undefined

    void call(
      makeService(),
      'join_session',
      { code: 'ABC123' },
      { confirm: async () => 'ok', session },
    ).then((reply) => {
      response = reply
    })
    await vi.advanceTimersByTimeAsync(10)

    expect(response).toEqual({
      id: 't1',
      ok: false,
      errors: [{ path: '', message: 'No room has this code. Check the code with the host.' }],
    })
  })

  it('join refuses at once: returns that error', async () => {
    const { session } = makeSession()
    session.join.mockResolvedValueOnce(err('End your session before you join another one'))

    const response = await call(
      makeService(),
      'join_session',
      { code: 'ABC123' },
      { confirm: async () => 'ok', session },
    )

    expect(response).toEqual({
      id: 't1',
      ok: false,
      errors: [{ path: '', message: 'End your session before you join another one' }],
    })
  })

  it('the confirm times out hidden: never joins', async () => {
    const { session } = makeSession()

    const response = await call(
      makeService(),
      'join_session',
      { code: 'ABC123' },
      {
        confirm: async () => 'timeout-hidden',
        session,
      },
    )

    expect(response).toEqual({
      id: 't1',
      ok: false,
      errors: [{ path: '', message: HIDDEN_TIMEOUT_MESSAGE }],
    })
    expect(session.join).not.toHaveBeenCalled()
  })

  it('a code that cannot be a room: refuses and never asks', async () => {
    const { session } = makeSession()
    const { asked, confirm } = recordConfirm()

    const response = await call(
      makeService(),
      'join_session',
      { code: 'nope' },
      { confirm, session },
    )

    expect(response).toEqual({
      id: 't1',
      ok: false,
      errors: [{ path: 'code', message: 'A room code has 6 letters and numbers, like K7Q-4PX.' }],
    })
    expect(asked).toEqual([])
    expect(session.join).not.toHaveBeenCalled()
  })

  it('a session is already running: refuses and never asks', async () => {
    const { session } = makeSession({ phase: 'joining', roomCode: null, message: null })
    const { asked, confirm } = recordConfirm()

    const response = await call(
      makeService(),
      'join_session',
      { code: 'ABC123' },
      { confirm, session },
    )

    expect(response).toEqual({
      id: 't1',
      ok: false,
      errors: [{ path: '', message: 'A session is already running.' }],
    })
    expect(asked).toEqual([])
  })
})

describe('handleBridgeRequest: end_session', () => {
  it('hosting: ends the session', async () => {
    const { session } = makeSession({ phase: 'hosting', roomCode: 'K7Q4PX', message: null })

    const response = await call(makeService(), 'end_session', undefined, { session })

    expect(session.end).toHaveBeenCalledOnce()
    expect(response).toEqual({ id: 't1', ok: true, result: { phase: 'off' } })
  })

  it('off: refuses and ends nothing', async () => {
    const { session } = makeSession()

    const response = await call(makeService(), 'end_session', {}, { session })

    expect(response).toEqual({
      id: 't1',
      ok: false,
      errors: [{ path: '', message: 'No session is running.' }],
    })
    expect(session.end).not.toHaveBeenCalled()
  })
})

describe('handleBridgeRequest: session info', () => {
  it('get_document_info adds the session state', async () => {
    const { session } = makeSession({ phase: 'hosting', roomCode: 'K7Q4PX', message: null })

    const response = await call(makeService(), 'get_document_info', undefined, { session })

    expect(response).toMatchObject({
      ok: true,
      result: { session: { phase: 'hosting', roomCode: 'K7Q4PX', message: null } },
    })
  })

  it('get_document_info leaves session out when the tab has no Draw together', async () => {
    const response = await call(makeService(), 'get_document_info')

    expect(response).toMatchObject({
      ok: true,
      result: expect.not.objectContaining({ session: expect.anything() }),
    })
  })

  it.each([
    ['start_session', undefined],
    ['join_session', { code: 'ABC123' }],
    ['end_session', undefined],
  ])('%s without Draw together in the tab: refuses', async (tool, args) => {
    const response = await call(makeService(), tool, args, { confirm: async () => 'ok' })

    expect(response).toEqual({
      id: 't1',
      ok: false,
      errors: [{ path: '', message: NOT_AVAILABLE }],
    })
  })
})
