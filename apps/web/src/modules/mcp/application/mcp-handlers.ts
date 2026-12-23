import {
  AddLayerArgsSchema,
  type ApplyOpsArgs,
  ApplyOpsArgsSchema,
  type BridgeRequest,
  BridgeRequestSchema,
  type BridgeResponse,
  ColorArgsSchema,
  type DocumentInfo,
  type DrawMode,
  EmptyArgsSchema,
  type ExportPngArgs,
  ExportPngArgsSchema,
  type ExportPngResult,
  formatRoomCode,
  JoinSessionArgsSchema,
  LayerArgsSchema,
  LIMITS,
  MoveFrameArgsSchema,
  type MoveFrameToArgs,
  MoveFrameToArgsSchema,
  type MoveLayerArgs,
  MoveLayerArgsSchema,
  type NewDocumentArgs,
  NewDocumentArgsSchema,
  normalizeRoomCode,
  type OpError,
  OpenDocumentArgsSchema,
  PanViewArgsSchema,
  type RegionArgs,
  RegionArgsSchema,
  RenameLayerArgsSchema,
  type SessionInfo,
  SetActiveFrameArgsSchema,
  SetBrushSizeArgsSchema,
  SetFpsArgsSchema,
  SetLayerVisibleArgsSchema,
  SetOnionSkinArgsSchema,
  SetPlayingArgsSchema,
  SetToolArgsSchema,
  SetZoomArgsSchema,
  type ToolName,
} from '@dotto/contract'
import { toBase64 } from '../../../shared/base64.ts'
import { parseRgbHex } from '../../../shared/color-picker/hsv.ts'
import { downloadBlob } from '../../../shared/download.ts'
import type { Result } from '../../../shared/result.ts'
import { INVALID_ROOM_CODE_MESSAGE } from '../../collab/collab.public.ts'
import { exportDocumentFile, parseDocumentText } from '../../document/document.public.ts'
import { type EditorService, frameCount, LOCKED_MESSAGE } from '../../editor/editor.public.ts'
import { exportPngBytes, exportSpriteSheetBytes } from '../../export/export.public.ts'

/** The text of the confirm dialog in the tab; `action` labels the button that says yes. */
export type ConfirmRequest = {
  readonly title: string
  readonly message: string
  readonly note: string
  readonly action: string
}
/** How a confirm in the tab ended. */
export type ConfirmAnswer = 'ok' | 'cancel' | 'timeout' | 'timeout-hidden' | 'busy'
export type ConfirmAction = (request: ConfirmRequest) => Promise<ConfirmAnswer>
/** The canvas camera while it is on screen; the editor canvas fills it. */
export type ViewControls = {
  zoom(): number
  setZoom(zoom: number): void
  panBy(dx: number, dy: number): void
  reset(): void
}
/** Draw together as the tab offers it; built by the interface layer from the collab module. */
export type SessionControls = {
  info(): SessionInfo
  host(): Promise<Result<void>>
  join(code: string): Promise<Result<void>>
  end(): void
}
type BridgeRequestOptions = {
  readonly drawMode?: DrawMode
  readonly confirm?: ConfirmAction
  readonly view?: ViewControls | null
  readonly session?: SessionControls
}

type Issue = { readonly path: ReadonlyArray<PropertyKey>; readonly message: string }
type ArgsSchema<TArgs> = {
  safeParse(
    raw: unknown,
  ):
    | { success: true; data: TArgs }
    | { success: false; error: { readonly issues: ReadonlyArray<Issue> } }
}
/** A tool reply before the request id is added. */
type Outcome =
  | { readonly ok: true; readonly result: unknown }
  | { readonly ok: false; readonly errors: ReadonlyArray<OpError> }

