# Drag to reorder layers and frames

- Date: 2026-12-22
- Status: reviewed by a builder check, waiting for Big Boss's approval

## Intent and why

Moving a layer or an animation frame today takes one click on an arrow button per step. Moving frame 2 to position 12 is ten clicks. Big Boss wants one drag instead, on a laptop (mouse or trackpad) and on a phone or tablet (finger). Success: any layer or frame reaches any position in one gesture, and the drop place is obvious before release.

## Goals

- Drag a layer row up or down in the Layers panel to a new position.
- Drag a frame cell left or right in the Timeline strip to a new position.
- While dragging, the other items slide aside to open a gap where the item will land, and on release the item settles into that gap ("snap into the slot").
- Works with mouse, pen and touch.
- One drag is one undo step.

## Non-goals

- Multi-select drag (moving several frames or layers at once).
- Dragging between panels (a frame onto a layer, a layer into another document).
- Dragging layers into groups or folders.
- Touch-and-drag on the canvas itself.

## Anti-goals (would be a failure even if it works)

- Touch users can no longer scroll the frame strip or the layer list, or tapping a frame or layer no longer selects it.
- A drag fills the undo history with many steps, or a mid-drag state is ever saved.
- Keyboard and screen-reader users lose a way to reorder (the arrow buttons stay).
- A new UI dependency.

## Constraints from the project

- Web app in `apps/web`: React 19 StrictMode, plain CSS with tokens in `apps/web/src/styles.css`, vitest + Testing Library on jsdom (no layout, no `setPointerCapture` on all elements), biome, dependency-cruiser module rules (interface -> application -> domain).
- Dependencies are React and yjs only. No new package.
- Layers: `service.moveLayer(id, toIndex)` already moves a layer to any index (one undo step, label "Move layer"). The list renders the top layer first, so screen order is the reverse of `doc.layers` index order (the "Move layer up" button calls `moveLayer(id, index + 1)`).
- Frames: frames have no id; a frame is an index across every layer's `cels`. `service.moveFrame(delta: -1 | 1)` only swaps the active frame with a neighbour. It is also used by the MCP handler (`mcp-handlers.ts`, "move frame left/right") and the Timeline arrow buttons.
- Layer and frame structure is locked during a shared (collab) session (`unlessLocked`, "Locked during a shared session"). So a reorder never syncs mid-session; drag must simply be off while locked, with the same lock tooltip the buttons show.
- The frame strip (`ol.timeline__strip`) scrolls horizontally (`overflow-x: auto`); cells are buttons, with an optional canvas preview per frame (cache keyed by frame index in `frame-preview.ts`). The layer list (`.layers__list`) scrolls vertically; each row holds a visibility button, the name button (click selects, double-click or F2 renames), and the up and down buttons.
- Motion follows the existing reduced-motion handling (`prefers-reduced-motion: reduce` turns sliding off; the item jumps to its slot).

## Approaches considered

1. **Own small engine, modelled on tms-web's `useDragSort` (chosen).** `croissant-monorepo/apps/tms-web/app/_components/ui/dnd/` (about 440 lines) uses pointer events, a fixed-position overlay copy that follows the pointer, the drop slot computed from live item rects on each move, edge auto-scroll in a rAF loop, a 3px start threshold, and suppression of the click after a drag. We reuse these ideas and add what this app needs: both axes (tms-web only measures Y), long press for touch, sliding siblings with CSS transforms (tms-web relies on framer-motion `layout`, which this app does not have), and committing once on drop (tms-web calls `onReorder` on every move). No dependency; about 300 to 400 lines we own and test.
2. **dnd-kit.** Mature React library with touch sensors with delay, keyboard sorting, screen-reader announcements and vertical and horizontal strategies. Rejected: it would be the first UI dependency (about 40 KB), and its strongest extra (keyboard and screen-reader sorting) is already covered by the arrow buttons we keep. We would still write the commit-on-drop and frame-move logic.
3. Rejected early: native HTML5 drag and drop (no touch support) and SortableJS (mutates the DOM behind React).

Big Boss picked approach 1.

## Decided by Big Boss

- Drag and drop for both layers and frames, for laptop and mobile users, because clicking arrows many times is slow.
- Reordering must work on every device, by drag and by buttons. The "Move frame left/right" buttons, hidden today on narrow screens (`timeline__btn--wide-only`), show on every screen size, so phone and screen-reader users can always move frames. Previous and next frame stay as they are.
- Touch starts a drag with a long press (about 300 ms) on the item, then move. A quick swipe still scrolls; a tap still selects.
- Build our own engine, inspired by tms-web's hand-written drag sort, no library.

## Design

### Gesture

- **Mouse and pen:** press on the item and move more than a small threshold (about 4 px): the drag starts. Release without passing the threshold is a normal click.
- **Touch:** press and hold about 300 ms without moving more than the threshold: the item "lifts" (slight scale and shadow), and a short vibration runs if the device supports it. Moving before the timer ends cancels the long press and lets the native scroll happen. After the lift, moving drags; the list must not scroll natively during the drag.
- **Cancel:** Escape, `pointercancel`, or losing window focus during a drag puts everything back with no change.
- **What can be grabbed:** the whole layer row except its buttons that do other things (visibility, up, down) and the rename input; the whole frame cell. The name button and the frame button are grab surfaces: a click without a drag still selects them.
- **Click after a drag** is suppressed, so a drop does not also select or toggle something.

### Feedback while dragging

