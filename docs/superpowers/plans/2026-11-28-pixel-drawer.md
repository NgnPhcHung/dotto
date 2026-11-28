# Pixel Drawer v1 Implementation Plan

> **For agentic workers:** executed by the project `supervisor` skill (`.claude/skills/supervisor/SKILL.md`). One worker per sub-task. Workers run **no git command of any kind**; the supervisor owns git. Steps use checkbox (`- [ ]`) syntax.

**Goal:** A free browser pixel art editor (≤ 256², ≤ 8 layers, PNG + JSON export) that an AI client can draw in live through a local MCP companion.

**Architecture:** pnpm workspace. `apps/web` is a React 19 + Vite SPA with a pure TS domain core and one write path (`EditorService`). `packages/contract` holds the zod schemas shared by the web app and `packages/mcp-server`, a stdio MCP server that relays tool calls to the open tab over `ws://127.0.0.1:7357`.

**Tech Stack:** TypeScript (strict), React 19, Vite, Vitest (+ jsdom, Testing Library, vitest-canvas-mock, fake-indexeddb), zod 4, `@modelcontextprotocol/sdk`, `ws`, `tsx`, Biome, dependency-cruiser, husky, Lighthouse CI, GitHub Actions, SonarQube Cloud, Vercel.

**Spec:** `docs/superpowers/specs/2026-11-28-pixel-drawer-design.md` (read it with this plan).

## Global Constraints

- Node 24, pnpm 10. Only **T1.1** may change any `package.json` or `pnpm-lock.yaml`. A worker that needs a new dependency stops and reports it.
- TypeScript strict, `noUncheckedIndexedAccess: true`. No `any`, no `as Type` assertions (only `as const`). Types are declared with `type`, not `interface`.
- Biome formatting: single quotes, no semicolons, 2-space indent, line width 100.
- File names: `<name>.<role>.ts` for use cases/adapters/tools (`fill.tool.ts`); React components `PascalCase.tsx`. Tests sit beside the code as `*.test.ts(x)`.
- `domain/` folders: no DOM, no React, no zod at runtime (type-only imports from `@pixel-drawer/contract` are allowed). They are checked by `tsconfig.domain.json` (no DOM lib) and dependency-cruiser.
- Modules import each other only through `<module>.public.ts`.
- Limits (from `packages/contract` `LIMITS`): side 1–256, layers 1–8, palette ≤ 256, ops ≤ 1,000, points per batch ≤ 65,536, region side ≤ 64, file ≤ 10,000,000 bytes, history ≤ 64 MiB, PNG scale 1–16 with `side × scale ≤ 4096`.
- Pixel value `Rgba` = packed uint32 `0xRRGGBBAA` (`(r << 24 | g << 16 | b << 8 | a) >>> 0`). Transparent = `0`. Hex output is always lowercase `#rrggbbaa`.
- Comments: only the why. `// -- Section --` dividers. `// TODO(TICKET-123):` format only.
- Vitest: default environment `node`. Files that need the DOM start with `// @vitest-environment jsdom`.
- Every task verifies with: `pnpm lint && pnpm typecheck && pnpm test` (root), plus the task's own command.

## Review Focus

1. A pointer stroke that leaves the canvas: outside points are clipped, nothing throws, and the stroke is still one undo step → test in **T5.2**.
2. Deleting the only layer, or adding a 9th: refused with a message, state unchanged → test in **T5.1**.
3. Importing a corrupt, newer-version, or oversized file: a clear error, and the current document and history stay unchanged → tests in **T6.1** and **T6.2**.
4. An AI batch with an unknown layer id or an out-of-bounds point: the whole batch is rejected with `ops[i]` paths, and pixels are unchanged → test in **T5.1**.
5. An AI batch that arrives in the middle of a user stroke: both become separate undo entries, and undoing both restores the original pixels → test in **T5.2**.

## Deviation from the design doc (supervisor call)

- `openDocument` (import / autosave restore) and `newDocument` **reset** the history instead of adding one undo entry. Undoing a full document swap (with a size change) adds a lot of code for little value.
- The Renderer is not called by `EditorService`. The canvas view subscribes to the service and renders from the state (`revision`, `dirty`). This keeps the service free of view timing.

---

## Topic: Foundation

### Task T0.1: Loopback WebSocket check (research spike, no code)

**Output:** a short note to the supervisor. Can an `https://` page open `ws://127.0.0.1:<port>` in current Chrome, Edge, and Firefox? Which prompts or flags apply (Chrome/Edge Local Network Access)? Sources must be given. This feeds the help text in T11.2.

### Task T1.1: Workspace scaffold

