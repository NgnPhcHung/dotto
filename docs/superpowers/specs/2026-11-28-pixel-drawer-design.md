# Pixel Drawer — architecture design

Source: `SPEC.md`, plus Big Boss's answers in the brainstorm session (2026-11-28).
Not committed: git is forbidden by the global CLAUDE.md.
Out of scope: the PR auto-merge policy (separate doc, still open).

## Intent

A free, light, browser-only pixel art editor. A user draws on up to 8 layers, saves and loads
a JSON file, and exports an exact PNG. An AI client (Claude Code, Claude Desktop, any MCP client)
can draw live in the open tab through a small local MCP companion server.

- **Goals**
  - Draw pixel art up to 256 × 256, any width/height from 1 to 256.
  - Up to 8 layers: add, delete, rename, hide/show, reorder.
  - Free colors (`#rrggbb` / `#rrggbbaa`); the user builds their own palette.
  - Save/load a versioned JSON file. Autosave so a closed tab loses nothing.
  - Exact PNG export with a scale factor.
  - AI live drawing: the AI reads regions and sends op batches. Every AI batch is one undo step.
  - Lighthouse SEO ≥ 90. TDD with Vitest.
- **Non-goals (v1)**: accounts, cloud save, collaboration, animation, selection/move/text tools,
  image import, layer opacity/blend modes, circle/ellipse ops, AI layer management, SSR,
  a hosted MCP endpoint.
- **Anti-goals** (failure even if it "works")
  - An AI edit that cannot be undone, or a batch that is half applied.
  - Silent data loss (bad autosave overwritten, quota full without a warning).
  - A local server that any website can drive.
  - A heavy bundle that drops the Lighthouse scores.

## Constraints

| Constraint | Source |
|---|---|
| Frontend only, no SSR, static deploy on Vercel Hobby (free app, no income) | `SPEC.md:10-12,23`, Big Boss |
| TypeScript strict, React 19 + Vite | `SPEC.md:11`, Big Boss |
| Vitest (replaces Jest in `SPEC.md:15`) | Big Boss |
| Biome, husky, SonarQube Cloud, GitHub Actions | `SPEC.md:16` |
| Browsers: Chrome, Firefox, Edge | Big Boss |
| MCP companion runs on the user's machine, not on Vercel | Big Boss picked option (a) |
| UI design work uses the `ui-ux-pro-max` skill | project `CLAUDE.md` |

## 1. Waterfall — what the user sees down to storage

No code exists yet. All paths are **planned**, not read from files.

```mermaid
flowchart TD
  UI["UI · React components<br/>apps/web/src/modules/editor/interface/"]
  HOOK["State bridge · useEditorState()<br/>useSyncExternalStore over EditorService"]
  APP["Application · EditorService<br/>apps/web/src/modules/editor/application/editor.service.ts"]
  DOM["Domain · layers, tools, patch, history, composite<br/>apps/web/src/modules/editor/domain/"]
  PORTS["Ports · Renderer, DocumentStore<br/>editor.ports.ts"]
  REN["Adapter · CanvasRenderer + camera<br/>infrastructure/canvas-renderer.adapter.ts"]
  STORE[("Adapter · IndexedDB autosave<br/>infrastructure/indexeddb-store.adapter.ts")]
  AI["AI client · Claude Code / Desktop"]
  MCP["Companion · packages/mcp-server<br/>stdio MCP + ws://127.0.0.1"]
  WS["Adapter · WebSocket bridge<br/>modules/mcp/infrastructure/ws-bridge.adapter.ts"]

  UI --> HOOK --> APP --> DOM
  APP --> PORTS
  PORTS --> REN
  PORTS --> STORE
  AI --> MCP --> WS --> APP
  style APP fill:#c62828,color:#fff
```

Red = the single write path. Pointer strokes, file import, and AI batches all go through
`EditorService`. That gives one validation path and one undo history for all writers.

## 2. Flow

### AS-IS