// A batch of 65k bad points must not become a reply bigger than the server's 2 MiB payload cap.
const MAX_ERRORS = 50
const INTERNAL_ERROR_MESSAGE = 'The editor could not run this tool.'
// The server relays actions without input with no args; `{}` is accepted too.
const NO_ARGS = EmptyArgsSchema.optional()
const ADD_LAYER_ARGS = AddLayerArgsSchema.optional()
const EXPORT_PNG_ARGS = ExportPngArgsSchema.optional()
/**
 * In Realtime these wait for the hand, or they would show the finished picture while it still
 * draws. All of them run before the first await, as `animate` needs.
 */
const HAND_TOOLS: ReadonlySet<ToolName> = new Set([
  'apply_ops',
  'get_region',
  'add_layer',
  'delete_layer',
  'rename_layer',
  'move_layer',
  'set_layer_visible',
  'add_frame',
  'duplicate_frame',
  'delete_frame',
  'move_frame',
  'move_frame_to',
  'set_active_frame',
  'set_onion_skin',
  'undo',
  'redo',
])
const NO_VIEW_MESSAGE = 'The canvas is not on screen. Keep the Dotto tab open.'
const REFUSED_MESSAGES: Record<Exclude<ConfirmAnswer, 'ok'>, string> = {
  cancel: 'The user did not allow it. Nothing changed.',
  timeout: 'The user did not answer in time. Nothing changed.',
  'timeout-hidden':
    'The user did not answer in time because the Dotto tab was in the background. Nothing changed. Ask the user to open the Dotto tab, then try again.',
  busy: 'Another call is still waiting for the user to confirm. Nothing changed.',
}
const NO_SESSION_MESSAGE = 'Draw together is not available in this tab.'
const SESSION_RUNNING_MESSAGE = 'A session is already running.'
// The confirm may already have used 45 of the 50 s the server has left at pickup.
const HOST_WAIT_MS = 3_000
const START_SESSION_REQUEST: ConfirmRequest = {
  title: 'Draw together from AI',
  message: 'The AI wants to start a Draw together room.',
  note: 'Anyone with the room code can see and change this drawing. Undo history is cleared.',
  action: 'Start',
}
const TIMED_OUT = Symbol('timed out')
const CLEAR_PALETTE_REQUEST: ConfirmRequest = {
  title: 'Clear palette from AI',
  message: 'The AI wants to remove every colour from the palette.',
  note: 'Your drawing is not changed.',
  action: 'Clear',
}

// -- Response helpers --

const failure = (id: string, errors: ReadonlyArray<OpError>): BridgeResponse => ({
  id,
  ok: false,
  errors: errors.slice(0, MAX_ERRORS),
})

// Same `ops[0].layer` format as the service errors, so the AI sees one path style.
const formatPath = (path: ReadonlyArray<PropertyKey>): string =>
  path.reduce<string>((text, key) => {
    if (typeof key === 'number') return `${text}[${key}]`

    return text === '' ? String(key) : `${text}.${String(key)}`
  }, '')

const toOpErrors = (issues: ReadonlyArray<Issue>): Array<OpError> =>
  issues.map((issue) => ({ path: formatPath(issue.path), message: issue.message }))

const readRequestId = (raw: unknown): string => {
  if (typeof raw !== 'object' || raw === null || !('id' in raw)) return ''

  return typeof raw.id === 'string' && raw.id.length <= 64 ? raw.id : ''
}

const succeeded = (result: unknown): Outcome => ({ ok: true, result })

const refused = (message: string, path = ''): Outcome => ({
  ok: false,
  errors: [{ path, message }],
})

const fromResult = (result: Result<void>): Outcome =>
  result.ok ? succeeded(null) : refused(result.error)

const withArgs = <TArgs>(
  schema: ArgsSchema<TArgs>,
  raw: unknown,
  run: (args: TArgs) => Outcome | Promise<Outcome>,
): Outcome | Promise<Outcome> => {
  const args = schema.safeParse(raw)

  return args.success ? run(args.data) : { ok: false, errors: toOpErrors(args.error.issues) }
}