**Files (station):** `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `.npmrc`, `.nvmrc`, `.gitignore`, `biome.json`, `tsconfig.base.json`, `.dependency-cruiser.cjs`, `apps/web/{package.json,tsconfig.json,tsconfig.domain.json,vite.config.ts,vitest.config.ts,index.html,src/main.tsx,src/App.tsx,src/App.test.tsx,src/vite-env.d.ts}`, `packages/contract/{package.json,tsconfig.json,src/index.ts,src/index.test.ts}`, `packages/mcp-server/{package.json,tsconfig.json,src/index.ts,src/index.test.ts}`

**Dependencies to install (all of v1, so no later task touches a lockfile):**
- root dev: `typescript`, `@biomejs/biome`, `dependency-cruiser`, `husky`, `@lhci/cli`, `vitest`
- `apps/web`: `react`, `react-dom`, `@pixel-drawer/contract` (workspace); dev: `vite`, `@vitejs/plugin-react`, `@types/react`, `@types/react-dom`, `jsdom`, `@testing-library/react`, `@testing-library/user-event`, `vitest-canvas-mock`, `fake-indexeddb`
- `packages/contract`: `zod` (v4)
- `packages/mcp-server`: `@modelcontextprotocol/sdk`, `ws`, `zod`, `@pixel-drawer/contract` (workspace); dev: `@types/ws`, `@types/node`, `tsx`

**Produces:**
- Root scripts: `lint` (`biome check .`), `format` (`biome check --write .`), `typecheck` (`pnpm -r typecheck`), `test` (`pnpm -r test`), `build` (`pnpm -r build`), `depcruise` (`depcruise apps/web/src packages --config .dependency-cruiser.cjs`), `prepare` (`husky`).
- Package names: `web` (`apps/web`), `@pixel-drawer/contract`, `@pixel-drawer/mcp-server`. Each package has `typecheck` (`tsc --noEmit`; web runs it for both `tsconfig.json` and `tsconfig.domain.json`) and `test` (`vitest run`).
- `@pixel-drawer/contract` exports its TypeScript source (`"exports": { ".": "./src/index.ts" }`). No build step.
- `mcp-server` `start` script: `tsx src/index.ts`.
- `tsconfig.domain.json` includes `src/modules/*/domain/**/*.ts` and `src/shared/**/*.ts`, with `"lib": ["ES2023"]` (no DOM).
- dependency-cruiser rules: (1) `domain` may import only `domain`, `src/shared`, and type-only `@pixel-drawer/contract`; (2) `application` must not import `infrastructure` or `interface`; (3) a file in `src/modules/<a>/` must not import `src/modules/<b>/` other than `<b>.public.ts`; (4) no circular imports.
- `.gitignore`: `node_modules`, `dist`, `coverage`, `.lighthouseci`, `.vercel`, `.claude/settings.local.json`, `.env*`, `graphify-out`.

- [ ] Write the smoke tests: `App.test.tsx` (jsdom) renders a heading with text `Pixel Drawer`. `contract/src/index.test.ts` asserts `VERSION === 1`. `mcp-server/src/index.test.ts` imports the package entry helper `serverName` and asserts it equals `'pixel-drawer'`.
- [ ] Run `pnpm test` → FAIL (nothing is implemented).
- [ ] Implement the minimum to pass: `export const VERSION = 1` in contract, `export const serverName = 'pixel-drawer'` in mcp-server, `App` with an `<h1>`.
- [ ] Verify: `pnpm install && pnpm lint && pnpm typecheck && pnpm test && pnpm build && pnpm depcruise` → all exit 0. Put a temporary `document` usage in a domain file: `pnpm --filter web typecheck` fails. Remove it again.

### Task T2.1: Contract schemas

**Files:** `packages/contract/src/{index.ts,limits.ts,document.schema.ts,op.schema.ts,bridge.schema.ts,*.test.ts}`
**Consumes:** T1.1 workspace.
**Produces** (all exported from `src/index.ts`):
- `LIMITS` (values in Global Constraints) and `VERSION = 1`.
- `HexSchema` (`/^#[0-9a-f]{6}([0-9a-f]{2})?$/i`), `LayerIdSchema` (`/^[a-z0-9]{1,12}$/`), `PointSchema` `{ x, y }` (ints 0–255).
- `OpSchema`: a discriminated union on `op`: `pixels{layer,color,points[1..65536]}`, `line{layer,color,from,to}`, `rect{layer,color,from,to,filled}`, `fill{layer,color,at}`. All objects are strict.
- `ApplyOpsArgsSchema` `{ ops: Op[1..1000] }`, refined so the total `points` across `pixels` ops is ≤ 65,536.
- `RegionArgsSchema` `{ layer, x, y, w: 1..64, h: 1..64 }`.
- `DocumentV1Schema` (shape in the design doc), refined so layer ids are unique.
- `TOOL_NAMES = ['get_document_info', 'get_region', 'apply_ops'] as const`, `ToolName`.
- `BridgeRequestSchema` `{ id: string ≤ 64, tool: enum TOOL_NAMES, args: unknown }`, `BridgeResponseSchema` = `{ id, ok: true, result: unknown } | { id, ok: false, errors: { path: string, message: string }[] }`.
- `BRIDGE_CLOSE_REPLACED = 4001`, `DEFAULT_BRIDGE_PORT = 7357`.
- `toolDefinitions(): { name: ToolName, description: string, inputSchema: object }[]`. The `inputSchema` comes from `z.toJSONSchema` (`get_document_info` gets `{ type: 'object', properties: {} }`).
- Types: `Hex`, `Point`, `Op`, `ApplyOpsArgs`, `RegionArgs`, `DocumentV1`, `BridgeRequest`, `BridgeResponse`, `OpError = { path: string; message: string }`, `DocumentInfo = { width, height, modifiedAt, palette: string[], layers: { id, name, visible }[] }`.