```mermaid
flowchart LR
  SPEC["SPEC.md"] --> NONE["no code, no repo"]
```

### TO-BE — AI draws live

```mermaid
sequenceDiagram
  participant A as AI client
  participant M as mcp-server (Node)
  participant W as ws-bridge (tab)
  participant E as EditorService
  participant R as CanvasRenderer
  A->>M: apply_ops { ops }
  M->>M: zod validate (packages/contract)
  alt no tab connected
    M-->>A: error "open the editor and click Connect AI"
  else tab connected
    M->>W: { id, tool: "apply_ops", args }
    W->>E: applyOps(ops, source "AI")
    E->>E: validate again, bounds + layer ids
    alt any op invalid
      E-->>W: errors with ops[i] paths, nothing applied
    else all valid
      E->>E: one merged patch = one undo step
      E->>R: redraw dirty rect
      E-->>W: { applied: n }
    end
    W-->>M: result
    M-->>A: result
  end
```

### TO-BE — user draws a stroke

```mermaid
sequenceDiagram
  participant U as User
  participant V as CanvasView (React)
  participant E as EditorService
  participant R as CanvasRenderer
  U->>V: pointerdown / pointermove
  V->>V: camera inverse = doc pixel, Bresenham between events
  V->>E: stroke points
  E->>R: redraw dirty rect
  U->>V: pointerup
  V->>E: endStroke()
  E->>E: merge stroke patches = one undo step
  E->>E: autosave after 1 s idle
```

### AI connection state

```mermaid
stateDiagram-v2
  [*] --> disconnected
  disconnected --> connecting: user clicks Connect AI
  connecting --> connected: Origin + Host accepted
  connecting --> disconnected: refused / blocked by browser
  connected --> disconnected: socket closed
  connected --> replaced: a newer tab connects
  replaced --> disconnected
```

## Document contract (v1, `packages/contract`)

### Saved file (contract C: compact file, hex only for the AI)

```ts
// packages/contract/src/document.schema.ts (draft, zod 4)
export const LIMITS = {
  maxSide: 256,
  maxLayers: 8,
  maxPalette: 256,
  maxOps: 1_000,
  maxPointsPerBatch: 65_536,
  maxRegionSide: 64,
  maxFileBytes: 10_000_000,
} as const

const Hex = z.string().regex(/^#[0-9a-f]{6}([0-9a-f]{2})?$/i) // input; output is always #rrggbbaa

const LayerV1 = z.strictObject({
  id: z.string().regex(/^[a-z0-9]{1,12}$/),
  name: z.string().min(1).max(32),
  visible: z.boolean(),
  data: z.string(), // base64( deflate-raw( RGBA bytes, width*height*4 ) ), straight alpha
})

export const DocumentV1Schema = z.strictObject({
  format: z.literal('pixel-drawer'),
  version: z.literal(1),
  modifiedAt: z.iso.datetime(),
  width: z.int().min(1).max(LIMITS.maxSide),
  height: z.int().min(1).max(LIMITS.maxSide),
  palette: z.array(Hex).max(LIMITS.maxPalette), // user swatches, UI only
  layers: z.array(LayerV1).min(1).max(LIMITS.maxLayers), // index 0 = bottom
})
```

After parsing: unique layer ids, and each `data` must inflate to exactly `width*height*4` bytes.
A newer `version` than the app knows gives an "update the app" error. Never a silent overwrite.

### AI tools (MCP)

| Tool | Input | Output |
|---|---|---|
| `get_document_info` | none | `{ width, height, modifiedAt, palette, layers: [{ id, name, visible }] }` |
| `get_region` | `{ layer, x, y, w, h }`, `w, h ≤ 64` | `{ rows: string[][] }`, each cell `#rrggbbaa` |
| `apply_ops` | `{ ops: Op[] }`, max 1,000 ops, max 65,536 points in total | `{ applied: n }` or `{ errors: [{ path, message }] }` |