- An overlay copy of the item follows the pointer, constrained to the list's axis (vertical for layers, horizontal for frames).
- The original spot shows as an empty slot, and the siblings between the original and the target position slide over by one item size with a CSS transform transition (about 120 ms, existing motion tokens). The dragged item's target slot is where it will land.
- Near the list's scrolling edge, the list auto-scrolls (speed grows closer to the edge), and the target slot keeps updating while the pointer is held still.
- Reduced motion: no sliding transition and no lift animation; the gap still shows.
- Each item shows `cursor: grab`, and `grabbing` during a drag, on fine pointers.

### Commit

- On drop at a new position: one service call, one undo step.
  - Layers: `service.moveLayer(id, toIndex)`, mapping the screen position back to `doc.layers` index order (reversed list).
  - Frames: a new service action `moveFrameTo(from, to)` that moves frame `from` to index `to` across every layer's cels (splice semantics, not swap), keeps the moved frame active, and records one undo step labelled "Move frame". `moveFrame(delta)` stays for the arrow buttons and MCP, and can be built on top of it.
- Drop at the same position, a cancel, or a drag while locked: no service call, no undo step.
- After a frame move, frame previews and the active frame follow the moved frame.

### Locked and empty states

- While the session is locked, items are not draggable (no lift, no grab cursor); a long press or drag attempt shows the existing lock tooltip, the same as the buttons.
- With one layer or one frame, dragging does nothing visible beyond the lift, or is off; builder's call.

### Accessibility

- The arrow buttons stay and keep their keyboard behaviour.
- The engine does not trap focus; after a drop, focus goes to the moved item's main button (name button or frame cell).
- A short polite status message after a drop ("Moved frame 2 to position 12", "Moved layer Sky to position 3") is the builder's call; the arrow buttons already announce nothing today.

### Structure

- A reusable hook in the editor interface layer (for example `use-drag-reorder.ts`) that knows nothing about layers or frames: given the list container, the item count, the axis and an `onDrop(from, to)` callback, it handles pointer and long press, the overlay, slot measurement, auto-scroll, sibling transforms, cancel and click suppression. LayersPanel and Timeline use it with thin adapters.
- `moveFrameTo` in `editor.service.ts`, through the existing `unlessLocked` wrapper, with domain tests.

## Testing

- Service: `moveFrameTo` for forward, backward, same index, out of range, locked, and undo or redo restores the exact cels and active frame; `moveFrame(delta)` behaviour unchanged.
- Hook: pure parts (slot from rects, index mapping for the reversed layer list, threshold and long press timing) as unit tests with fake rects and fake timers.
- Panels: Testing Library with stubbed `getBoundingClientRect`: a mouse drag past the threshold and drop calls the service once with the right indexes; a short press is a click; a touch move before 300 ms does not start a drag; a long press then move does; Escape cancels; locked does nothing; the click after a drop is suppressed.
- Real-browser render check (headless Chromium setup used for the New canvas dialog) of the lift, gap and overlay at desktop and 320px phone sizes.

## Calls made by the designer (Big Boss can override)

- **Selection.** Pressing or dragging never changes the selection. A completed click (no drag) selects as today. After a frame drop, the moved frame becomes the active frame. After a layer drop, the active layer stays as it was, the same as the arrow buttons.
- **Index convention.** `to` is the final index after the item is removed, valid range `0..n-1`, the same as `moveLayer`'s `toSpliced(index, 1).toSpliced(toIndex, 0, item)`. `from === to` makes no call. A one-item list never calls.
- **Changes during a drag.** Starting a frame drag pauses playback. The drag cancels with no change if the item count changes, the session lock turns on, an undo or redo runs, or the document is replaced (AI or MCP edit, open, new). Frames have no id, so a stale `from` must never reach `moveFrameTo`.
- **Settle.** On drop the overlay glides into its slot (about 120 ms) and then disappears as the list re-renders in the new order. With reduced motion it jumps. Frame previews follow the move: remap the cached previews from the old to the new indexes, or invalidate and redraw them; builder's choice, as long as no wrong preview shows after the drop.
- **Grab surfaces.** The engine listens on each `li`. A pointer-down whose target is inside the visibility, up or down buttons, or the rename input, never starts a drag. The name button and the row padding are grab areas. A double-click without movement still renames, and F2 is unchanged.
- **Touch scrolling.** Items keep native scrolling in their list's direction (`touch-action: pan-y` on layer rows, `pan-x` on frame cells) until the long press fires. After the lift, a non-passive `touchmove` listener, registered before any touch starts, calls `preventDefault`, so the list stops scrolling while the drag runs. The native long-press menu and text selection are suppressed on the items. A `pointercancel` before the lift (the browser took the gesture for scrolling) simply ends the long press.
- **Lock feedback.** With a mouse, the existing lock tooltip shows on hover, as today. On touch, a long press on a locked item shows the lock message in the panel's existing status line (`timeline__error` in the Timeline; the Layers panel gets the same polite status line).
- **Target browsers.** Current Chrome, Edge, Firefox and Safari on desktop; Safari on iOS and Chrome on Android. Automated checks are jsdom tests plus a headless Chromium render with touch emulation. iOS Safari's touch handling cannot be automated here, so Big Boss checks it once on a real phone.

## Left to the builder

- Exact threshold (about 4 px), long-press time (about 300 ms), auto-scroll edge size and speed, overlay styling within the design tokens.
- Whether the overlay is a DOM clone or a re-rendered item.
- Whether one-item lists allow the lift.
- Whether to add the polite status message after a drop.