// -- Frames --

// The schema caps `frame` at maxFrames; only the editor knows how many frames this drawing has.
const findMissingFrame = (
  service: EditorService,
  frame: number,
  path = 'frame',
): Outcome | undefined => {
  const { frames } = service.getDocumentInfo()

  if (frame <= frames) return undefined

  return refused(
    `frame ${frame} does not exist: the drawing has ${frames} ${frames === 1 ? 'frame' : 'frames'}`,
    path,
  )
}

/**
 * Switches to the 1-based `frame`, runs, and stays there. A failed run switches back, so it
 * changes nothing. A switch closes an open user stroke on the old frame (setActiveFrame), so
 * the rest of that drag never paints on a frame the user no longer sees.
 */
const runOnFrame = (
  service: EditorService,
  frame: number | undefined,
  run: () => Outcome,
): Outcome => {
  if (frame === undefined) return run()

  const missing = findMissingFrame(service, frame)

  if (missing) return missing

  const previous = service.getSnapshot().activeFrame
  service.setActiveFrame(frame - 1)
  const outcome = run()

  if (!outcome.ok) service.setActiveFrame(previous)

  return outcome
}

// Like the timeline buttons: a frame edit stops playback, also when it is refused.
const editFrames = (service: EditorService, edit: () => Result<void>): Outcome => {
  service.setPlaying(false)

  return fromResult(edit())
}

// -- Tools --

const readRegion = (service: EditorService, args: RegionArgs): Outcome =>
  runOnFrame(service, args.frame, () => {
    const region = service.getRegion(args)

    return region.ok ? succeeded({ rows: region.value }) : refused(region.error)
  })

const drawOps = (service: EditorService, args: ApplyOpsArgs): Outcome =>
  runOnFrame(service, args.frame, () => {
    const applied = service.applyOps(args.ops, 'ai')

    return applied.ok
      ? succeeded({ applied: applied.applied })
      : { ok: false, errors: applied.errors }
  })

// Some editor methods do nothing during a session lock; the AI gets the lock message instead.
const refuseWhenLocked = (service: EditorService): Outcome | undefined =>
  service.getSnapshot().sessionLocked ? refused(LOCKED_MESSAGE) : undefined

/**
 * Runs only after the user said yes in the tab. A locked editor would refuse anyway, so the
 * lock message comes first and the user is never asked for nothing.
 */
const askFirst = async (
  service: EditorService,
  options: BridgeRequestOptions | undefined,
  request: ConfirmRequest,
  run: () => Outcome | Promise<Outcome>,
): Promise<Outcome> => {
  const locked = refuseWhenLocked(service)

  if (locked) return locked

  const answer = (await options?.confirm?.(request)) ?? 'cancel'

  if (answer !== 'ok') return refused(REFUSED_MESSAGES[answer])

  // A shared session can start while the dialog is open.
  return refuseWhenLocked(service) ?? run()
}

// The drawing and its undo history are replaced only after the user said yes in the tab.
const createDocument = (
  service: EditorService,
  size: NewDocumentArgs,
  options: BridgeRequestOptions | undefined,
): Promise<Outcome> =>
  askFirst(
    service,
    options,
    {
      title: 'New drawing from AI',
      message: `The AI wants to start a new drawing of ${size.width} × ${size.height} pixels.`,
      note: 'The current drawing will be replaced. Autosave keeps only one drawing.',
      action: 'Replace',
    },
    () => fromResult(service.newDocument(size.width, size.height)),
  )

const clearPalette = (
  service: EditorService,
  options: BridgeRequestOptions | undefined,
): Promise<Outcome> =>
  askFirst(service, options, CLEAR_PALETTE_REQUEST, () => {
    service.clearPalette()

    return succeeded(null)
  })

