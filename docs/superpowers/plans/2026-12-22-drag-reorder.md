# Drag to Reorder Layers and Frames Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Drag a layer row or a frame cell to any position in one gesture, with mouse, pen or touch, as one undo step.

**Architecture:** A new service action `moveFrameTo(from, to)` gives frames the any-index move that layers already have. A layer- and frame-agnostic hook `useDragReorder` (pointer events, long press, overlay copy, slot measurement, sibling shift, auto-scroll, cancel) sits on pure helpers in `drag-reorder.ts`; Timeline and LayersPanel wire it with thin adapters and keep their arrow buttons.

**Tech Stack:** React 19 StrictMode, TypeScript, plain CSS tokens (`apps/web/src/styles.css`), vitest + Testing Library on jsdom, biome, dependency-cruiser.

**Spec:** `docs/superpowers/specs/2026-12-22-drag-reorder-design.md`

## Global Constraints

- No new dependency (the web app stays on React and yjs only).
- Mouse and pen start a drag after more than 4 px of movement; touch starts after a 300 ms hold with no more than 4 px of movement.
- Settle glide 120 ms; no glide or lift animation under `prefers-reduced-motion: reduce`.
- Auto-scroll: 64 px edge zone, up to 16 px per animation frame, faster closer to the edge (tms-web values).
- `to` is the final index after removal, range `0..n-1`; `from === to` makes no service call; a one-item list never calls.
- One drop is one undo step. Nothing is committed mid-drag.
- Drag is off while `sessionLocked`; the arrow buttons stay and keep their behaviour.
- "Move frame left/right" buttons show on every screen size; Previous and Next frame stay as they are.
- Styling only with existing tokens; comments only as TSDoc or `/** */`; no icons or emoji in code, copy or commits; no `Co-Authored-By` line in commits.
- Commands from the repo root: `npx biome check <files>`, `pnpm --filter web typecheck`, `pnpm --filter web exec vitest run <files> --reporter=default` (the default reporter shows act warnings; there must be none), `pnpm depcruise`.

## Review Focus

- A tap, click or double-click with less than 4 px of movement still selects (frame, layer) or renames (layer); no click is swallowed. Tests in Task 3 and Task 5.
- A touch swipe that moves before 300 ms, or a `pointercancel` before the lift, scrolls the list and never drags. Tests in Task 3.
- Dropping back on the original slot, Escape, window blur or a cancel makes no service call and no undo step. Tests in Task 3 and Task 4.
- The document changing during a drag (undo, AI edit, open, lock turning on) cancels the drag, so a stale frame index never reaches `moveFrameTo`. Tests in Task 3 and Task 4.
- Dropping on the first or the last slot after the list has auto-scrolled lands on that slot. Tests in Task 2 and Task 3.

---

### Task 1: `moveFrameTo` service action

**Files:**
- Modify: `apps/web/src/modules/editor/application/editor.service.ts` (type at lines 104-140, `moveFrame` at 606-615, export object near 1044)
- Test: `apps/web/src/modules/editor/application/editor.frames.test.ts` (next to the `moveFrame` tests at 183-210)

**Interfaces:**
- Produces: `EditorService.moveFrameTo(from: number, to: number): Result<void>`, wrapped in `unlessLocked`, undo label `'Move frame'`.

- [ ] **Step 1: Write the failing tests** in `editor.frames.test.ts`, using the file's `setup()` and its existing way of drawing a distinct pixel per frame:
  - `moveFrameTo: moves frame 0 to 3 with splice order, the moved frame becomes active` - frames A B C D E: after `moveFrameTo(0, 3)` the order is B C D A E in every layer's cels, `activeFrame === 3`, result ok.
  - `moveFrameTo: moves backward` - `moveFrameTo(4, 1)` gives A E B C D, `activeFrame === 1`.
  - `moveFrameTo: one undo step restores order and active frame; redo moves again` - after `undo()` order and `activeFrame` equal the state before; `redo()` repeats the move.
  - `moveFrameTo: same index is ok and adds no undo step` - `undo()` afterwards undoes the earlier action, not a move.
  - `moveFrameTo: out of range or non-integer returns an error and changes nothing` - `(-1, 0)`, `(0, 5)`, `(0.5, 1)` on 5 frames: `ok === false`, document unchanged.
  - `moveFrameTo: locked returns the lock message` - after the service lock is turned on (same call the collab tests use), result error equals `LOCKED_MESSAGE`.
  - The existing `moveFrame` tests at 183-210 stay green unchanged.
