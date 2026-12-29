# Architecture

This page is for an engineer who is new to the repo. For user steps (draw, save, connect an AI), see [README.md](README.md).

## 1. Overview

Dotto is a free pixel art editor that runs in the browser. A user draws on up to 8 layers, saves and loads a JSON file, and exports a PNG. An AI client can also draw in the open tab through MCP (Model Context Protocol).

Goals (from the design spec):

- Draw canvases with width and height each 1 to 2000 pixels, with up to 8 layers.
- Save to a versioned JSON file, and autosave so a closed tab loses nothing.
- Export an exact PNG with a scale factor.
- Let an AI read regions and send draw batches. Each batch is one undo step.

Non-goals in v1 (design spec): accounts, cloud save, collaboration, animation, image import, layer opacity and blend modes, SSR. The spec also lists "a hosted MCP endpoint" as a non-goal. The code now has one (the hosted relay, section 6b), so that line of the spec is out of date. Story 3 adds frames and FPS, so "animation" is out of date too.

```mermaid
flowchart LR
  User["User"]
  Web["Browser app<br/>(editor tab)"]
  AI["AI client<br/>(Claude)"]
  Api["Vercel API<br/>(/api/mcp, /api/relay)"]
  Redis[("Redis")]
  Helper["Local helper<br/>(stdio MCP server)"]

  User -->|"draws"| Web
  AI -->|"hosted: HTTP"| Api
  Api <-->|"queue and replies"| Redis
  Web -->|"long poll and reply"| Api
  AI -->|"local: stdio"| Helper
  Helper <-->|"WebSocket on 127.0.0.1"| Web
```

## 2. Approach and principles

**Modular monolith in the browser.** One web app, split by business module under `apps/web/src/modules/` (`editor`, `document`, `export`, `mcp`).

**Hexagonal layers.** Inside a module, code sits in folders named `domain`, `application`, `infrastructure` and `interface`.

- `domain`: pure logic (layers, colors, patches, history, tools).
- `application`: use cases and the ports (interfaces) the module needs.
- `infrastructure`: adapters for the browser (canvas, IndexedDB, WebSocket, fetch).
- `interface`: React components.

Dependencies point inward. Not every module has all four folders.

**One public entry file per module.** Other modules may only import `<module>.public.ts`, for example `apps/web/src/modules/editor/editor.public.ts`.

**How this is enforced.**

- `.dependency-cruiser.cjs` has five error rules, run by `pnpm depcruise` (and in CI):
  - `domain-isolated`: domain files may import only domain files, `apps/web/src/shared/`, and `packages/contract/src/`.
  - `domain-contract-type-only`: domain may import from the contract package only as type-only imports.
  - `application-no-outer-layers`: application may not import infrastructure or interface.
  - `modules-via-public-only`: code outside a module may import only its `*.public.ts` file.
  - `no-circular`: no circular imports.
- `apps/web/tsconfig.domain.json` compiles only `src/modules/*/domain/**/*.ts` with `lib: ["ES2023"]` and `types: []`. So domain code cannot use DOM or Node types. `pnpm typecheck` in `apps/web` runs it.

**Contract package is the single source of truth.** `packages/contract` holds the zod schemas, `LIMITS`, tool names and bridge messages. The web app, the local helper and the API all import it. Data is validated with zod at each boundary: file import, tool arguments, bridge requests and replies.

**The browser tab owns the document.** The server never stores a drawing. The API only passes tool calls and replies through Redis, and they expire (section 6b).

## 3. Repository layout