- [ ] Tests (`document.schema.test.ts`, `op.schema.test.ts`, `bridge.schema.test.ts`): accepts the design-doc example; rejects an unknown key, `__proto__` as a key, 9 layers, width 257, duplicate layer ids, `#ggg000`, a `rect` without `filled`, 1,001 ops, two `pixels` ops with 40,000 points each, a region with `w: 65`; `toolDefinitions()` returns 3 names, in `TOOL_NAMES` order, each with `inputSchema.type === 'object'`.
- [ ] Run → FAIL. Implement. Run `pnpm --filter @pixel-drawer/contract test` → PASS.

---

## Topic: Core

### Task T3.1: Color, layer, patch

**Files:** `apps/web/src/modules/editor/domain/{color.ts,layer.ts,patch.ts,geometry.ts}` + tests, `apps/web/src/shared/result.ts`, `apps/web/src/modules/editor/editor.public.ts` (domain exports only for now)
**Produces:**
- `shared/result.ts`: `type Result<T> = { ok: true; value: T } | { ok: false; error: string }`, `ok(value)`, `err(error)`.
- `geometry.ts`: `type Point = { x: number; y: number }`, `type Rect = { x: number; y: number; w: number; h: number }`, `inBounds(width, height, p): boolean`, `unionRect(a, b): Rect`.
- `color.ts`: `type Rgba = number`, `TRANSPARENT = 0`, `parseHex(hex: string): Rgba` (`#rrggbb` → alpha `ff`), `toHex(c: Rgba): string` (lowercase `#rrggbbaa`), `unpack(c): [r, g, b, a]`.
- `layer.ts`: `type Layer = { readonly id: string; readonly name: string; readonly visible: boolean; readonly pixels: Uint8ClampedArray }` (straight RGBA, `width*height*4`), `type EditorDocument = { readonly width; readonly height; readonly layers: readonly Layer[]; readonly palette: readonly string[]; readonly modifiedAt: string }`, `createLayer(id, name, width, height): Layer`, `readPixel(layer, width, x, y): Rgba`.
- `patch.ts`: `type Patch = { readonly layerId: string; readonly indices: Uint32Array; readonly before: Uint32Array; readonly after: Uint32Array }` (pixel indices, not bytes), `createPatchBuilder(layer, width, height): { set(x, y, c: Rgba): void; build(): Patch }` (ignores out-of-bounds points, keeps the first `before` and the last `after` per index, drops unchanged pixels), `applyPatch(layer, patch, direction: 'forward' | 'backward'): void` (the only function that mutates `pixels`), `mergePatches(a, b): Patch` (same layer), `patchBounds(patch, width): Rect | undefined`.

- [ ] Tests: `parseHex('#FEABC5') === 0xfeabc5ff`; `toHex(0xfeabc580) === '#feabc580'`; the builder skips `(-1, 0)` and `(width, 0)`; setting the same pixel twice keeps the first `before`; forward then backward restores the exact bytes; merge of overlapping patches keeps `a.before` and `b.after`; `patchBounds` of points (1,1),(3,2) is `{x:1,y:1,w:3,h:2}`.
- [ ] FAIL → implement → `pnpm --filter web test -- domain` PASS.

### Task T3.2: Composite