// The editor ignores a color that is not in the palette; the AI is told instead.
const removePaletteColor = (service: EditorService, color: string): Outcome => {
  const locked = refuseWhenLocked(service)

  if (locked) return locked

  const before = service.getSnapshot().document.palette.length
  service.removePaletteColor(color)
  const isRemoved = service.getSnapshot().document.palette.length < before

  return isRemoved ? succeeded(null) : refused(`${color} is not in the palette`, 'color')
}

const addLayer = (service: EditorService, name: string | undefined): Outcome => {
  const added = service.addLayer(name)

  return added.ok ? succeeded({ layerId: added.value }) : refused(added.error)
}

// Up is toward the top of the layers panel: index + 1, like the Move layer up button.
const moveLayer = (service: EditorService, { layer, direction }: MoveLayerArgs): Outcome => {
  const locked = refuseWhenLocked(service)

  if (locked) return locked

  const { layers } = service.getSnapshot().document
  const index = layers.findIndex((candidate) => candidate.id === layer)
  const isUp = direction === 'up'
  const isAtEdge = index >= 0 && index === (isUp ? layers.length - 1 : 0)

  if (isAtEdge) return refused(`the layer is already at the ${isUp ? 'top' : 'bottom'}`)

  return fromResult(service.moveLayer(layer, isUp ? index + 1 : index - 1))
}

const undo = (service: EditorService): Outcome => {
  const undone = service.undo()
  const { canUndo, canRedo } = service.getSnapshot()

  return succeeded({ undone, canUndo, canRedo })
}

const redo = (service: EditorService): Outcome => {
  const redone = service.redo()
  const { canUndo, canRedo } = service.getSnapshot()

  return succeeded({ redone, canUndo, canRedo })
}

const moveFrameTo = (service: EditorService, { from, to }: MoveFrameToArgs): Outcome => {
  const missing = findMissingFrame(service, from, 'from') ?? findMissingFrame(service, to, 'to')

  if (missing) return missing

  return editFrames(service, () => {
    const moved = service.moveFrameTo(from - 1, to - 1)
    // The service does nothing when from equals to, but the tool promises the frame becomes active.
    if (moved.ok) service.setActiveFrame(to - 1)

    return moved
  })
}

const selectFrame = (service: EditorService, frame: number): Outcome => {
  const missing = findMissingFrame(service, frame)

  if (missing) return missing

  service.setActiveFrame(frame - 1)

  return succeeded(null)
}

// -- View --

// No canvas means nothing would move; the AI must hear that instead of a silent success.
const withView = (
  view: ViewControls | null | undefined,
  run: (view: ViewControls) => Outcome,
): Outcome => (view ? run(view) : refused(NO_VIEW_MESSAGE))

const readDocumentInfo = (
  service: EditorService,
  options: BridgeRequestOptions | undefined,
): DocumentInfo => ({
  ...service.getDocumentInfo(),
  drawMode: options?.drawMode ?? 'blast',
  ...(options?.view ? { zoom: options.view.zoom() } : {}),
  ...(options?.session ? { session: options.session.info() } : {}),
})

// -- Files --

const saveDocument = async (service: EditorService): Promise<Outcome> => {
  service.placeMove()

  return succeeded(await exportDocumentFile(service.getSnapshot().document))
}

// A file that is not a drawing is refused before the user is asked about it.
const openDocument = async (
  service: EditorService,
  text: string,
  options: BridgeRequestOptions | undefined,
): Promise<Outcome> => {
  const locked = refuseWhenLocked(service)

  if (locked) return locked

  const parsed = await parseDocumentText(text)

  if (!parsed.ok) return refused(parsed.error)

  const doc = parsed.value
  const frames = frameCount(doc)

  return askFirst(
    service,
    options,
    {
      title: 'Open drawing from AI',
      message: `The AI wants to open a ${doc.width} × ${doc.height} drawing with ${frames} ${frames === 1 ? 'frame' : 'frames'}.`,
      note: 'The current drawing will be replaced. Autosave keeps only one drawing.',
      action: 'Open',
    },
    () => {
      service.openDocument(doc)

      return succeeded(null)
    },
  )
}