| Path | Role |
|---|---|
| `apps/web/` | The React 19 + Vite editor. |
| `apps/web/src/main.tsx` | Composition root. Restores the autosave, builds the editor service, renders `App`. |
| `apps/web/src/App.tsx` | Page layout: toolbar, canvas, palette and layers panels, status bar. |
| `apps/web/src/env.ts` | Reads `VITE_MCP_URL` (local helper URL, `ws://127.0.0.1` or `ws://localhost` only). |
| `apps/web/src/modules/` | The four business modules (section 4). |
| `apps/web/src/shared/` | `result.ts` (Result type), `download.ts` (file download), `app-menu.ts` (focus helper that falls back to the phone menu button), `keyboard.ts` (`isTypingTarget` and `isModalOpen` checks for shortcuts), `start-animation.ts` (holds the app back until the start screen lid has moved once, or until a press), `color-picker/` (HSV color picker), `copy/` (`useCopy` hook for copy to clipboard), `dialog/` (shared native modal dialog), `tabs/` (arrow-key tab navigation and styles), `toilet/` (toilet icon with a moving lid for loading and waiting states), `tooltip/` (tooltip with placement logic). |
| `packages/contract/` | zod schemas, `LIMITS`, tool names, bridge messages. |
| `packages/mcp-server/` | Local helper: stdio MCP server plus WebSocket bridge. |
| `api/_lib/` | Hosted relay code: handlers, Redis helpers, relay bridge, token check. |
| `api/mcp/[token].js`, `api/relay/poll.js`, `api/relay/reply.js` | Vercel function entries. They re-export the bundle built from `api/_lib/handlers.ts`. |
| `.github/workflows/ci.yml` | CI. |
| `vercel.json` | Build, rewrite, function and header settings. |
| `.dependency-cruiser.cjs`, `biome.json` | Architecture rules, lint and format rules. |

## 4. Web app modules

| Module | Layer | Key files | Responsibility |
|---|---|---|---|
| editor | domain | `domain/layer.ts`, `color.ts`, `patch.ts`, `history.ts`, `composite.ts`, `geometry.ts`, `pixel-tiles.ts`, `tools/*.tool.ts` | Pixel model, sparse tile storage, patches, undo history, compositing, draw tools. |
| editor | application | `application/editor.service.ts`, `editor.ports.ts` | `EditorService` (the single write path), ports `DocumentStore` and `Renderer`. |
| editor | infrastructure | `infrastructure/canvas-renderer.adapter.ts`, `camera.ts` | Canvas drawing, zoom and pan. |
| editor | interface | `interface/CanvasView.tsx`, `Toolbar.tsx`, `PalettePanel.tsx`, `LayersPanel.tsx`, `NewDocumentDialog.tsx`, `EditorContext.tsx`, `use-editor-state.ts` | React UI. |
| document | application | `application/document.mapper.ts`, `import-document.use-case.ts`, `export-document.use-case.ts` | Convert between the editor document and the JSON file (writes v2, reads v1 and v2). |
| document | infrastructure | `infrastructure/indexeddb-store.adapter.ts` | Autosave store (IndexedDB). |
| export | application | `export-png.use-case.ts`, `png-encoder.ts` | PNG export. |
| mcp | application | `application/mcp-handlers.ts` | `handleBridgeRequest`: run one tool call on the editor. |
| mcp | infrastructure | `infrastructure/ws-bridge.adapter.ts`, `relay-bridge.adapter.ts` | The two transports in the tab. |
| mcp | interface | `interface/ConnectAiButton.tsx` | Connect button, status badge, help text. |

The `export` module keeps its files at the module root, with no layer folders.

Module dependencies (all through public files):

```mermaid
flowchart TD
  Main["main.tsx"]
  App["App.tsx"]
  Editor["editor"]
  Document["document"]
  Export["export"]
  Mcp["mcp"]
  Contract["packages/contract"]

  Main --> Editor
  Main --> Document
  App --> Mcp
  Document --> Editor
  Export --> Editor
  Mcp --> Editor
  Document --> Contract
  Mcp --> Contract
  Editor --> Contract
```

Note: `main.tsx` and `App.tsx` also import a few editor files directly (for example `modules/editor/interface/EditorContext.tsx`). The cruiser rule applies only to files inside `modules/`, so these imports pass.

## 5. Core domain design

**Document and layers.** `EditorDocument` (`domain/layer.ts`) has `width`, `height`, `layers`, `palette`, `fps` and `modifiedAt`. A `Layer` has `id`, `name`, `visible` and `cels`, one per frame; every layer has the same number of cels. A cel is sparse 64x64 RGBA tiles (`PixelTiles`, `domain/pixel-tiles.ts`), allocated on first paint; unpainted pixels read as transparent. Layer index 0 is the bottom. Default new document side is 32 (`DEFAULT_SIDE` in `editor.service.ts`).