**Files:** `apps/web/src/modules/editor/domain/composite.ts` + test
**Consumes:** T3.1. **Produces:** `compositeLayers(doc: EditorDocument, rect?: Rect): Uint8ClampedArray`. The output is `rect`-sized (default: the full doc). Visible layers only, bottom (`layers[0]`) to top, source-over with straight alpha: `outA = sa + da(1 − sa)`, `outC = (sc·sa + dc·da(1 − sa)) / outA`, rounded. `outA = 0` gives `0,0,0,0`.
- [ ] Tests: an opaque top pixel covers the one below; a hidden layer is ignored; `#ff000080` over opaque `#0000ff` → `[128, 0, 127, 255]`; a rect `{x:1,y:0,w:1,h:1}` returns 4 bytes for that pixel.

### Task T3.3: History

**Files:** `apps/web/src/modules/editor/domain/history.ts` + test
**Consumes:** T3.1. **Produces:**
- `type LayersSnapshot = { readonly layers: readonly Layer[]; readonly activeLayerId: string }`
- `type HistoryEntry = { kind: 'pixels'; label: string; patches: readonly Patch[] } | { kind: 'layers'; label: string; before: LayersSnapshot; after: LayersSnapshot }`
- `createHistory(maxBytes = 64 * 1024 * 1024): History` with `push(entry)` (clears redo), `undo(): HistoryEntry | undefined`, `redo(): HistoryEntry | undefined`, `canUndo(): boolean`, `canRedo(): boolean`, `clear()`. Entry size = `indices.byteLength * 3` per patch; a `layers` entry = the pixel bytes of layers in `before` that are not in `after`. The oldest entries drop first when over the cap.
- [ ] Tests: push/undo/redo order; push after undo clears redo; with `maxBytes` = 2 small entries, a 3rd push drops the oldest.

### Task T4.1: Drawing tools

**Files:** `apps/web/src/modules/editor/domain/tools/{pencil,line,rect,fill}.tool.ts` + tests
**Consumes:** T3.1. **Produces** (each returns a `Patch`, never mutates the layer, clips out-of-bounds pixels):
- `pencilTool(layer, width, height, args: { color: Rgba; points: readonly Point[] }): Patch`
- `linePoints(from: Point, to: Point): Point[]` (Bresenham; sort the endpoints first by `(y, x)` so a→b equals b→a; endpoints included)
- `lineTool(layer, width, height, args: { color; from; to }): Patch`
- `rectTool(layer, width, height, args: { color; from; to; filled: boolean }): Patch` (corners in any order; hollow = 1 px border)
- `fillTool(layer, width, height, args: { color; at: Point }): Patch` (4-connected, exact RGBA match, iterative stack; same color → empty patch)
- [ ] Golden tests: `linePoints({0,0},{3,1})` equals the exact list `[(0,0),(1,0),(2,1),(3,1)]` and equals the reversed call; hollow rect (1,1)-(3,3) sets 8 pixels; filled sets 9; a fill inside a closed 5×5 border fills exactly 9 inner pixels; a fill on a full 256×256 empty layer finishes without a stack overflow.

### Task T5.1: EditorService core

**Files:** `apps/web/src/modules/editor/application/{editor.service.ts,editor.ports.ts,editor.service.test.ts}`, `apps/web/src/modules/editor/editor.public.ts` (add exports)
**Consumes:** T3.1–T4.1, contract types. **Worker:** `senior-developer`.
**Produces:**
- `editor.ports.ts`: `type DocumentStore = { save(doc: EditorDocument): Promise<void>; load(): Promise<StoreLoadResult> }`, `type StoreLoadResult = { status: 'empty' } | { status: 'ok'; document: EditorDocument } | { status: 'corrupt'; message: string }`, `type Renderer = { render(doc: EditorDocument, dirty: Rect | 'all'): void }`.
- `type Tool = 'pencil' | 'eraser' | 'line' | 'rect' | 'fill' | 'picker'`
- `type EditorState = { readonly document: EditorDocument; readonly activeLayerId: string; readonly activeColor: string; readonly activeTool: Tool; readonly canUndo: boolean; readonly canRedo: boolean; readonly revision: number; readonly dirty: Rect | 'all'; readonly saveError: boolean }`
- `type EditorDeps = { now(): Date; newId(): string; store?: DocumentStore; setTimer(fn: () => void, ms: number): unknown; clearTimer(handle: unknown): void }`
- `createEditorService(deps: EditorDeps, init?: { width: number; height: number }): EditorService` (default 32×32, one layer `Layer 1`, color `#000000ff`, tool `pencil`) with:
  - `subscribe(listener): () => void`, `getSnapshot(): EditorState` (a new object only when the state changes)
  - `applyOps(ops: readonly Op[], source: 'user' | 'ai'): { ok: true; applied: number } | { ok: false; errors: OpError[] }`. Checks every op first (layer exists, every point/corner in bounds). Any error → nothing is applied. Otherwise it builds one patch per layer and pushes one `pixels` entry (label `AI · n ops` or `Draw`).
  - `addLayer(name?): Result<string>` (max 8; new layer above the active one, becomes active), `deleteLayer(id): Result<void>` (min 1), `renameLayer(id, name): Result<void>` (1–32 chars), `moveLayer(id, toIndex): Result<void>`. Each one pushes a `layers` entry.
  - `setLayerVisible(id, visible)`, `setActiveLayer(id)`, `setActiveColor(hex)`, `setActiveTool(tool)`, `addPaletteColor(hex)` (max 256, no duplicates), `removePaletteColor(hex)`. No history.
  - `undo(): boolean`, `redo(): boolean`
  - `newDocument(width, height): Result<void>` (1–256), `openDocument(doc): void`. Both reset the history.
  - `getDocumentInfo(): DocumentInfo`, `getRegion(args: RegionArgs): Result<string[][]>` (out of bounds or unknown layer → error)
  - Every change bumps `revision`, sets `dirty` (patch bounds, or `'all'` for layer/visibility/doc changes) and `modifiedAt = deps.now().toISOString()`.