// -- Draw together --

const withSession = (
  options: BridgeRequestOptions | undefined,
  run: (session: SessionControls) => Outcome | Promise<Outcome>,
): Outcome | Promise<Outcome> =>
  options?.session ? run(options.session) : refused(NO_SESSION_MESSAGE)

// The room server may be slow or never answer; the AI still needs its reply inside the server's wait.
const withinHostWait = <TValue>(work: Promise<TValue>): Promise<TValue | typeof TIMED_OUT> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), HOST_WAIT_MS)
  })

  return Promise.race([work, timeout]).finally(() => clearTimeout(timer))
}

const startSession = (
  service: EditorService,
  session: SessionControls,
  options: BridgeRequestOptions | undefined,
): Outcome | Promise<Outcome> => {
  if (session.info().phase !== 'off') return refused(SESSION_RUNNING_MESSAGE)

  return askFirst(service, options, START_SESSION_REQUEST, async () => {
    const hosted = await withinHostWait(session.host())

    if (hosted !== TIMED_OUT && !hosted.ok) return refused(hosted.error)

    const info = session.info()
    const hasNoAnswer = info.roomCode === null && info.message === null

    return succeeded(
      hasNoAnswer ? { ...info, note: 'Call get_document_info to read the room code.' } : info,
    )
  })
}

// Joining waits up to 90 s for the host, past the server's 55 s confirm wait: only a quick error is told.
const joinSession = (
  service: EditorService,
  session: SessionControls,
  text: string,
  options: BridgeRequestOptions | undefined,
): Outcome | Promise<Outcome> => {
  if (session.info().phase !== 'off') return refused(SESSION_RUNNING_MESSAGE)

  // A code that cannot be a room is refused before the user is asked about it.
  const code = normalizeRoomCode(text)

  if (code === null) return refused(INVALID_ROOM_CODE_MESSAGE, 'code')

  return askFirst(
    service,
    options,
    {
      title: 'Join from AI',
      message: `The AI wants to join room ${formatRoomCode(code)}.`,
      note: "Your current drawing will be replaced by the host's drawing.",
      action: 'Join',
    },
    async () => {
      const joined = await withinHostWait(session.join(code))

      if (joined !== TIMED_OUT && !joined.ok) return refused(joined.error)

      return succeeded({
        phase: 'joining',
        note: 'Call get_document_info until session.phase is joined. If phase becomes off, the join failed.',
      })
    },
  )
}

const endSession = (session: SessionControls): Outcome => {
  if (session.info().phase === 'off') return refused('No session is running.')

  session.end()

  return succeeded({ phase: 'off' })
}

// -- Export --

// The PNG header (IHDR) holds the size, so the sheet layout is not computed twice.
const readPngSize = (png: Uint8Array): { width: number; height: number } => {
  const header = new DataView(png.buffer, png.byteOffset, png.byteLength)

  return { width: header.getUint32(16), height: header.getUint32(20) }
}

// A blocked download must not lose the image the AI asked for.
const tryDownload = (png: Uint8Array<ArrayBuffer>, filename: string): boolean => {
  try {
    downloadBlob(new Blob([png], { type: 'image/png' }), filename)

    return true
  } catch {
    return false
  }
}