**Pixels and color.** In domain code a color (`Rgba`) is one unsigned 32-bit number, `0xRRGGBBAA` (`domain/color.ts`). `parseHex` accepts `#rrggbb` (alpha becomes ff) or `#rrggbbaa` and throws on other input. `toHex` always writes `#rrggbbaa`. Erasing means writing `#00000000`.

**Patches.** A `Patch` (`domain/patch.ts`) holds `layerId` and three typed arrays: `indices`, `before`, `after`. A `PatchBuilder` records the first value seen at each pixel and the last value written. `build()` drops pixels that did not change. `applyPatch` writes `after` (forward) or `before` (backward).

**History.** `createHistory` (`domain/history.ts`) keeps an undo stack and a redo stack. An entry is pixel patches, a layers snapshot, or the other whole drawing after an AI `new_document` or `open_document`; undo and redo swap that drawing with the current one. A new push clears the redo stack. The total size is capped at 64 MiB (the default argument); the oldest entries drop first, but the newest entry always stays, even if it alone is over the cap.

**One AI batch = one undo step, all-or-nothing.** In `editor.service.ts`, `applyOps` first closes any open stroke, then `runBatch` checks every op (`checkOps`). If any op has an error, it returns the errors and changes nothing. If all pass, it applies the ops, builds one patch per layer, and pushes one history entry (labelled `AI · <n> ops` for the AI). Ops in one batch see the earlier ops (a fill sees earlier pixels).

**Tools.** `Tool` is `pencil | eraser | line | rect | fill | picker` (`editor.service.ts:29`). Draw tools live in `domain/tools/`: `pencil.tool.ts`, `line.tool.ts`, `rect.tool.ts`, `fill.tool.ts`. Fill is an iterative 4-neighbour flood fill that matches the exact start color. The AI ops in the contract are `pixels`, `line`, `rect` (with `filled`) and `fill`.

**Rendering.** `compositeLayers` (`domain/composite.ts`) merges visible layers bottom to top with source-over alpha, for a given rectangle or the whole document. `canvas-renderer.adapter.ts` draws it with `imageSmoothingEnabled = false` and handles `devicePixelRatio`. `camera.ts` holds `{ zoom, panX, panY }`. Zoom is clamped to `MIN_ZOOM = 1` and `MAX_ZOOM = 64`. It offers `fitCamera`, `zoomAt` (zoom around the cursor), `panBy` and `screenToDoc`.

**Drawn by hand (Realtime).** In Realtime the MCP handlers run a tool inside `EditorService.animate`. The document changes at once, and the service also records `HandStep`s (`domain/hand.ts`): the pixels of each op in the order a hand would paint them, the color the canvas shows there right after the op, and the time the hand needs. They go to the canvas in `EditorState.reveal`. The first stroke of each `apply_ops` call, and of each op with `newStage`, starts 2 s after the stroke before it (`STAGE_PAUSE_MS`). This pause is real time: the speed-up does not shorten it, and time the canvas already stood still counts. The renderer plays the steps from a queue, speeds up when more than 2 minutes of strokes are left (`MAX_BACKLOG_MS`, pauses not counted), and ends with a full redraw of the document. A user change on the canvas is never covered by older steps. A full redraw ends the playback at once, for example on a switch to Blast (`redraw`), a canvas of another size, or a person's new or opened drawing, frame switch or layer change. A person's undo or redo ends it too: outside `animate` it sets `EditorState.endsPlayback`, and while steps wait the renderer redraws all (with none waiting, only the changed rect). A person's stroke does not end it, and neither does the AI's undo or redo in Realtime, which plays after the waiting strokes.

**Persistence.**

