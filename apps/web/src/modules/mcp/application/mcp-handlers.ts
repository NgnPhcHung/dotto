import {
  ApplyOpsArgsSchema,
  type BridgeRequest,
  BridgeRequestSchema,
  type BridgeResponse,
  type OpError,
  RegionArgsSchema,
} from '@pixel-drawer/contract'
import type { EditorService } from '../../editor/editor.public.ts'

type Issue = { readonly path: ReadonlyArray<PropertyKey>; readonly message: string }
type BridgeRequestOptions = { readonly reveal?: boolean }

// A batch of 65k bad points must not become a reply bigger than the server's 2 MiB payload cap.
const MAX_ERRORS = 50
const INTERNAL_ERROR_MESSAGE = 'The editor could not run this tool.'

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

// -- Tools --

const runTool = (
  service: EditorService,
  request: BridgeRequest,
  options: BridgeRequestOptions | undefined,
): BridgeResponse => {
  const { id } = request

  switch (request.tool) {
    case 'get_document_info':
      return { id, ok: true, result: service.getDocumentInfo() }
    case 'get_region': {
      const args = RegionArgsSchema.safeParse(request.args)
      if (!args.success) return failure(id, toOpErrors(args.error.issues))
      const region = service.getRegion(args.data)

      return region.ok
        ? { id, ok: true, result: { rows: region.value } }
        : failure(id, [{ path: '', message: region.error }])
    }
    case 'apply_ops': {
      const args = ApplyOpsArgsSchema.safeParse(request.args)
      if (!args.success) return failure(id, toOpErrors(args.error.issues))
      const applied = service.applyOps(args.data.ops, 'ai', options)

      return applied.ok
        ? { id, ok: true, result: { applied: applied.applied } }
        : failure(id, applied.errors)
    }
  }
}

/** Runs one bridge request against the editor. Never throws: every failure is an `ok: false` reply. */
export const handleBridgeRequest = (
  service: EditorService,
  raw: unknown,
  options?: BridgeRequestOptions,
): BridgeResponse => {
  const request = BridgeRequestSchema.safeParse(raw)
  if (!request.success) return failure(readRequestId(raw), toOpErrors(request.error.issues))

  try {
    return runTool(service, request.data, options)
  } catch {
    // A bug in the editor must not leak its stack to the AI client; the reply stays generic.
    return failure(request.data.id, [{ path: '', message: INTERNAL_ERROR_MESSAGE }])
  }
}