const exportPng = async (service: EditorService, args: ExportPngArgs): Promise<Outcome> => {
  const isSheet = args.kind === 'sheet'

  if (isSheet && args.frame !== undefined) {
    return refused('frame is only for kind frame: a sheet has every frame', 'frame')
  }

  const missing = args.frame === undefined ? undefined : findMissingFrame(service, args.frame)

  if (missing) return missing

  // A floating move is shown on the canvas, so it lands before the read.
  service.placeMove()
  // Read before the first await, so a later edit cannot mix into this export.
  const { document, activeFrame } = service.getSnapshot()
  const scale = args.scale ?? 1
  const background =
    args.background === undefined || args.background === 'transparent'
      ? null
      : (parseRgbHex(args.background) ?? null)
  const encoded = isSheet
    ? await exportSpriteSheetBytes(document, scale, background)
    : await exportPngBytes(
        document,
        scale,
        args.frame === undefined ? activeFrame : args.frame - 1,
        background,
      )

  if (!encoded.ok) return refused(encoded.error)

  const png = encoded.value

  if (png.length > LIMITS.maxExportPngBytes) {
    return refused(
      `The PNG is ${png.length} bytes, over the ${LIMITS.maxExportPngBytes / 1_000_000} MB reply limit. Use a smaller scale.`,
    )
  }

  const result: ExportPngResult = {
    image: toBase64(png),
    mimeType: 'image/png',
    ...readPngSize(png),
    bytes: png.length,
    downloaded:
      args.download === true && tryDownload(png, isSheet ? 'sprite-sheet.png' : 'drawing.png'),
  }

  return succeeded(result)
}