- Autosave: `indexeddb-store.adapter.ts` writes the document as JSON text under key `autosave` in the `documents` store of database `dotto`. `AUTOSAVE_MS = 1000` in `editor.service.ts`. Writes run one after another in a chain.
- On start, `main.tsx` loads before the first render. If the load fails, the app starts with a new document and the warning "Autosave is not available" (no store is given, so autosave cannot overwrite the saved drawing). If the saved data is corrupt, the adapter copies the raw value to a backup key (`autosave-backup-<time>`), removes the bad value and shows a warning.
- File v2: `document.mapper.ts` writes with `toDocumentV2` and reads with `fromDocumentJson`. The file has `fps` and, in each layer, `cels`: one entry per frame. Each cel is deflate-raw compressed (`CompressionStream`) in 64-row bands and base64 encoded, one cel at a time. On read it checks `version` (a newer version gives an "update the app" error). A v1 file is validated with `DocumentV1Schema` and opens as 1 frame at `DEFAULT_FPS` (8); any other file is validated with `DocumentV2Schema` (same cel count in every layer, frame caps below). Each cel is inflated with a size limit (a guard against decompression bombs). Text over `LIMITS.maxFileBytes` is rejected.

**PNG export.** `export-png.use-case.ts` accepts a whole-number scale from 1 to 16 (`MAX_PNG_SCALE`), and the larger side times scale must be at most 4096 (`MAX_PNG_SIDE`). It composites the layers, repeats pixels (`scalePixels`), and encodes with `encodePng` in `png-encoder.ts` (own CRC32, zlib from `CompressionStream('deflate')`). The file name is `drawing.png`.

## 6. AI integration (MCP)

**Three tools** (`packages/contract/src/bridge.schema.ts`): `get_document_info`, `get_region`, `apply_ops`.

- `get_document_info`: width, height, `modifiedAt`, palette, layers (id, name, visible) and `drawMode` (`blast` or `realtime`).
- `get_region`: reads a rectangle (`layer, x, y, w, h`, with `w` and `h` at most 64). Result is `{ rows }` of `#rrggbbaa` strings.
- `apply_ops`: a batch of ops. Result is `{ applied: n }` or a list of errors with a `path` and `message`.

**How a call is handled in the tab.** `handleBridgeRequest` (`modules/mcp/application/mcp-handlers.ts`) parses the raw message with `BridgeRequestSchema`, then runs the tool on `EditorService` (`getDocumentInfo`, `getRegion`, or `applyOps(ops, 'ai')`). It never throws. Every failure becomes `{ id, ok: false, errors }`. It keeps at most 50 errors (`MAX_ERRORS`) so a reply stays under the 2 MiB cap. An unexpected exception gives the generic message "The editor could not run this tool."

**Drawing method.** `DRAW_METHOD` in `packages/mcp-server/src/tools.ts` tells the AI how to draw in each mode. It goes out as the server `instructions` and in the `draw` prompt; the `apply_ops` description repeats the main rule for clients that ignore instructions.

Both transports use the same server code, `createMcpServer` in `packages/mcp-server/src/tools.ts`. It validates tool arguments with the contract schemas, then calls `bridge.call(tool, args)`. Tool errors are returned as `isError` results.

### 6a. Local helper (stdio + WebSocket)

`packages/mcp-server/src/index.ts` starts a stdio MCP server and a WebSocket bridge (`bridge.ts`). Logs go to stderr because stdout carries the MCP protocol.

- The bridge listens on `127.0.0.1` only. Default port is `7357` (`DEFAULT_BRIDGE_PORT`). `DOTTO_PORT` can change it (1024 to 65535).
- `DOTTO_ORIGINS` is a comma-separated allowlist of origins. Default: `http://localhost:5173,http://localhost:4173`. Each entry must be a plain origin (no path, no trailing slash). The helper rejects a WebSocket upgrade if the `Origin` is not on the list, or if `Host` is not `127.0.0.1:<port>` or `localhost:<port>` (this blocks DNS rebinding).
- One tab at a time. A new connection replaces the old one. The old socket is closed with code `4001` (`BRIDGE_CLOSE_REPLACED`), and its pending calls fail with "The editor tab was replaced by a newer tab. Try again."
- Each call has a 10 s timeout (`DEFAULT_TIMEOUT_MS`). With no tab connected, the call fails at once with "No editor tab is connected...". Max payload is 2 MiB.
- In the tab, `ws-bridge.adapter.ts` handles the socket. Status values: `disconnected`, `connecting`, `connected`, `replaced`, `error`. On close code 4001 the status is `replaced`. There is no auto-reconnect, so a replaced tab does not take the link back.

### 6b. Hosted relay (Vercel + Redis)