- [ ] Tests: Review Focus 2 and 4; an AI batch of 3 ops is one undo step; undo of `deleteLayer` restores its pixels; `getRegion` returns lowercase `#rrggbbaa`; subscribers are called once per change; `getSnapshot()` is the same object between changes.

### Task T5.2: Strokes, picker, autosave

**Files:** `apps/web/src/modules/editor/application/{editor.service.ts,editor.stroke.test.ts,editor.autosave.test.ts}`
**Consumes:** T5.1 (same file, so it runs after T5.1). **Produces** (added to `EditorService`):
- `beginStroke(p: Point): void`, `strokeTo(p: Point): void`, `endStroke(): void`. Only for `pencil` (active color) and `eraser` (transparent). Uses `linePoints` between consecutive points and clips outside points. Pixels show at once (`dirty` per segment); `endStroke` pushes one `pixels` entry. `endStroke` without `beginStroke` does nothing.
- `pickColor(p: Point): void`: sets `activeColor` from the active layer's pixel.
- Autosave: when `deps.store` is set, every document change (re)starts a 1,000 ms timer that calls `store.save(document)`. A rejected save sets `saveError: true`; the next successful save clears it.
- [ ] Tests: Review Focus 1 and 5; a stroke of 3 points is one undo step; autosave is called once after 3 quick changes (fake timers); a failing store sets `saveError`.

---

## Topic: IO

### Task T6.1: Document mapper

**Files:** `apps/web/src/modules/document/application/{document.mapper.ts,document.mapper.test.ts}`, `apps/web/src/modules/document/document.public.ts`
**Consumes:** T2.1, T3.1. **Produces:**
- `toDocumentV1(doc: EditorDocument): Promise<DocumentV1>`. Layer `data` = base64 of `deflate-raw` (`CompressionStream`) of the RGBA bytes. base64 via chunked `btoa`/`atob` (no dependency).
- `fromDocumentV1(input: unknown): Promise<Result<EditorDocument>>`. First, a numeric `version > 1` → error `This file was made by a newer Pixel Drawer. Please update the app.`. Then `DocumentV1Schema.safeParse` → on failure, the first issue path + message. Then inflate each layer; a byte length other than `w*h*4` → error `Layer "<name>" has wrong pixel data.`.
- `parseDocumentText(text: string): Promise<Result<EditorDocument>>`. Text longer than `LIMITS.maxFileBytes` → error. `JSON.parse` failure → error `This file is not valid JSON.`.
- [ ] Tests: round trip of a 3-layer 16×16 doc keeps every byte; Review Focus 3 cases (version 2, broken JSON, wrong byte length, too long).

### Task T6.2: Import / export JSON

**Files:** `apps/web/src/shared/download.ts`, `apps/web/src/modules/document/application/{export-document.use-case.ts,import-document.use-case.ts,*.test.ts}`, `document.public.ts` (add exports)
**Consumes:** T6.1. **Produces:** `downloadBlob(blob: Blob, filename: string): void` (temporary `<a download>`, revoke the URL after the click), `exportDocumentFile(doc: EditorDocument): Promise<void>` (filename `drawing.pixel.json`), `importDocumentFile(file: File): Promise<Result<EditorDocument>>` (`file.size` check before reading, then `parseDocumentText`).
- [ ] Tests (jsdom): export calls `downloadBlob` with `application/json`; an oversized `File` is rejected without being read.

### Task T7.1: PNG encoder and export