const runTool = (
  service: EditorService,
  request: BridgeRequest,
  options: BridgeRequestOptions | undefined,
): Outcome | Promise<Outcome> => {
  const { args } = request

  switch (request.tool) {
    case 'get_document_info':
      return succeeded(readDocumentInfo(service, options))
    case 'get_region':
      return withArgs(RegionArgsSchema, args, (a) => readRegion(service, a))
    case 'apply_ops':
      return withArgs(ApplyOpsArgsSchema, args, (a) => drawOps(service, a))
    case 'new_document':
      return withArgs(NewDocumentArgsSchema, args, (a) => createDocument(service, a, options))
    case 'add_frame':
      return withArgs(NO_ARGS, args, () => editFrames(service, () => service.addFrame()))
    case 'duplicate_frame':
      return withArgs(NO_ARGS, args, () => editFrames(service, () => service.duplicateFrame()))
    case 'delete_frame':
      return withArgs(NO_ARGS, args, () => editFrames(service, () => service.deleteFrame()))
    case 'move_frame':
      return withArgs(MoveFrameArgsSchema, args, ({ direction }) =>
        editFrames(service, () => service.moveFrame(direction === 'left' ? -1 : 1)),
      )
    case 'set_active_frame':
      return withArgs(SetActiveFrameArgsSchema, args, ({ frame }) => selectFrame(service, frame))
    case 'set_fps':
      return withArgs(SetFpsArgsSchema, args, ({ fps }) => fromResult(service.setFps(fps)))
    case 'set_onion_skin':
      return withArgs(SetOnionSkinArgsSchema, args, ({ on }) => {
        service.setOnionSkin(on)

        return succeeded(null)
      })
    case 'set_playing':
      return withArgs(SetPlayingArgsSchema, args, ({ on }) => fromResult(service.setPlaying(on)))
    case 'add_layer':
      return withArgs(ADD_LAYER_ARGS, args, (a) => addLayer(service, a?.name))
    case 'delete_layer':
      return withArgs(LayerArgsSchema, args, ({ layer }) => fromResult(service.deleteLayer(layer)))
    case 'rename_layer':
      return withArgs(RenameLayerArgsSchema, args, ({ layer, name }) =>
        fromResult(service.renameLayer(layer, name)),
      )
    case 'move_layer':
      return withArgs(MoveLayerArgsSchema, args, (a) => moveLayer(service, a))
    case 'set_layer_visible':
      return withArgs(SetLayerVisibleArgsSchema, args, ({ layer, visible }) =>
        fromResult(service.setLayerVisible(layer, visible)),
      )
    case 'set_active_layer':
      return withArgs(LayerArgsSchema, args, ({ layer }) =>
        fromResult(service.setActiveLayer(layer)),
      )
    case 'undo':
      return withArgs(NO_ARGS, args, () => undo(service))
    case 'redo':
      return withArgs(NO_ARGS, args, () => redo(service))
    case 'add_palette_color':
      return withArgs(ColorArgsSchema, args, ({ color }) =>
        fromResult(service.addPaletteColor(color)),
      )
    case 'remove_palette_color':
      return withArgs(ColorArgsSchema, args, ({ color }) => removePaletteColor(service, color))
    case 'clear_palette':
      return withArgs(NO_ARGS, args, () => clearPalette(service, options))
    case 'set_tool':
      return withArgs(SetToolArgsSchema, args, ({ tool }) => {
        service.setActiveTool(tool)

        return succeeded(null)
      })
    case 'set_color':
      return withArgs(ColorArgsSchema, args, ({ color }) =>
        fromResult(service.setActiveColor(color)),
      )
    case 'set_brush_size':
      return withArgs(SetBrushSizeArgsSchema, args, ({ size }) => {
        service.setBrushSize(size)

        return succeeded(null)
      })
    case 'move_frame_to':
      return withArgs(MoveFrameToArgsSchema, args, (a) => moveFrameTo(service, a))
    case 'set_zoom':
      return withArgs(SetZoomArgsSchema, args, ({ zoom }) =>
        withView(options?.view, (view) => {
          view.setZoom(zoom)

          return succeeded({ zoom: view.zoom() })
        }),
      )
    case 'pan_view':
      return withArgs(PanViewArgsSchema, args, ({ dx, dy }) =>
        withView(options?.view, (view) => {
          view.panBy(dx, dy)

          return succeeded(null)
        }),
      )
    case 'reset_view':
      return withArgs(NO_ARGS, args, () =>
        withView(options?.view, (view) => {
          view.reset()

          return succeeded({ zoom: view.zoom() })
        }),
      )
    case 'export_png':
      return withArgs(EXPORT_PNG_ARGS, args, (a) => exportPng(service, a ?? {}))
    case 'save_document':
      return withArgs(NO_ARGS, args, () => saveDocument(service))
    case 'open_document':
      return withArgs(OpenDocumentArgsSchema, args, (a) =>
        openDocument(service, a.document, options),
      )
    case 'start_session':
      return withArgs(NO_ARGS, args, () =>
        withSession(options, (session) => startSession(service, session, options)),
      )
    case 'join_session':
      return withArgs(JoinSessionArgsSchema, args, (a) =>
        withSession(options, (session) => joinSession(service, session, a.code, options)),
      )
    case 'end_session':
      return withArgs(NO_ARGS, args, () => withSession(options, endSession))
  }
}

/**
 * Runs one bridge request against the editor. Never rejects: every failure is an `ok: false`
 * reply. The confirm tools wait for the user, start_session waits up to 3 s for the room code, and
 * export_png, save_document and open_document wait for the file encoder or parser; each reads what
 * it needs before it waits. Every other tool runs before the first await.
 */
export const handleBridgeRequest = async (
  service: EditorService,
  raw: unknown,
  options?: BridgeRequestOptions,
): Promise<BridgeResponse> => {
  const request = BridgeRequestSchema.safeParse(raw)
  if (!request.success) return failure(readRequestId(raw), toOpErrors(request.error.issues))
  const { id } = request.data

  try {
    const run = (): Outcome | Promise<Outcome> => runTool(service, request.data, options)
    const isByHand = options?.drawMode === 'realtime' && HAND_TOOLS.has(request.data.tool)
    const outcome = await (isByHand ? service.animate(run) : run())

    return outcome.ok ? { id, ok: true, result: outcome.result } : failure(id, outcome.errors)
  } catch {
    // A bug in the editor must not leak its stack to the AI client; the reply stays generic.
    return failure(id, [{ path: '', message: INTERNAL_ERROR_MESSAGE }])
  }
}