The AI client calls `POST /api/mcp/<token>` (Streamable HTTP). The tab cannot accept inbound connections, so it long-polls the API for work. Redis holds the queue between them.

Handlers are in `api/_lib/handlers.ts`:

- `handleMcpPost`: stateless. For each request it creates a new MCP server and transport (`enableJsonResponse: true`, no session id), and relays tools through `createRelayBridge` (`api/_lib/relay-bridge.ts`). GET and DELETE on this route return 405 (`handleMcpOtherMethod`).
- `handlePoll` (`GET /api/relay/poll?token=`): `BLPOP` on the request queue for up to 25 s (`POLL_WAIT_SECONDS`). Returns 204 if nothing came.
- `handleReply` (`POST /api/relay/reply?token=`): rejects bodies over 2 MiB with 413, checks the body with `BridgeResponseSchema` (400 if invalid), pushes it to the reply key, and sets a 60 s expiry (`REPLY_TTL_SECONDS`).

Redis keys (`api/_lib/redis.ts`): request queue `req:<token>`, reply slot `res:<token>:<id>`. Each call opens its own Redis connection, because `BLPOP` blocks a connection. The URL is read from `REDIS_URL`, then `KV_URL`, then `DRAW_PIXEL_REDIS_URL`.

Timeouts and TTLs (`relay-bridge.ts`, `handlers.ts`):

| Value | Seconds | Where |
|---|---|---|
| Wait for the tab's reply | 20 | `REPLY_WAIT_SECONDS` |
| Wait for the reply of a tool that asks the user | 55 | `CONFIRM_REPLY_WAIT_SECONDS` |
| Request queue expiry | 60 | `QUEUE_TTL_SECONDS` |
| Reply slot expiry | 60 | `REPLY_TTL_SECONDS` |
| Poll wait | 25 | `POLL_WAIT_SECONDS` |
| Function max duration | 90 | `vercel.json` |
| Redis connect timeout | 5 (5,000 ms) | `redis.ts` |

Token: 32 lowercase hex characters (128 random bits), made in the tab with `crypto.getRandomValues` and kept in `localStorage` under `dotto.relay-token` (`relay-bridge.adapter.ts`). The server checks the format with `isRelayToken` (`api/_lib/relay-token.ts`) and answers 404 for any other value. The server does not store the token; it is only part of the Redis keys.

```mermaid
sequenceDiagram
  participant AI as AI client
  participant Api as API /api/mcp
  participant R as Redis
  participant Poll as API /api/relay/poll
  participant Tab as Editor tab
  participant Rep as API /api/relay/reply

  Tab->>Poll: GET poll (waits up to 25 s)
  Poll->>R: BLPOP req:token
  AI->>Api: POST tools/call
  Api->>R: RPUSH req:token, EXPIRE 60 s
  Api->>R: BLPOP res:token:id (up to 20 s)
  R-->>Poll: request JSON
  Poll-->>Tab: 200 request
  Tab->>Tab: handleBridgeRequest
  Tab->>Rep: POST reply
  Rep->>R: RPUSH res:token:id, EXPIRE 60 s
  R-->>Api: reply JSON
  Api-->>AI: tool result
  Tab->>Poll: GET poll again
```

If no reply comes in 20 s, the API removes its request from the queue (`LREM`, so a tab that connects later does not run an old call) and returns the error "The editor tab is not connected. Open Dotto, click "Connect AI" and keep the tab open."

**BridgeStatus in relay mode** (`relay-bridge.adapter.ts`). The badge text comes from `ConnectAiButton.tsx`: `connecting` shows "Waiting for AI", `connected` shows "AI connected", and `error` shows "Lost the link to the AI. Try again."

```mermaid
stateDiagram-v2
  [*] --> disconnected
  disconnected --> connecting: "connect() (Waiting for AI)"
  connecting --> connected: "first call answered, reply POST ok (AI connected)"
  connected --> connected: "later calls"
  connecting --> error: "poll or reply fails"
  connected --> error: "poll or reply fails"
  connecting --> disconnected: "disconnect()"
  connected --> disconnected: "disconnect()"
  error --> disconnected: "disconnect()"
```