**Files:** `apps/web/src/modules/export/{export.public.ts,png-encoder.ts,png-encoder.test.ts,export-png.use-case.ts,export-png.use-case.test.ts}`
**Consumes:** T3.2. **Produces:**
- `encodePng(rgba: Uint8ClampedArray, width: number, height: number): Promise<Uint8Array>`: signature, IHDR (8-bit, color type 6, no interlace), one IDAT (filter byte 0 per row, zlib via `CompressionStream('deflate')`), IEND, CRC32 from a table.
- `scalePixels(rgba, width, height, scale): Uint8ClampedArray` (nearest neighbour).
- `exportPngBytes(doc: EditorDocument, scale: number): Promise<Result<Uint8Array>>`. Scale must be an integer 1–16 with `max(width, height) × scale ≤ 4096`; it composites the full doc.
- [ ] Tests (node): the 2×2 golden image at scale 1 and 3 — check the signature, IHDR fields, the CRC of every chunk with `node:zlib` `crc32`, and that the inflated IDAT (`node:zlib` `inflateSync`) equals the expected filtered rows; scale 17 and 256 × 32 are rejected.

### Task T8.1: Camera and canvas renderer

**Files:** `apps/web/src/modules/editor/infrastructure/{camera.ts,camera.test.ts,canvas-renderer.adapter.ts,canvas-renderer.adapter.test.ts}`
**Consumes:** T3.2, T5.1 ports. **Produces:**
- `type Camera = { readonly zoom: number; readonly panX: number; readonly panY: number }` (zoom = CSS px per doc px; pan = CSS px offset of the doc origin), `MIN_ZOOM = 1`, `MAX_ZOOM = 64`, `fitCamera(docW, docH, viewW, viewH): Camera` (integer zoom, centered), `zoomAt(cam, sx, sy, factor): Camera` (the doc point under the cursor stays fixed; zoom is clamped), `panBy(cam, dx, dy): Camera`, `screenToDoc(cam, sx, sy): Point` (floor).
- `createCanvasRenderer(canvas: HTMLCanvasElement): CanvasRenderer` = `Renderer` + `setCamera(cam)`, `resize(cssW, cssH, dpr)`. It keeps a doc-sized offscreen canvas, updated with `putImageData(compositeLayers(doc, rect))` for the dirty rect. Each frame: clear, checkerboard under the doc area, `drawImage` with `imageSmoothingEnabled = false`, grid lines only when `zoom ≥ 8`.
- [ ] Tests: `zoomAt` keeps the doc point under the cursor; `screenToDoc` round trip; renderer (jsdom + `vitest-canvas-mock`): `putImageData` gets the dirty rect size; smoothing is off; no grid at zoom 4, grid at zoom 8.

### Task T8.2: IndexedDB autosave store

**Files:** `apps/web/src/modules/document/infrastructure/{indexeddb-store.adapter.ts,indexeddb-store.adapter.test.ts}`, `document.public.ts` (add export)
**Consumes:** T5.1 ports, T6.1 mapper. **Produces:** `createIndexedDbStore(dbName = 'pixel-drawer'): DocumentStore`. Object store `documents`, key `autosave`, value = JSON text of `toDocumentV1`. `load()`: no value → `empty`; `parseDocumentText` fails → copy the raw value to key `autosave-backup-<ISO time>`, delete `autosave`, return `corrupt` with the message.
- [ ] Tests (`fake-indexeddb/auto`): save then load round trip; a corrupt value returns `corrupt` and the backup key exists.

---

## Topic: AI

### Task T9.1: Web MCP handlers and WebSocket bridge

**Files:** `apps/web/src/modules/mcp/{mcp.public.ts,application/mcp-handlers.ts,application/mcp-handlers.test.ts,infrastructure/ws-bridge.adapter.ts,infrastructure/ws-bridge.adapter.test.ts}`, `apps/web/src/env.ts`
**Consumes:** T2.1, T5.1. **Produces:**
- `env.ts`: `env.mcpUrl` from `import.meta.env.VITE_MCP_URL`, default `ws://127.0.0.1:7357`, validated with zod (must start with `ws://127.0.0.1:` or `ws://localhost:`); invalid → throw at startup.
- `handleBridgeRequest(service: EditorService, raw: unknown): BridgeResponse`. Parses with `BridgeRequestSchema`, then the tool's args schema, then calls `getDocumentInfo` / `getRegion` / `applyOps(ops, 'ai')`. Every failure becomes `{ ok: false, errors }` (never throws).
- `type BridgeStatus = 'disconnected' | 'connecting' | 'connected' | 'replaced' | 'error'`; `createWsBridge(opts: { url: string; onMessage(raw: unknown): BridgeResponse; WebSocketImpl?: typeof WebSocket }): { connect(): void; disconnect(): void; getStatus(): BridgeStatus; subscribe(fn): () => void }`. Close code 4001 → `replaced`; a non-JSON message is ignored.
- [ ] Tests: unknown tool → error; bad args → error with a path; `apply_ops` happy path changes pixels; bridge status flow with a fake WebSocket class (open → connected, close 4001 → replaced).

