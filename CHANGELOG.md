# Changelog

All notable changes to Dotto are listed here. Versions follow Semantic Versioning.

## [Unreleased]

### Added

- "AI freedom" in the Connect AI help (the ? button). "AI decides" is the new default: the AI starts a new canvas, opens a drawing, clears the palette, and starts or joins a Draw together room without asking you. Choose "Ask me first" to get the dialogs back.

### Changed

- Undo now brings your old drawing back after the AI starts a new canvas or opens a drawing, until you reload or close the tab.
- Realtime AI drawing no longer shows a pencil on the canvas.
- In Realtime, the AI now writes the whole drawing before the first stroke, so the canvas stays empty for a while. Dotto then draws it stage by stage, with a pause of 2 seconds between stages, without stopping to wait for the AI. Undo takes back the strokes of one AI call at a time. A drawing of up to 2 minutes keeps its normal speed; a longer one goes faster.

### Fixed

- In Realtime, your undo or redo now stops an AI drawing that is still being drawn and shows the current picture at once.

## [1.4.1] - 2026-12-27

### Added

- A "Star on GitHub" link in the status bar.
- A preview picture when a Dotto link is shared.

## [1.4.0] - 2026-12-23

### Added

- A new MCP tool, `get_drawing_guide`, gives every AI the full pixel-art method: palette, shading, outlines, animation and checks. The AI is told to call it once before it draws, so you do not need to add a skill by hand. It works even when the editor tab is closed.

### Changed

- Realtime AI drawing now plans the whole picture first, then draws the stages without stopping, and checks the result at the end.
- The share dialog no longer shows long invite or reply codes, only loading and the room code. When sharing is not available, you see "Sharing is not available, try again" with a Retry button.
- A stronger pixel-art guide for the AI: it plans small pictures on a letter grid, checks real pixels, and never invents sizes or layer ids.

### Fixed

- After a guest joins with the room code, the host now sees "Connecting" and the guest's name until the guest is in or the link fails. Before, the host saw nothing and could think Connect did not work.
- The host now waits 45 seconds (was 20 seconds) for a guest's link to open before it shows the failure message.
- Room codes now work in local development with `pnpm dev`, with no setup.
- The AI link now reconnects by itself after a drop, if it has worked before, and after a reload in the same tab.
- While you are away, the tab title now says "The AI needs your OK" at once. If you do not answer in time, the AI is told that the tab was in the background and nothing changed.

## [1.3.0] - 2026-12-23

### Added

- Select tool (M): drag a rectangle on the canvas, then drag the selection to move those pixels on all visible layers. The arrow keys move it too. Press Enter, click outside it or switch tools to place it, or press Esc to cancel.
- Alt + scroll on the canvas changes the brush size.
- Drag to reorder frames in the timeline and layers in the layers panel.
- Connect AI can now do everything the editor can, with 36 tools: drawing, layers, frames, palette, selection and moving, view and playback, files (new, open, save and export) and Draw together (host, join, end). It asks you first before it starts a new drawing, opens a drawing, clears the palette, starts sharing or joins a room.
- A new toilet logo in the browser tab and on the start screen. A short lid animation of about 1 second plays each time the page loads, and a click or key press skips it.
- A toilet lid opens and closes while you wait: exporting, Draw together and waiting for the AI. With reduced motion on, the toilet stays still.
- When you leave the tab for 10 seconds, its title changes to a short fun line. It comes back when you return.

### Changed

- Realtime AI drawing now looks like a person drawing by hand. A pencil sketches first, then draws the outline, the flat colors, the shading and the details, stroke by stroke. Switch to Blast at any time to see the finished drawing. With reduced motion on, it shows at once.
- The AI now learns how to draw step by step, like an artist, when it connects.
- The AI confirm dialog now waits 45 seconds (was 15 seconds) before it closes by itself.
- A more consistent design, and dialogs that work better with keyboards and screen readers.
- The New drawing dialog groups size presets and a custom size. The Export PNG panel shows a preview and the output size.
- Zooming is animated, and the view keeps gliding for a moment after you drag to move it and let go.
- Faster: playback skips onion skin work, the timeline does not update while the tab is hidden, palette and FPS changes do not redraw the whole canvas, and your drawing is saved at once when you hide the tab.

### Fixed

- A guest who joins Draw together now sees a "Connecting" view instead of the raw connection code.

## [1.2.0] - 2026-12-17

### Added

- Room codes for Draw together: the host clicks Start sharing and gets a short code like K7Q-4PX. The guest types it under Join a drawing, and the browsers connect by themselves. No more copying codes back and forth.
- The server only carries the connection codes for a few seconds. The drawing still goes directly between the browsers.

### Changed

- The long invite and reply codes still work. The host sees them only when room codes are not available, and the guest can paste a long invite code into the same Join field.

## [1.1.0] - 2026-12-16

### Added

- Draw together live: up to 4 people (the host and 3 guests) draw on one canvas at the same time. It runs peer to peer in the browser, with no account and no server.
- To start, the host clicks Share and sends an invite code. The guest pastes it and sends back a reply code.
- You see the other people's cursors, with names and colors. The header button shows "Sharing n/4" or "Joined n/4".
- While you share, layers and frames are locked, and undo only changes your own strokes.
- When the host ends the session, guests keep a copy of the drawing.
- Brush size for the pencil and eraser: a square from 1 to 32 pixels. Both tools share one size.

### Changed

- On desktop, the Connect AI status shows as a small dot, with a different shape for each state. Hover it to read the status.

## [1.0.0] - 2026-12-08

### Added

- Drawing tools: pencil, eraser, line, rectangle, fill and color picker.
- Canvas of any size from 1 to 2000 pixels wide and tall. Zoom out down to 1/16.
- Layers: up to 8 layers; add, delete, rename, hide, show and reorder them.
- Frames: make animations with up to 64 frames, with a timeline, onion skin, frame previews and an FPS setting from 1 to 30.
- Color panel with a color picker, Hex and Alpha fields, a Recent tab and a palette you can edit.
- Undo and redo.
- Save and open drawings as JSON files.
- Export the current frame to PNG with a scale option, or all frames as one sprite sheet.
- Autosave: your drawing is kept in your browser.
- Connect AI: Claude can draw on your canvas through a hosted link, with nothing to install, or through a local helper app for Claude Code users.
- AI drawing mode: Blast (the drawing appears at once) or Realtime (pixels appear one by one).
- Your AI can read and draw on frames, manage frames and the timeline, and start a new drawing after you confirm it in the editor tab.
- A draw command: run /dotto:draw, then type what to draw in your next message.
- Dark graphite look with a lime accent, tooltips with keyboard shortcuts, and the pixel font VT323.
- Pinch to zoom and two-finger move on touch screens and trackpads.
- Phone layout on screens 820px wide or less, with a menu, a tool button and sheets for Color and Layers.

[1.1.0]: https://github.com/NgnPhcHung/dotto/releases/tag/v1.1.0
[1.0.0]: https://github.com/NgnPhcHung/dotto/releases/tag/v1.0.0