An empty poll (204) does not change the status. The code comment says an empty poll proves no AI is attached. After `error`, `connect()` works again because the session is cleared.

## 7. Cross-cutting

**Validation and limits.** `LIMITS` in `packages/contract/src/limits.ts`:

| Limit | Value |
|---|---|
| `maxSide` | 2000 |
| `maxLayers` | 8 |
| `maxLayerName` | 32 |
| `maxPalette` | 256 |
| `maxOps` | 1,000 |
| `maxPointsPerBatch` | 65,536 |
| `maxRegionSide` | 64 |
| `maxFileBytes` | 180,000,000 |
| `maxFrames` | 64 |
| `maxFramePixels` | 16,777,216 (frames x width x height) |
| `maxDocPixels` | 32,000,000 (layers x frames x width x height) |
| `maxFps` | 30 |

Other caps in code: reply and WebSocket payload 2 MiB; one cel (v1 layer `data`) max 21,400,000 characters (`document.schema.ts`); file max 180 MB (180,000,000 bytes) (`packages/contract/src/limits.ts`); layer id `^[a-z0-9]{1,12}$`; colors `#rrggbb` or `#rrggbbaa`. Schemas use `strictObject`, so unknown keys are rejected.

**Security.**

- The relay token is a secret in the URL. Anyone who has the link can draw on the tab (the UI says so in the help text). 128 random bits, checked on every endpoint.
- Local helper: Origin allowlist, Host check, 127.0.0.1 binding. `env.ts` in the web app only accepts `ws://127.0.0.1:<port>` or `ws://localhost:<port>`.
- `vercel.json` sets a Content-Security-Policy (`default-src 'self'`, `connect-src 'self' ws://127.0.0.1:* ws://localhost:*`, `frame-ancestors 'none'`), `X-Content-Type-Options: nosniff` and a Referrer-Policy.
- Redis data is short-lived (60 s TTL on queue and replies). No drawing is stored server side. The tab sends back only what a tool returns.

**Error handling.** Failures are values, not exceptions: `Result<T>` in `shared/result.ts` for the app, `{ ok: false, errors: [{ path, message }] }` for the bridge. `handleBridgeRequest` never throws. Autosave failure shows "Autosave failed. Use Save to keep a copy." in the status bar while work continues in memory.

**Accessibility (as found in code).** The page has one `h1` (the "Dotto" wordmark); startup warnings use `role="alert"`; the canvas `main` and the AI section have `aria-label`; the connection badge and the save warning use `aria-live="polite"`; the help button uses `aria-expanded` and `aria-haspopup="dialog"`, and opens a native modal `dialog` (`shared/dialog/Dialog.tsx`); Escape closes it and focus returns to the button.

## 8. Build, test and deploy

- pnpm workspace: `pnpm-workspace.yaml` lists `apps/*` and `packages/*`. Node 24 or newer (`engines`).
- Scripts (root `package.json`): `lint` (`biome check .`), `typecheck` (`pnpm -r typecheck && tsc --noEmit -p api`), `depcruise`, `test` (`pnpm -r test && vitest run --dir api`), `build`.
- Tests use Vitest. Biome handles lint and format (`biome.json`: 2 spaces, width 100, single quotes, semicolons as needed). Husky runs a pre-commit hook.
- CI (`.github/workflows/ci.yml`), on pull requests and on pushes to `dev` and `main`:
  - Job `verify`: install with a frozen lockfile, then `pnpm lint`, `pnpm typecheck`, `pnpm depcruise`, `pnpm test`, `pnpm build`, and Lighthouse CI (`pnpm exec lhci autorun`) if `lighthouserc.json` exists.
  - Job `sonar` (needs `verify`): runs the SonarQube scan only when the `SONAR_TOKEN` secret is set.
