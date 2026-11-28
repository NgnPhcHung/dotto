# Pixel Drawer v1

- Feature: Browser pixel art editor with PNG/JSON export and live AI drawing via MCP
- Created: 2026-11-28
- Plan: docs/superpowers/plans/2026-11-28-pixel-drawer.md
- Approval: Big Boss approved the design and said "auto implement, don't ask" (2026-11-28)

## Foundation

- T0 · Loopback WebSocket spike · done · 1 pt
  - Priority: high
  - AC: note on ws://127.0.0.1 from https in Chrome, Edge, Firefox, with sources
  - T0.1 · Browser research note · done · 1 pt
    - AC: per browser: works / prompt / blocked, with source links
    - Station: none (report only)
    - Result: Chrome 147+ / Edge: Local Network Access prompt ("loopback-network" permission), not a block; use 127.0.0.1 (IP literal is exempt from mixed content, "localhost" may be blocked). Firefox 151+: LNA prompt (pref network.lna.websocket.enabled). Edge and Firefox defaults not verified; test in real browsers.
    - Help text: "Connect AI links this page to the helper app on your computer." / "Your browser will ask to allow access to devices on your local network. Choose Allow." / "If you chose Block: open the lock icon in the address bar > Site settings > allow Local network access, then retry." / "Make sure the helper app is running on port 7357."
    - Pass: research only, no files, no review needed
