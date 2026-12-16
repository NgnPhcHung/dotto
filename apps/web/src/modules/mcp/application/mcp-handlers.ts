import {
  type ApplyOpsArgs,
  ApplyOpsArgsSchema,
  type BridgeRequest,
  BridgeRequestSchema,
  type BridgeResponse,
  EmptyArgsSchema,
  MoveFrameArgsSchema,
  type NewDocumentArgs,
  NewDocumentArgsSchema,
  type OpError,
  type RegionArgs,
  RegionArgsSchema,
  SetActiveFrameArgsSchema,
  SetFpsArgsSchema,
  SetOnionSkinArgsSchema,
  SetPlayingArgsSchema,
} from '@dotto/contract'
import type { Result } from '../../../shared/result.ts'
import type { EditorService } from '../../editor/editor.public.ts'

/** How the new_document confirm in the tab ended. */
export type NewDocumentAnswer = 'replace' | 'cancel' | 'timeout' | 'busy'
export type ConfirmNewDocument = (size: NewDocumentArgs) => Promise<NewDocumentAnswer>
type BridgeRequestOptions = {
  readonly reveal?: boolean
  readonly confirmNewDocument?: ConfirmNewDocument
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
// The server relays frame actions with no args; `{}` is accepted too.
const NO_ARGS = EmptyArgsSchema.optional()
const REFUSED_MESSAGES: Record<Exclude<NewDocumentAnswer, 'replace'>, string> = {
  cancel: 'The user did not allow the new drawing. Nothing changed.',
  timeout: 'The user did not answer in time. Nothing changed.',
  busy: 'Another new_document call is still waiting for the user. Nothing changed.',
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
const findMissingFrame = (service: EditorService, frame: number): Outcome | undefined => {
  const { frames } = service.getDocumentInfo()

  if (frame <= frames) return undefined

  return refused(
    `frame ${frame} does not exist: the drawing has ${frames} ${frames === 1 ? 'frame' : 'frames'}`,
    'frame',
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

const drawOps = (
  service: EditorService,
  args: ApplyOpsArgs,
  options: BridgeRequestOptions | undefined,
): Outcome =>
  runOnFrame(service, args.frame, () => {
    const applied = service.applyOps(args.ops, 'ai', options)

    return applied.ok
      ? succeeded({ applied: applied.applied })
      : { ok: false, errors: applied.errors }
  })

// The drawing and its undo history are replaced only after the user said yes in the tab.
const createDocument = async (
  service: EditorService,
  size: NewDocumentArgs,
  confirm: ConfirmNewDocument | undefined,
): Promise<Outcome> => {
  // A locked editor refuses anyway, so skip the useless prompt and return its refusal.
  if (service.getSnapshot().sessionLocked) {
    return fromResult(service.newDocument(size.width, size.height))
  }

  const answer = (await confirm?.(size)) ?? 'cancel'

  if (answer !== 'replace') return refused(REFUSED_MESSAGES[answer])

  return fromResult(service.newDocument(size.width, size.height))
}

const selectFrame = (service: EditorService, frame: number): Outcome => {
  const missing = findMissingFrame(service, frame)

  if (missing) return missing

  service.setActiveFrame(frame - 1)

  return succeeded(null)
}

const runTool = (
  service: EditorService,
  request: BridgeRequest,
  options: BridgeRequestOptions | undefined,
): Outcome | Promise<Outcome> => {
  const { args } = request

  switch (request.tool) {
    case 'get_document_info':
      return succeeded(service.getDocumentInfo())
    case 'get_region':
      return withArgs(RegionArgsSchema, args, (a) => readRegion(service, a))
    case 'apply_ops':
      return withArgs(ApplyOpsArgsSchema, args, (a) => drawOps(service, a, options))
    case 'new_document':
      return withArgs(NewDocumentArgsSchema, args, (a) =>
        createDocument(service, a, options?.confirmNewDocument),
      )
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
  }
}

/**
 * Runs one bridge request against the editor. Never rejects: every failure is an `ok: false`
 * reply. Only new_document waits (for the user); every other tool runs before the first await.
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
    const outcome = await runTool(service, request.data, options)

    return outcome.ok ? { id, ok: true, result: outcome.result } : failure(id, outcome.errors)
  } catch {
    // A bug in the editor must not leak its stack to the AI client; the reply stays generic.
    return failure(id, [{ path: '', message: INTERNAL_ERROR_MESSAGE }])
  }
}