### Task T9.2: MCP companion server

**Files:** `packages/mcp-server/src/{index.ts,env.ts,bridge.ts,tools.ts,*.test.ts}`
**Consumes:** T2.1. **Worker:** `senior-developer` (security boundary).
**Produces:**
- `env.ts`: `PIXEL_DRAWER_PORT` (int 1024–65535, default 7357), `PIXEL_DRAWER_ORIGINS` (comma list, default `http://localhost:5173,http://localhost:4173`), parsed with zod at startup; invalid → print to stderr and exit 1.
- `bridge.ts`: `createBridge(opts: { port: number; allowedOrigins: readonly string[]; timeoutMs?: number; maxPayload?: number }): Promise<Bridge>` with `port` (actual port, port 0 allowed for tests), `call(tool: ToolName, args: unknown): Promise<BridgeResponse>`, `close(): Promise<void>`. It binds `127.0.0.1`. The upgrade is refused (HTTP 403) unless `Origin` is in the allowlist **and** `Host` is `127.0.0.1:<port>` or `localhost:<port>`. `maxPayload` default 2 MiB. A new tab closes the old one with 4001. With no tab, `call` resolves to `{ ok: false, errors: [{ path: '', message: 'No editor tab is connected. Open Pixel Drawer and click "Connect AI".' }] }`. `timeoutMs` default 10,000 → a timeout error.
- `tools.ts` + `index.ts`: the low-level MCP `Server` with `StdioServerTransport`. `ListTools` returns `toolDefinitions()`. `CallTool` validates the args with the contract schema, then calls `bridge.call`; the result is text content with the JSON. Errors → `isError: true`. Logs go to stderr only (stdout is the MCP protocol).
- [ ] Tests (real `ws` client, port 0): a wrong Origin → refused; a wrong Host → refused; the right one → connects; a 2nd client → the 1st gets close 4001; no client → the "not connected" error; a client that never answers → timeout (short `timeoutMs`); a `CallTool` with bad args → `isError`.

---

## Topic: UI

> Before T10.1 the supervisor runs the `ui-ux-pro-max` skill and puts the visual direction (colors, type, spacing, layout) into the T10/T11 briefs.

### Task T10.1: App shell and canvas view

**Files:** `apps/web/src/{main.tsx,App.tsx,App.test.tsx,styles.css}`, `apps/web/src/modules/editor/interface/{EditorContext.tsx,use-editor-state.ts,CanvasView.tsx,CanvasView.test.tsx}`, stub files `Toolbar.tsx`, `PalettePanel.tsx`, `LayersPanel.tsx` (in `editor/interface/`), `apps/web/src/modules/mcp/interface/ConnectAiButton.tsx` (each stub renders an empty `<section>` with an `aria-label`)
**Consumes:** T5.2, T8.1, T8.2, T6.1. **Produces:**
- `main.tsx` composition root: build the store and the service (`crypto.randomUUID`-based short ids, real timers), `await store.load()` → `openDocument` on `ok`, a dismissible warning banner on `corrupt`, then render.
- `EditorProvider` / `useEditorService()`, `useEditorState(): EditorState` via `useSyncExternalStore`.
- `CanvasView`: fills its area; `ResizeObserver` + `devicePixelRatio` → `renderer.resize`; renders on every `revision`. Pointer: the left button applies the active tool (pencil/eraser → strokes with pointer capture; line/rect → one `applyOps` on pointer up; fill/picker → on click). Middle button or Space + drag → pan. Wheel → `zoomAt`. Fit on load and on `newDocument`.
- Layout: the toolbar, the canvas in the center, side panels for palette and layers, a status bar with the doc size and zoom.
- [ ] Tests (jsdom): App renders the 4 regions by `aria-label`; a pointer down/move/up on `CanvasView` produces one undo step (the service is spied).

### Task T11.1: Toolbar and palette