- Vercel (`vercel.json`):
  - Build: `pnpm --filter web build && pnpm build:api`. Output: `apps/web/dist`.
  - Rewrite: every path except `api/` and `.well-known/` goes to `/index.html` (single-page app).
  - Functions: `api/**/*.js` get `maxDuration` 90.
  - `pnpm build:api` bundles `api/_lib/handlers.ts` with esbuild into `api/_lib/dist/handlers.js` (ESM, node24; `ioredis` and `@modelcontextprotocol/sdk` stay external). The function files `api/mcp/[token].js`, `api/relay/poll.js` and `api/relay/reply.js` re-export from that bundle. The comment in `api/mcp/[token].js` gives the reason: Vercel's own TypeScript compile cannot load the workspace `.ts` packages.
  - Redis env var names: `REDIS_URL`, or `KV_URL`, or `DRAW_PIXEL_REDIS_URL` (checked in this order). The URL must start with `redis://` or `rediss://`.

## 9. Key decisions and trade-offs

| Decision | Why | Cost or trade-off |
|---|---|---|
| Relay over Redis, not a WebSocket on Vercel | Functions are short-lived, so a function cannot hold a socket to a tab (this is an inference from the design; the code comments say only that each call opens its own connection). The queue lets two separate requests meet. | Adds Redis. Each call uses several Redis commands and one connection per call (the code notes that Upstash bills every command). |
| Long poll for the tab link | The tab only makes outbound requests; one poll waits up to 25 s on `BLPOP`. | Constant polling while connected. Function max duration is set to 90 s. |
| Token in the URL, no OAuth | The user adds one connector link once. Token is stored in `localStorage` so the link stays the same. (README steps cover the user side.) | The link is a bearer secret. Anyone with it can draw in the tab. |
| Stateless MCP | A new server and transport per request, no session (`sessionIdGenerator: undefined`). Fits serverless functions. | No server-to-client stream. GET and DELETE return 405. |
| Client-only storage | The tab owns the document; IndexedDB autosave plus a JSON file. Matches the non-goals (no accounts, no cloud save). | Data lives in one browser. Nothing is shared or synced. |
| Local helper kept as a second transport | Works without a hosted service and is limited to localhost (design spec: companion runs on the user's machine). | The user must run a process and set `DOTTO_ORIGINS` for a hosted site. |
| Patches (before and after) for undo | A batch becomes one history entry. Memory is capped at 64 MiB. | Old entries are dropped when the cap is reached. |
| Contract package with zod | One definition for web, helper and API. | All three packages depend on it. |
| Architecture rules as lint (dependency-cruiser) | Boundaries fail in CI, not in review. | Rules must be kept in step with the folder layout. |

## 10. Known limits and failure modes

- The editor tab must stay open. Without a polling tab (or a connected tab in local mode), AI calls fail with a "not connected" error.
- Relay call timeout is 20 s. After that the call fails and the queued request is removed.
- Tab asleep or throttled by the browser: the code has no wake-up handling. If the tab stops polling, calls time out as above. The code has no special case for this beyond the timeout.
- One tab per token in practice: the queue is shared by all tabs with the same token, so which tab gets a call is not defined by the code. The `localStorage` token is the same for tabs of the same browser. (Local mode does replace the older tab, code 4001.)
- Local helper: 10 s call timeout; one tab at a time.
- No rate limit: a search of `api/`, `apps/` and `packages/` source found no rate-limit code. Anyone with the token can send calls.
- Limits from section 7 apply: 1,000 ops and 65,536 points per batch, regions up to 64 x 64, up to 8 layers, width and height each 1 to 2000 pixels.
- Reply bodies over 2 MiB are rejected with 413.
- Undo history is capped at 64 MiB, so very old steps can be lost.
- If the browser blocks `localStorage`, the relay token is new on each page load (`loadRelayToken`).

## Notes

- The design spec is older than the code. It lists a hosted MCP endpoint as a non-goal and describes only the local helper. It also describes a connection state machine with `connecting` and `connected` that fits the local WebSocket mode only. The relay state diagram above comes from the code.
- `api/_lib/handlers.test.ts` calls `handleMcpPost`, `handlePoll` and `handleReply` directly. This is fine, but it is not a full end-to-end test of the relay with Redis (not checked further).
- Left out because it could not be verified from code: why the 25 s poll wait and 20 s reply wait were chosen, the behaviour of a browser-slept tab, `eraser` and `picker` tool details, Lighthouse thresholds, and Sonar settings.
- The relay adapter file was changed while this page was written (an earlier read showed `connect()` setting `connected` at once). The state diagram follows the latest read: `connecting` until the first answered call.