- [ ] **Step 2: Run** `pnpm --filter web exec vitest run src/modules/editor/application/editor.frames.test.ts`. Expected: the new tests FAIL with `moveFrameTo is not a function`.
- [ ] **Step 3: Implement** `moveFrameTo(from: number, to: number): Result<void>` in `editor.service.ts`: validate both as integers in `0..frameCount(doc)-1` (error text `frame index must be 0 to ${n - 1}`), return `ok` for `from === to`, otherwise splice each layer's cels (`toSpliced(from, 1).toSpliced(to, 0, cel)`) and `commitLayers('Move frame', { layers, activeLayerId, activeFrame: to })`. Rebuild `moveFrame(delta)` as: keep its edge check and its error text `'the frame is already at the edge'`, then call `moveFrameTo(activeFrame, activeFrame + delta)`. Add to the `EditorService` type with a one-line TSDoc and export it through `unlessLocked`.
- [ ] **Step 4: Run** the same test file, then `pnpm --filter web exec vitest run src/modules/mcp`. Expected: all PASS (the MCP `move_frame` tests prove `moveFrame` kept its behaviour).
- [ ] **Step 5: Commit** (supervisor only): `feat(web): move a frame to any position`.

### Task 2: Pure drag helpers

**Files:**
- Create: `apps/web/src/modules/editor/interface/drag-reorder.ts`
- Test: `apps/web/src/modules/editor/interface/drag-reorder.test.ts`

**Interfaces:**
- Produces, all pure:
  - `type Span = { readonly start: number; readonly end: number }` - an item's extent on the drag axis in list content coordinates (scroll offset included).
  - `slotIndex(pointer: number, spans: readonly Span[], from: number): number` - the final index after removal: the count of items `i !== from` whose center is before `pointer`.
  - `itemStep(spans: readonly Span[], from: number): number` - the distance a sibling shifts: the dragged span's size plus the gap to its neighbour (gap 0 for a one-item list).
  - `shiftFor(index: number, from: number, to: number, step: number): number` - `-step` for `from < index <= to`, `+step` for `to <= index < from`, else 0.
  - `slotStart(spans: readonly Span[], from: number, to: number): number` - where the dragged item's start lands: `to > from ? spans[to].end - size : spans[to].start`.
  - `autoScrollDelta(pointer: number, edgeStart: number, edgeEnd: number): number` - 0 outside the 64 px zones, up to -16 / +16 at the edges, linear inside.
  - `toDocIndex(screenIndex: number, count: number): number` - `count - 1 - screenIndex` (the layer list shows the top layer first).
  - Constants: `DRAG_THRESHOLD_PX = 4`, `LONG_PRESS_MS = 300`, `SETTLE_MS = 120`, `EDGE_ZONE_PX = 64`, `MAX_SCROLL_PX = 16`.

- [ ] **Step 1: Write the failing tests** in `drag-reorder.test.ts` with spans `[0,40] [48,88] [96,136] [144,184]` (40 px items, 8 px gap):
  - `slotIndex`: from 0, pointer 10 gives 0; pointer 70 gives 1 (past center 68); pointer 999 gives 3; from 3, pointer -50 gives 0; pointer exactly on a center counts as not past it.
  - `itemStep` gives 48; one span gives 40.
  - `shiftFor`: from 0 to 2: index 1 and 2 give -48, index 3 gives 0; from 3 to 1: index 1 and 2 give +48.
  - `slotStart`: from 0 to 2 gives 96; from 3 to 0 gives 0.
  - `autoScrollDelta(edgeStart 0, edgeEnd 300)`: pointer 150 gives 0; pointer 0 gives -16; pointer 32 gives -8; pointer 300 gives 16; pointer beyond the edge stays at 16.
  - `toDocIndex(0, 4)` gives 3; `toDocIndex(3, 4)` gives 0.