**Files:** `apps/web/src/modules/editor/interface/{Toolbar.tsx,Toolbar.test.tsx,PalettePanel.tsx,PalettePanel.test.tsx,NewDocumentDialog.tsx}`
**Consumes:** T10.1, T6.2, T7.1. **Produces:**
- Toolbar: tool buttons with `aria-pressed` and shortcuts (`B` pencil, `E` eraser, `L` line, `R` rect, `F` fill, `I` picker); undo/redo (`Ctrl/Cmd+Z`, `Ctrl/Cmd+Shift+Z`); New (a dialog with width/height 1–256 and a confirm); Open JSON (`<input type="file" accept=".json,application/json">` → `importDocumentFile` → `openDocument`, or show the error); Save JSON; Export PNG (scale select with only the valid values from 1, 2, 4, 8, 16 → `exportPngBytes` → `downloadBlob(..., 'drawing.png')`).
- PalettePanel: a color input plus an alpha slider (0–255) → `setActiveColor`; swatches (click = select; add the current color; remove with a button that has an `aria-label`).
- [ ] Tests: pressing `R` sets the tool to `rect`; the New dialog rejects 0 and 257; with a 256-wide doc, Export offers scales 1–16; adding a swatch twice keeps one.

### Task T11.2: Layers panel and Connect AI

**Files:** `apps/web/src/modules/editor/interface/{LayersPanel.tsx,LayersPanel.test.tsx}`, `apps/web/src/modules/mcp/interface/{ConnectAiButton.tsx,ConnectAiButton.test.tsx}`
**Consumes:** T10.1, T9.1, T0.1 note. **Produces:**
- LayersPanel: the list top-to-bottom (the reverse of the array), select, rename (double-click → input, Enter/Escape), hide/show toggle (`aria-pressed`), move up/down buttons, add (disabled at 8), delete (disabled at 1).
- ConnectAiButton: a status badge (5 states), connect/disconnect, and a help popover with `claude mcp add pixel-drawer -- pnpm --filter @pixel-drawer/mcp-server start` and the browser note from T0.1.
- [ ] Tests: add is disabled at 8 layers; up on the top layer is disabled; a `replaced` status shows the text "Another tab took over the AI connection".

---

## Topic: Delivery

### Task T12.1: SEO shell, headers, Lighthouse

**Files:** `apps/web/index.html`, `apps/web/public/{robots.txt,favicon.svg}`, `vercel.json`, `lighthouserc.json`
**Consumes:** T10.1. **Produces:** `index.html` with `lang="en"`, `<title>Pixel Drawer — Free Online Pixel Art Editor</title>`, a meta description (150–160 characters), viewport, `theme-color`, Open Graph title/description, and a `<noscript>` text. `robots.txt` allows everything. `vercel.json`: SPA rewrite to `/index.html`; headers `Content-Security-Policy` (`default-src 'self'; connect-src 'self' ws://127.0.0.1:* ws://localhost:*; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'self'; form-action 'none'`), `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`. `lighthouserc.json`: `staticDistDir: apps/web/dist`, assert `categories:seo >= 0.9`.
- [ ] Verify: `pnpm --filter web build && pnpm exec lhci autorun` → the SEO assertion passes (if no Chrome is installed locally, report that; CI runs it).

### Task T12.2: CI, Sonar, husky

**Files:** `.github/workflows/ci.yml`, `sonar-project.properties`, `.husky/pre-commit`
**Consumes:** T1.1. **Produces:**
- `ci.yml` on `pull_request` and `push` to `dev`/`main`, with least-privilege `permissions: contents: read`. Job `verify`: checkout, pnpm setup, Node 24, `pnpm install --frozen-lockfile`, `lint`, `typecheck`, `depcruise`, `test`, `build`, then `lhci autorun` when `lighthouserc.json` exists. Job `sonar` runs only when the `SONAR_TOKEN` secret is set (SonarQube Cloud scan action).
- `sonar-project.properties`: project key `NgnPhcHung_pixel_drawer`, organization `ngnphchung`, sources `apps/web/src,packages`, tests `**/*.test.ts,**/*.test.tsx`.
- `.husky/pre-commit`: `pnpm lint && pnpm typecheck`.
- [ ] Verify: `ci.yml` is valid YAML; `.husky/pre-commit` is executable; `pnpm lint` passes.

---

## Execution order (dependency waves)

| Wave | Sub-tasks (run in parallel) |
|---|---|
| 0 | T0.1, T1.1 |
| 1 | T2.1, T12.2 |
| 2 | T3.1, T9.2 |
| 3 | T3.2, T3.3, T4.1, T6.1 |
| 4 | T5.1, T7.1, T6.2 |
| 5 | T5.2, T8.1, T8.2, T9.1 |
| 6 | T10.1 |
| 7 | T11.1, T11.2, T12.1 |

Git (supervisor only): after each top-level task passes review, commit only its station files on `dev`, push to `feat/<id>-<slug>`, open a PR to `dev`, wait for CI (once T12.2 is merged), merge with a merge commit, then `git pull --ff-only`.