```ts
// every op targets one layer
type Op =
  | { op: 'pixels'; layer: string; color: Hex; points: Point[] }
  | { op: 'line'; layer: string; color: Hex; from: Point; to: Point }
  | { op: 'rect'; layer: string; color: Hex; from: Point; to: Point; filled: boolean }
  | { op: 'fill'; layer: string; color: Hex; at: Point }
```

Shape rules (fixed by golden tests):
- Origin is top-left. Coordinates are integers. Endpoints are included.
- `line`: Bresenham with sorted endpoints, so a→b gives the same pixels as b→a.
- `rect`: corners in any order. `filled: false` means a 1 px border.
- `fill`: 4-connected, exact RGBA match, iterative, inside one layer only.
- A color overwrites the pixel in its layer. Erase means color `#00000000`.
- A batch is fully checked first, then applied as one patch. One bad op rejects the whole batch.

## Canvas model

- **Storage**: one flat `Uint8ClampedArray(w*h*4)` per layer, straight RGBA. 256² = 256 KiB per layer, 2 MiB at 8 layers.
- **Composite**: a pure domain function. Visible layers are merged bottom to top with source-over alpha into one `ImageData`-shaped buffer, only for the dirty rect.
- **Rendering (camera)**: a viewport canvas sized to its container × devicePixelRatio. `drawImage` of the composite with smoothing off. The camera holds `{ zoom, panX, panY }`, supports zoom to the cursor, and draws the grid only at zoom ≥ 8.
- **Undo (patch)**: a pixel patch is `{ layerId, indices: Uint32Array, before: Uint32Array, after: Uint32Array }`. One stroke, one AI batch, or one import is one entry. Layer add/delete/rename/reorder are entries too. History is capped at 64 MiB; the oldest entries drop first.
- **PNG export (pure TS encoder)**: composite the visible layers, scale by repeating pixels (1–16×, `side × scale ≤ 4096`), then write PNG chunks with CRC32. Zlib comes from `CompressionStream('deflate')`. The same code runs in Vitest (Node) and in the browser.
- **Autosave**: IndexedDB, 1 s after the last change, same JSON as the file. If the saved data is corrupt or from a newer version, keep the raw value under a backup key and start empty with a warning. If a write fails, show a warning and keep working in memory.

## MCP companion (`packages/mcp-server`)

- Node ≥ 22. Uses `@modelcontextprotocol/sdk` (stdio) and `ws`.
- Listens on `127.0.0.1:7357` only. The port can be changed with an env var, validated at startup.
- **Security**
  - Rejects any WebSocket upgrade whose `Origin` is not on the allowlist (production URL + `http://localhost:5173`).
  - Rejects a `Host` that is not `127.0.0.1` / `localhost` (blocks DNS rebinding).
  - Caps the payload size (`maxPayload`).
  - No pairing token: other local processes are outside the threat model.
- **Connection**: one tab at a time. A newer connection replaces the older one (close code + UI badge).
- **Calls**: each call has a 10 s timeout. With no tab connected, the tool returns a clear error.
- **App CSP** (`vercel.json`): `connect-src 'self' ws://127.0.0.1:*`.
- **User setup**: `claude mcp add pixel-drawer -- npx <package>` once it is published. Until then, run it from the workspace (`pnpm --filter mcp-server start`).

## Folder layout

```text
pnpm-workspace.yaml
apps/web/
  index.html  public/robots.txt  vercel.json
  src/main.tsx                    # composition root: build adapters, inject into EditorService
  src/env.ts                      # only reader of import.meta.env
  src/modules/editor/
    editor.public.ts
    domain/        layer.ts  color.ts  op.ts  patch.ts  history.ts  composite.ts
                   tools/{pencil,line,rect,fill}.tool.ts   (+ *.test.ts beside each)
    application/   editor.service.ts  editor.ports.ts
    infrastructure/canvas-renderer.adapter.ts  camera.ts  indexeddb-store.adapter.ts
    interface/     CanvasView.tsx  Toolbar.tsx  PalettePanel.tsx  LayersPanel.tsx  use-editor-state.ts
  src/modules/document/application/  import-document.use-case.ts  export-document.use-case.ts  document.mapper.ts
  src/modules/export/                export-png.use-case.ts  png-encoder.ts
  src/modules/mcp/                   application/mcp-handlers.ts  infrastructure/ws-bridge.adapter.ts  interface/ConnectAiButton.tsx
  src/shared/download.ts             # Blob -> <a download>
packages/contract/                   # zod schemas, LIMITS, types (used by web + mcp-server)
packages/mcp-server/                 # stdio MCP + localhost WebSocket relay
```