- [ ] **Step 2: Run** `pnpm --filter web exec vitest run src/modules/editor/interface/drag-reorder.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** the functions and constants above, each with a one-line TSDoc.
- [ ] **Step 4: Run** the test file. Expected: PASS.
- [ ] **Step 5: Commit** (supervisor only): `feat(web): drag reorder helpers`.

### Task 3: `useDragReorder` hook

**Files:**
- Create: `apps/web/src/modules/editor/interface/use-drag-reorder.ts`
- Create: `apps/web/src/modules/editor/interface/drag-reorder.css` (overlay, lifted and source states, reduced motion), imported by the hook's consumers
- Test: `apps/web/src/modules/editor/interface/use-drag-reorder.test.tsx`

**Interfaces:**
- Consumes: everything Task 2 produces.
- Produces:
  ```ts
  type DragReorderOptions = {
    axis: 'x' | 'y'
    count: number
    disabled: boolean
    /** Any change while a drag runs cancels it (pass the document and the lock). */
    resetKey: unknown
    onDrop(from: number, to: number): void
    onStart?(): void
    /** A touch long press on an item while disabled. */
    onLockedPress?(): void
  }
  type DragReorder = {
    listRef: RefObject<HTMLOListElement | HTMLUListElement | null>
    itemProps(index: number): {
      onPointerDown: (e: ReactPointerEvent<HTMLElement>) => void
      onContextMenu: (e: ReactMouseEvent<HTMLElement>) => void
      style: CSSProperties | undefined
      'data-drag'?: 'source'
    }
    dragging: boolean
  }
  function useDragReorder(options: DragReorderOptions): DragReorder
  ```
  Item elements are `listRef.current.children[index]`. A pointer-down whose target is inside `[data-drag-ignore]` never starts a drag. CSS class names: `.drag-overlay`, `.drag-overlay--lifted`, `[data-drag="source"]`.

- [ ] **Step 1: Write the failing tests** in `use-drag-reorder.test.tsx`. Use a small harness component rendering an `<ol ref={listRef}>` of 4 `<li {...itemProps(i)}><button>Item {i}</button></li>` and one ignored `<button data-drag-ignore>` in item 1; stub each `li`'s `getBoundingClientRect` to 40 px items with an 8 px gap on the tested axis and the list's rect to `0..184`; drive pointers with `fireEvent.pointerDown` on the item and `fireEvent.pointerMove` / `pointerUp` on `document`, as `CanvasView.test.tsx` does (lines 123-125); use fake timers for long press and settle; stub `matchMedia` for reduced motion as `CanvasView.test.tsx` does. Tests:
  - `mouse: a move over 4 px starts a drag and the drop calls onDrop once with (0, 2)`; after the settle time, `onDrop` called with `(0, 2)` exactly once.
  - `mouse: 3 px of movement is a click, not a drag` - `onDrop` not called, the button's `onClick` fires once.
  - `the click after a drop is swallowed` - the button `onClick` does not fire after a completed drag.
  - `a press on [data-drag-ignore] never starts a drag`.
  - `dropping on the original slot calls nothing`.
  - `touch: moving before 300 ms does not drag` and `touch: pointercancel before 300 ms ends the long press`.
  - `touch: holding 300 ms lifts the item, then moving drags and drops`; the overlay has `.drag-overlay--lifted`, and a `touchmove` dispatched on the list during the drag is `defaultPrevented`, while one before the lift is not.
  - `siblings shift by one step toward the gap while dragging` - dragging 0 over slot 2 gives items 1 and 2 `style.transform` of `translateY(-48px)` (or `translateX` on axis x), item 3 none; the source item has `data-drag="source"`.
  - `Escape, window blur and a resetKey change cancel with no onDrop`.
  - `disabled: no drag; a touch long press calls onLockedPress once`.
  - `auto-scroll near the end edge scrolls the list and the drop lands on the last slot` - list `scrollTop` (or `scrollLeft`) grows over a few animation frames with the pointer held at the edge; the drop calls `onDrop(0, 3)`.
  - `reduced motion: onDrop runs at once, with no settle delay`.
  - `count 1: no onDrop at all`.
- [ ] **Step 2: Run** `pnpm --filter web exec vitest run src/modules/editor/interface/use-drag-reorder.test.tsx`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `useDragReorder` in `use-drag-reorder.ts`, following tms-web's `useDragSort` model (`croissant-monorepo/apps/tms-web/app/_components/ui/dnd/use-drag-sort.ts`) with these decisions:
  - At drag start, measure every item's span in content coordinates (`rect.start - listRect.start + scroll`), the item step, and clone the item element into a fixed-position `.drag-overlay` on `document.body` (`pointer-events: none`, the item's size). Copy any `<canvas>` pixels into the clone with `drawImage`, because `cloneNode` leaves canvases blank.
  - The overlay follows the pointer on the drag axis only. Each pointer move and each auto-scroll frame recomputes `to = slotIndex(pointerInContent, spans, from)`; React state holds `to`, and `itemProps(i).style` is `transform` from `shiftFor` (transition from the existing motion token; none under reduced motion).
  - Listeners live on `document` behind one `AbortController`; one rAF loop runs `autoScrollDelta`. `setPointerCapture` is called inside a guard (jsdom lacks it on some elements).
  - A non-passive `touchmove` listener (`{ passive: false }`) is added to the list on mount and calls `preventDefault` only while a drag is active.
  - Drop: with motion, glide the overlay to `slotStart` in `SETTLE_MS`, then in one batch call `onDrop(from, to)` (only when `to !== from`), clear the shifts with the transition off, and remove the overlay. With reduced motion, do it at once. Suppress the next `click` in the capture phase, as tms-web does.
  - Cancel (Escape, `pointercancel` after the lift, window `blur`, `resetKey` or `disabled` change while dragging, unmount) clears everything with no `onDrop`.
  - `onContextMenu` calls `preventDefault` while a press or a drag is active on touch.
  - `drag-reorder.css`: `.drag-overlay` with the surface and elevation tokens, `.drag-overlay--lifted` with a small scale, `[data-drag="source"]` with opacity 0 (an empty slot), `cursor: grab` / `grabbing` only under `(pointer: fine)`, a `prefers-reduced-motion: reduce` block that removes transforms' transitions and the lift scale.
- [ ] **Step 4: Run** the test file with `--reporter=default`. Expected: PASS, no act warnings.
- [ ] **Step 5: Commit** (supervisor only): `feat(web): drag reorder hook`.

### Task 4: Drag frames in the Timeline

**Files:**
- Modify: `apps/web/src/modules/editor/interface/Timeline.tsx` (strip at 241-268, move buttons at 172-192, `run`/`setError` at 58-94)
- Modify: `apps/web/src/modules/editor/interface/timeline.css` (`.timeline__strip`, `.timeline__cell`, the `timeline__btn--wide-only` rule at 151)
- Test: `apps/web/src/modules/editor/interface/Timeline.test.tsx`, `apps/web/src/modules/editor/interface/frame-preview.test.ts`

**Interfaces:**
- Consumes: `service.moveFrameTo(from, to)` (Task 1), `useDragReorder` with `axis: 'x'` (Task 3), `LOCKED_MESSAGE`.

- [ ] **Step 1: Write the failing tests** in `Timeline.test.tsx` (rect stubs and pointer helpers as in Task 3):
  - `dragging frame 1 onto slot 3 calls moveFrameTo(0, 2)` with 0-based indexes, once, and the moved frame's cell has focus afterwards.
  - `starting a frame drag pauses playback` - with `playing` on, a drag start calls `setPlaying(false)`.
  - `an undo during a frame drag cancels it` - `service.undo()` inside `act` mid-drag; the drop calls no `moveFrameTo`.
  - `locked: a touch long press on a frame shows the lock message in the status line`, and a mouse drag does nothing.
  - `the move buttons show on narrow screens` - "Move frame left" and "Move frame right" no longer carry `timeline__btn--wide-only`.
  - `a click on a frame still selects it`.
  - In `frame-preview.test.ts`: `staleFrames after a frame move marks only the frames whose content changed` - moving frame 0 to 2 of four distinct frames stales 0, 1, 2, not 3.
- [ ] **Step 2: Run** `pnpm --filter web exec vitest run src/modules/editor/interface/Timeline.test.tsx src/modules/editor/interface/frame-preview.test.ts`. Expected: the new Timeline tests FAIL; the `staleFrames` test may already PASS (it pins existing behaviour).
- [ ] **Step 3: Implement** in `Timeline.tsx`: call `useDragReorder({ axis: 'x', count: n, disabled: locked, resetKey: [doc, locked], onStart: pause playback when playing, onDrop: (from, to) => run(service.moveFrameTo(from, to)), onLockedPress: () => setError(LOCKED_MESSAGE) })` (memoise `resetKey` so it changes only with `doc` or `locked`); spread `itemProps(i)` on each strip `li`; attach `listRef` to the `ol`; after a drop, focus cell `to` on the next render (a ref set in `onDrop`, read in the cell's ref callback, the same pattern as LayersPanel's `refocusId`). Remove `timeline__btn--wide-only` from the two move buttons only. In `timeline.css`: `touch-action: pan-x`, `user-select: none` and `-webkit-touch-callout: none` on the strip cells; import `drag-reorder.css`.
- [ ] **Step 4: Run** the tests from Step 2 plus `src/App.test.tsx` with `--reporter=default`. Expected: PASS, no act warnings.
- [ ] **Step 5: Commit** (supervisor only): `feat(web): drag frames to reorder`.

### Task 5: Drag layers in the Layers panel

**Files:**
- Modify: `apps/web/src/modules/editor/interface/LayersPanel.tsx` (rows and buttons at 30-160)
- Modify: `apps/web/src/modules/editor/interface/layers-panel.css` (`.layers__list`, `.layers__row`)
- Test: `apps/web/src/modules/editor/interface/LayersPanel.test.tsx`

**Interfaces:**
- Consumes: `service.moveLayer(id, toIndex)` (exists), `useDragReorder` with `axis: 'y'` (Task 3), `toDocIndex` (Task 2), `LOCKED_MESSAGE`.

- [ ] **Step 1: Write the failing tests** in `LayersPanel.test.tsx` (rect stubs and pointer helpers as in Task 3), with layers A, B, C, D in document order (screen order D, C, B, A):
  - `dragging the top row onto the third slot calls moveLayer(D.id, 1)` - screen 0 to screen 2 maps to document index 1; focus is on D's name button afterwards; the active layer is unchanged.
  - `presses on the visibility, up and down buttons never start a drag` (they carry `data-drag-ignore`).
  - `a double-click on a name still opens rename, and F2 still works`.
  - `a click on a name still selects the layer`.
  - `locked: a touch long press shows the lock message in the panel status line`, and a mouse drag does nothing.
  - `an AI edit during a layer drag cancels it` - an `applyOps` call inside `act` mid-drag; no `moveLayer` call on drop.
- [ ] **Step 2: Run** `pnpm --filter web exec vitest run src/modules/editor/interface/LayersPanel.test.tsx`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** in `LayersPanel.tsx`: `useDragReorder({ axis: 'y', count, disabled: locked, resetKey: [doc, locked], onDrop: (from, to) => { const id = layers[toDocIndex(from, count)].id; refocusId.current = id; service.moveLayer(id, toDocIndex(to, count)) }, onLockedPress: () => setStatus(LOCKED_MESSAGE) })`; spread `itemProps(i)` on each row `li`; `data-drag-ignore` on the visibility button, both move buttons and the rename input; a new `<span role="status" className="layers__status">` under the list, cleared on the next panel action. In `layers-panel.css`: `touch-action: pan-y`, `user-select: none`, `-webkit-touch-callout: none` on rows; `.layers__status` in the muted label style; import `drag-reorder.css`.
- [ ] **Step 4: Run** the test file and `src/App.test.tsx` with `--reporter=default`. Expected: PASS, no act warnings.
- [ ] **Step 5: Commit** (supervisor only): `feat(web): drag layers to reorder`.

### Task 6: Full check and real-browser render

**Files:** none changed unless a finding needs a fix (then it goes back to the owning task).

- [ ] **Step 1: Run** `npx biome check`, `pnpm --filter web typecheck`, `pnpm depcruise`, `pnpm --filter web exec vitest run --reporter=default`, `pnpm --filter web build`. Expected: all clean, no new act warnings in the files this plan touched.
- [ ] **Step 2: Render** with the headless Chromium setup (see memory `headless-render-setup`): desktop 1280x800 and 320x640 with `isMobile` and `hasTouch`. Screenshots: a frame drag mid-way (lift, gap, overlay), a layer drag mid-way, the strip after the drop, the move buttons visible at 320px. Expected: the gap sits where the drop lands, the overlay follows on one axis only, nothing overflows at 320px.
- [ ] **Step 3: Hand over** to Big Boss for the one real-phone check (iOS Safari: long press lifts, a quick swipe scrolls, no system menu appears).