- T1 · Workspace scaffold · done · 5 pt
  - Priority: high
  - AC: pnpm lint, typecheck, test, build, depcruise all exit 0
  - T1.1 · Scaffold pnpm workspace · done · 5 pt
    - AC: plan T1.1 scripts, packages, deps, tsconfig.domain.json, depcruise rules
    - AC: DOM usage in a domain file fails web typecheck
    - Station: root config files, apps/web scaffold, packages/*/ scaffold (plan T1.1 list)
  - B1.2 · Scaffold review fixes · done · 2 pt · blocks T1.1
    - AC: mcp-server has @modelcontextprotocol/sdk, ws, zod@^4
    - AC: depcruise blocks react, type-only infra and contract value imports from domain
    - AC: Testing Library cleans up between tests (globals: true)
    - AC: domain tsconfig includes only domain folders; nits removed
    - Station: same as T1.1
- T2 · Contract schemas · done · 3 pt
  - Priority: high
  - AC: plan T2.1 exports and reject cases pass
  - T2.1 · Zod contract package · done · 3 pt
    - Station: packages/contract/src/
    - Depends: T1.1
  - B2.2 · Contract review fixes · done · 2 pt · blocks T2.1
    - AC: toolDefinitions inputSchema typed { type: 'object'; [k: string]: unknown }, assignable to SDK ListToolsResult
    - AC: BridgeRequest args optional
    - AC: hex pattern [0-9a-fA-F] without /i; layer data z.base64().max(360_000)
    - AC: DocumentInfo arrays readonly; apply_ops/get_region descriptions name total point cap and rows[y][x]
    - AC: reject tests assert issue path
    - Station: packages/contract/src/

## Core

- T3 · Domain basics · done · 7 pt
  - Priority: high
  - AC: color, layer, patch, composite, history tests pass
  - T3.1 · Color layer patch · done · 3 pt
    - Station: apps/web/src/modules/editor/domain/{color,layer,patch,geometry}.ts + tests, apps/web/src/shared/result.ts, apps/web/src/modules/editor/editor.public.ts
    - Depends: T1.1
  - B3.4 · Domain review fixes · done · 1 pt · blocks T3.1
    - AC: parseHex throws on anything but #rrggbb / #rrggbbaa
    - AC: tests: same color over high-red pixel gives empty patch; readPixel high bits; merge revert drops index; builder drops (1.5,0); unionRect case
    - AC: applyPatch and mergePatches throw on layer id mismatch; PatchBuilder type exported
    - Station: apps/web/src/modules/editor/domain/{color,layer,patch,geometry}.ts and tests
  - B3.5 · Domain test hardening · done · 1 pt
    - AC: unionRect case where a sets the far edge; builder keeps first before after applyPatch forward between sets; parseHex rejects #feabc5zz (it.each); signed color -16776961 over opaque red gives empty patch
    - Station: apps/web/src/modules/editor/domain/{color,geometry,patch}.test.ts
  - T3.2 · Composite · done · 2 pt
    - Station: apps/web/src/modules/editor/domain/composite.ts + test
    - Depends: T3.1
  - T3.3 · History · done · 2 pt
    - Station: apps/web/src/modules/editor/domain/history.ts + test
    - Depends: T3.1
  - B3.6 · Composite row and alpha tests · done · 1 pt · blocks T3.2
    - AC: tests on a 3x3 doc with rect {1,1,1,1} and a rect with h > 1; semi over transparent [255,0,0,128]; semi over semi [170,0,85,192]; clear names (rect, layer, outIndex, destWeight); doc comment "rect must be inside the doc"
    - Station: apps/web/src/modules/editor/domain/composite.ts + test
  - B3.7 · History total tests · done · 1 pt · blocks T3.3
    - AC: cap 48: push, undo, push, push, then undo gives 3 then 2; pushes after clear are kept; layers sizing test with a kept layer of a different size; one named stack item type
    - Station: apps/web/src/modules/editor/domain/history.ts + test
- T4 · Drawing tools · done · 5 pt
  - Priority: high
  - AC: golden line/rect/fill tests pass; 256x256 fill no overflow
  - T4.1 · Pencil line rect fill · done · 5 pt
    - Station: apps/web/src/modules/editor/domain/tools/
    - Depends: T3.1
  - B4.2 · Tool guards and tests · done · 2 pt · blocks T4.1
    - AC: linePoints throws on non-integer or NaN coordinates (no infinite loop)
    - AC: golden lines (5,0)-(0,2), steep (3,0)-(0,7), horizontal reversed (3,2)-(0,2), each equal to its reversed call
    - AC: hollow (-100,-100)-(2,3) on 5x5 draws exactly right and bottom edges
    - AC: fill tests pin 4-connectivity, exact RGBA match, out-of-bounds start p(-1,2); every tool leaves layer pixels unchanged
    - AC: fill start index named, no seen[stack[0] ?? 0]
    - Station: apps/web/src/modules/editor/domain/tools/
- T5 · Editor service · todo · 8 pt
  - Priority: high
  - AC: Review Focus 1, 2, 4, 5 tests pass
  - T5.1 · Service core · todo · 5 pt
    - Station: apps/web/src/modules/editor/application/, apps/web/src/modules/editor/editor.public.ts
    - Depends: T2.1, T3.2, T3.3, T4.1
  - T5.2 · Strokes picker autosave · todo · 3 pt
    - Station: apps/web/src/modules/editor/application/
    - Depends: T5.1

## IO

- T6 · Document import export · in progress · 5 pt
  - Priority: high
  - AC: round trip keeps bytes; Review Focus 3 tests pass
  - T6.1 · Document mapper · done · 3 pt
    - Station: apps/web/src/modules/document/application/document.mapper*, apps/web/src/modules/document/document.public.ts
    - Depends: T2.1, T3.1
  - B6.3 · Root schema error text · done · 1 pt · blocks T6.1
    - AC: a root-level schema error has no leading ": " (null, [], unknown top-level key)
    - AC: tests for version "2" and a root-level error; bomb test name says what it proves
    - Station: apps/web/src/modules/document/application/document.mapper*
  - T6.2 · JSON file use cases · todo · 2 pt
    - Station: apps/web/src/shared/download.ts, apps/web/src/modules/document/application/{export,import}-document*, document.public.ts
    - Depends: T6.1
- T7 · PNG export · todo · 5 pt
  - Priority: high
  - AC: 2x2 golden PNG at scale 1 and 3 valid; bad scales rejected
  - T7.1 · PNG encoder · todo · 5 pt
    - Station: apps/web/src/modules/export/
    - Depends: T3.2
- T8 · Render and storage · todo · 8 pt
  - Priority: high
  - AC: camera math, dirty-rect render, IndexedDB round trip + corrupt backup tests pass
  - T8.1 · Camera and renderer · todo · 5 pt
    - Station: apps/web/src/modules/editor/infrastructure/
    - Depends: T3.2, T5.1
  - T8.2 · IndexedDB store · todo · 3 pt
    - Station: apps/web/src/modules/document/infrastructure/, document.public.ts
    - Depends: T5.1, T6.2

## AI

- T9 · MCP bridge · in progress · 8 pt
  - Priority: high
  - AC: web handlers + companion server tests pass (Origin, Host, replace, no tab, timeout)
  - T9.1 · Web handlers and bridge · todo · 3 pt
    - Station: apps/web/src/modules/mcp/{mcp.public.ts,application,infrastructure}, apps/web/src/env.ts
    - Depends: T2.1, T5.1
  - T9.2 · Companion MCP server · in review · 5 pt
    - Station: packages/mcp-server/src/
    - Depends: T2.1

## UI

- T10 · App shell · todo · 5 pt
  - Priority: high
  - AC: 4 regions render; a pointer stroke = one undo step
  - T10.1 · Shell and canvas view · todo · 5 pt
    - Station: apps/web/src/{main.tsx,App.tsx,App.test.tsx,styles.css}, apps/web/src/modules/editor/interface/, apps/web/src/modules/mcp/interface/ConnectAiButton.tsx
    - Depends: T5.2, T8.1, T8.2, T6.1
- T11 · Panels · todo · 8 pt
  - Priority: normal
  - AC: toolbar, palette, layers, Connect AI tests pass
  - T11.1 · Toolbar and palette · todo · 5 pt
    - Station: apps/web/src/modules/editor/interface/{Toolbar,PalettePanel,NewDocumentDialog}*
    - Depends: T10.1, T6.2, T7.1
  - T11.2 · Layers and Connect AI · todo · 3 pt
    - Station: apps/web/src/modules/editor/interface/LayersPanel*, apps/web/src/modules/mcp/interface/
    - Depends: T10.1, T9.1, T0.1

## Delivery

- T12 · Delivery pipeline · in progress · 4 pt
  - Priority: normal
  - AC: CI workflow valid; Lighthouse SEO >= 0.9
  - T12.1 · SEO shell and headers · todo · 2 pt
    - Station: apps/web/index.html, apps/web/public/, vercel.json, lighthouserc.json
    - Depends: T10.1
  - T12.2 · CI Sonar husky · done · 2 pt
    - Station: .github/workflows/ci.yml, sonar-project.properties, .husky/pre-commit
    - Depends: T1.1
  - B12.3 · Outdated action majors · done · 1 pt · blocks T12.2
    - AC: checkout v7, setup-node v7, pnpm/action-setup v6, sonarqube-scan-action v8
    - Station: .github/workflows/ci.yml
  - B12.4 · Sonar test files indexed twice · done · 1 pt · blocks T12.2
    - AC: sonar.exclusions also drops **/*.test.ts and **/*.test.tsx
    - AC: ci.yml: no duplicate step env, persist-credentials false, timeout-minutes 15, sonar action pinned to SHA
    - Station: sonar-project.properties, .github/workflows/ci.yml
  - B12.5 · CI lint fails on markdown · done · 1 pt · blocks T12.2
    - AC: biome ignores **/*.md (owner docs are not code); clean checkout passes pnpm lint
    - Station: biome.json