Boundary rules (enforced by dependency-cruiser in CI):
- `domain` imports only `domain` and type-only imports from `@pixel-drawer/contract`.
- `application` never imports `infrastructure` or `interface`.
- Other modules import only `*.public.ts`.

## 3. Impact

Greenfield project: every row is a new file. "From" is always `none`.

| Layer | File | To | Blast radius |
|---|---|---|---|
| Workspace | `pnpm-workspace.yaml`, root `package.json`, `biome.json`, `tsconfig.base.json`, `.dependency-cruiser.cjs` | workspace + lint + boundaries | all packages |
| Contract | `packages/contract/src/*.ts` | zod schemas, `LIMITS`, types, JSON Schema export | web + mcp-server |
| Domain | `apps/web/src/modules/editor/domain/*` | layers, tools, patch, history, composite | pure, Node tests |
| Application | `editor.service.ts`, `editor.ports.ts` | single write path, undo/redo, load, getDocument | every writer |
| Infrastructure | `canvas-renderer.adapter.ts`, `camera.ts`, `indexeddb-store.adapter.ts` | camera view, autosave | UI only |
| Interface | `CanvasView.tsx`, `Toolbar.tsx`, `PalettePanel.tsx`, `LayersPanel.tsx`, `ConnectAiButton.tsx` | React UI | user facing |
| Document | `modules/document/application/*` | import/export JSON, base64 + deflate mapper, migrations | files + autosave |
| Export | `png-encoder.ts`, `export-png.use-case.ts` | exact PNG | export only |
| MCP | `modules/mcp/*`, `packages/mcp-server/src/*` | tools, WS bridge, Origin/Host checks | AI path only |
| Deploy/CI | `vercel.json`, `.github/workflows/ci.yml`, `sonar-project.properties`, `lighthouserc.json`, `.husky/pre-commit` | CSP headers, lint, typecheck, test, build, Lighthouse | pipeline |

## 4. Approaches (picked by Big Boss)

| Decision | Options considered | Picked |
|---|---|---|
| Pixel storage | flat RGBA · indexed palette · sparse map · layer stack | flat RGBA, one buffer per layer (layers turn it into a stack of flat buffers) |
| JSON contract | pixel list · ops document · raster + ops | raster + ops |
| Raster encoding at 256² | hex everywhere + region reads · hex with `.` for transparent · compact file, hex only for AI | compact file, hex only for AI |
| MCP connection | local server + WebSocket · WebMCP in page · file only · Vercel remote MCP | local server + WebSocket |
| Canvas size | 64² · 128² · 256² · 512² | user picks, max 256² |
| Layers | none · layers | max 8, hide/show, reorder |
| Colors | fixed palette · free colors | free colors, user palette |
| Rendering | CSS-scaled canvas · viewport camera | camera |
| Undo | snapshot · patch · command replay | patch |
| PNG export | `toBlob` · `OffscreenCanvas` · pure TS encoder | pure TS encoder |
| Framework | Vanilla TS · Preact · React | React 19 |
| Test runner | Jest · Vitest | Vitest |
| Hosting | Vercel Hobby · Vercel Pro · other | Vercel Hobby (free, no income) |

## Decisions made by Claude (check these)

