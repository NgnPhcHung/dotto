# Realtime Human Drawing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Realtime mode shows the AI's picture being drawn by hand, and the MCP prompt teaches the AI to draw in human stages.

**Architecture:** While the AI runs a tool in Realtime, the editor service records what the canvas should show after each op as `HandStep`s (pixels in hand order, their composited colors, the time the hand needs). The canvas renderer plays the steps from a queue and draws a pencil at the tip. The document itself changes at once.

**Tech Stack:** TypeScript, React 19, canvas 2D, vitest, MCP SDK 1.32.

**Spec:** `docs/superpowers/specs/2026-12-23-realtime-human-drawing-design.md`

## Global Constraints

- Two modes only: Blast and Realtime. No new control. No new dependency.
- No icons or emoji. Comments only for the why, as TSDoc. No `Co-Authored-By` line in commits.
- `instructions` stay under 2,048 characters.
- A full 32 x 32 drawing plays in about 30 to 60 s.

## Review Focus

- The AI deletes its sketch layer, switches frame or undoes while the hand still draws: the change waits its turn (Task 2).
- The user draws on the canvas during playback: later steps never cover the user's pixels (Task 3).
- The tab was hidden: the hand has caught up when the user returns (Task 3).
- A huge fill or a very long queue: no memory blow-up, and the end picture is right (Tasks 2 and 3).
- Reduced motion, or a switch to Blast in the middle: the finished drawing shows at once (Task 4).

---

### Task 1: The hand (`editor/domain/hand.ts`)

**Produces:** `HandStep { indices, colors: Uint32Array; delays: Float32Array; isDrawn: boolean }`, `handPath(op, patch, doc): { indices: Uint32Array; brush: number }`, `handDelays(indices, brush, doc): Float32Array`, and in `composite.ts` `compositePixels(doc, view, indices): Uint32Array` (0xRRGGBBAA).

- [ ] Tests: a line keeps `from` to `to`; a box outline is one closed stroke; a fill is a back-and-forth diagonal sweep holding every pixel once; `pixels` keep their order; corners, stroke ends and pen lifts take longer; `compositePixels` equals `compositeLayers`.
- [ ] Implement. Speed is 0.8 canvas sides per second, brush is 1/8 of the side.

### Task 2: Record steps in the service, wire the tools

**Produces:** `EditorState.reveal: { from: number; steps: readonly HandStep[] } | undefined`, `EditorService.animate(run)`, `EditorService.redraw()`. The `reveal` option of `applyOps` goes away.

- [ ] Tests: each op is a step with the color shown at that moment; other changes inside `animate` add one instant step; two commits in one `animate` keep the first `from`; a batch over 1,000,000 pixels is one instant step; `drawMode` in `get_document_info`.
- [ ] Implement in `editor.service.ts`, `mcp-handlers.ts`, `bridge.schema.ts`.

### Task 3: Play the steps (`canvas-renderer.adapter.ts`)

- [ ] Tests: earlier colors show before later ones; time decides how many pixels appear; a long queue speeds up; a dirty render during playback is never covered; a late frame catches up; the last frame draws the finished document; the pencil shows only while the hand draws.
- [ ] Implement `reveal(doc, steps, view)`.

### Task 4: Canvas view, mode switch and texts

- [ ] Tests: reduced motion skips playback; choosing Blast calls `redraw`; `from` decides between playing and a full redraw.
- [ ] Implement in `CanvasView.tsx`, `ConnectAiButton.tsx`.

### Task 5: Prompt and docs

- [ ] Tests: the client receives `instructions` under 2,048 characters that name `drawMode`; the `draw` prompt contains the method.
- [ ] Implement in `tools.ts`, `bridge.schema.ts`; update README, CHANGELOG 1.3.0, architect.md.

### Task 6: Check it for real

- [ ] Draw a 32 x 32 picture through the real MCP server into a real browser, look at frames over time, tune the pace.
- [ ] Full tests, lint, typecheck, depcruise, build. Update the description of PR #62.