1. pnpm workspace with `apps/web`, `packages/contract`, `packages/mcp-server`. No Turborepo.
2. The file stores each layer as `base64(deflate-raw(RGBA))`. The same deflate is already needed for PNG, and pixel art compresses well.
3. Hex input accepts `#rrggbb` and `#rrggbbaa`; output is always `#rrggbbaa`.
4. Layer composite: straight alpha, source-over, bottom to top. Within a layer, ops overwrite.
5. Hide/show is saved in the file but is **not** an undo step. Add/delete/rename/reorder **are** undo steps.
6. History cap: 64 MiB. Grid only shown at zoom ≥ 8.
7. AI tools in v1: `get_document_info`, `get_region` (≤ 64×64), `apply_ops`. The AI cannot add or delete layers in v1.
8. Companion security: `Origin` allowlist + `Host` check, bound to `127.0.0.1`, no pairing token. Port `7357`.
9. One connected tab at a time; the newest one wins.
10. Both the server and the tab validate with the same `packages/contract` schema. The tab is the final check.
11. React reads editor state through `useSyncExternalStore`. No state library.
12. Autosave in IndexedDB, 1 s debounce.
13. Browser support: the latest 2 versions of Chrome, Firefox, and Edge.
14. Tests: domain/application/contract in the Vitest `node` env; components in `jsdom` + Testing Library; the canvas adapter with `vitest-canvas-mock`; the mcp-server with a real `ws` on a random port.

## Left to the builder

- Visual design, layout, and styling approach (done with `ui-ux-pro-max`).
- Zoom limits, keyboard shortcuts, cursor previews for line/rect.
- The IndexedDB wrapper (raw API or a tiny helper library, after vetting).
- The npm package name and publishing (an outward-facing step, so Big Boss decides).

## Risks

| Risk | Effect | Handling |
|---|---|---|
| Firefox may block `ws://127.0.0.1` from an https page (not verified) | AI live drawing fails in Firefox | Plan task 1 is a spike that checks this in Chrome, Firefox, and Edge before the contract is built |
| Chrome/Edge Local Network Access permission prompt | The user must click "allow" once | Explain it in the Connect AI dialog |
| Vercel preview deploys send `noindex` | Lighthouse SEO < 90 on previews (inference, not tested) | Run Lighthouse CI on `vite preview` and on production only |
| Husky, CI, Sonar, and Vercel need a git repo | Pipeline steps cannot run yet | Big Boss creates the repo; those plan steps wait for it |

## 5. Verification

- [ ] `pnpm biome check .` clean — fails on lint/format drift.
- [ ] `pnpm -r typecheck` clean — fails on type errors. `domain` has no DOM lib, so a DOM call in the domain fails here.
- [ ] `pnpm depcruise` clean — fails if `domain` imports infrastructure, or a module skips `*.public.ts`.
- [ ] `pnpm -r test` (Vitest) green, including:
  - golden pixel tests for `line` (a→b = b→a), `rect` (hollow/filled, any corner order), `fill` (4-connected, same color is a no-op);
  - batch test: one out-of-bounds point rejects the whole batch and leaves the buffer unchanged;
  - undo/redo: a stroke and an AI batch are each one step; redo restores exact bytes;
  - contract: unknown keys, `__proto__`, more than 8 layers, a 257 side, and `data` with the wrong byte length are all rejected;
  - file round trip: export → import gives the same bytes on every layer;
  - PNG golden bytes for a 2×2 image at scale 1 and 3; the file decodes in Node with a known decoder in the test only;
  - mcp-server: a wrong `Origin` or `Host` is refused; with no tab, a call returns the "not connected" error; a newer tab replaces the older one.
- [ ] `pnpm --filter web build` + `lhci autorun` on `vite preview` — fails if the SEO score is below 0.9.
- [ ] Manual, in Chrome, Firefox, and Edge: draw on 2 layers, hide one, reorder, export a PNG at 4×, and check it in an image viewer.
- [ ] Manual: `claude mcp add` the companion, click Connect AI, ask Claude to draw a rect; it shows in the tab, and one undo removes it.
