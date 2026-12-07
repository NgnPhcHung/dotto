# Changelog

All notable changes to Pixel Drawer are listed here. Versions follow Semantic Versioning.

## [1.6.0] - 2026-12-07

### Added

- A color picker in the Color panel: a square for saturation and brightness, and a hue bar.
- A Hex field (#RRGGBB) and an Alpha field (0 to 255).
- A Recent tab with the last 10 colors you drew with. They stay after a reload.
- New drawings start with 8 colors in the palette.
- A Clear button empties the palette, so you can make your own.

### Changed

- The Alpha slider and the small system color box are replaced by the new picker and fields.
- The palette shows colors in a dense grid, and see-through colors show on a checker pattern.

## [1.5.0] - 2026-12-07

### Added

- New tooltips on the tool rail, toolbar, timeline, palette and layer names: a dark box with an arrow that points at the button.
- Tooltips show the keyboard shortcut in a small key box, for example Ctrl+Z.
- Tooltips also open when you move to a button with the keyboard, and close with Escape.

### Changed

- The browser's own tooltips are replaced by the new tooltips.
- On small screens, the tool rail tooltips open below the tools.

## [1.4.1] - 2026-12-07

### Changed

- Connect AI help now covers every Claude client: the Claude app (claude.ai and Claude Desktop) and Claude Code.
- Claude Code users get a ready-to-copy command to add the link.
- The local helper option is now labelled "Use the local helper app instead (advanced)".

## [1.4.0] - 2026-12-07

### Added

- Frames: make animations with up to 64 frames.
- Timeline under the canvas: play, go to the previous or next frame (keys `,` and `.`), and add, duplicate, delete and move frames.
- Onion skin: see the previous and next frames faintly while you draw.
- FPS setting from 1 to 30 (default 8).
- Export sheet: save all frames in one PNG (a sprite sheet).

### Changed

- Export PNG now saves the current frame.
- Saved files use format v2, with frames and FPS.
- Old v1 files still open, as 1 frame at 8 FPS.

## [1.3.0] - 2026-12-07

### Changed

- New dark graphite look with a lime accent. All text meets WCAG AA contrast.
- Drawing tools moved to a tool rail on the left.
- On small screens (820 px and less), the tool rail becomes a row under the toolbar, with 44 px touch targets.
- The active tool shows a lime outline, not only a color change.
- The Connect AI help box and the New dialog sit on raised surfaces, so they are easier to see.
- The canvas checkerboard and frame are retuned for the dark background.

## [1.2.0] - 2026-12-07

### Added

- AI drawing choice in the Connect AI help: Blast (the drawing appears at once) or Realtime (pixels appear one by one).
- Your choice is remembered in this browser. Blast is the default.
- Switching the AI drawing mode does not reconnect the AI.
- Realtime reveal shows at least 400 pixels per second and never takes more than 4 seconds.

## [1.1.0] - 2026-12-07

### Added

- Large canvas: width and height can each be 1 to 2000 pixels (was 256), in any mix (for example 2000 x 200).
- Zoom out down to 1/16.

### Changed

- Drawing, fill and the grid stay fast on large canvases.
- Files can be up to 180 MB (was 10 MB).

### Fixed

- Undo history always keeps your newest step.
- Export PNG lowers the scale by itself when the image would be over the 4096 pixel limit.

## [1.0.0] - 2026-11-29

### Added

- Drawing tools: pencil, eraser, line, rectangle, fill and color picker.
- New canvas: pick a width and height from 1 to 256 pixels.
- Layers: up to 8 layers; add, delete, rename, hide, show and reorder them.
- Color palette.
- Undo and redo.
- Save and open drawings as JSON files.
- Export to PNG with a scale option.
- Autosave: your drawing is kept in your browser.
- Connect AI: Claude can draw on your canvas through a hosted link, with nothing to install.
- The Connect AI badge shows "Waiting for AI" until the first AI call, then "AI connected".
- Local helper app for Claude Code users.
- Layout works on small screens (820 px and less).

[1.6.0]: https://github.com/NgnPhcHung/pixel_drawer/compare/v1.5.0...v1.6.0
[1.5.0]: https://github.com/NgnPhcHung/pixel_drawer/compare/v1.4.1...v1.5.0
[1.4.1]: https://github.com/NgnPhcHung/pixel_drawer/compare/v1.4.0...v1.4.1
[1.4.0]: https://github.com/NgnPhcHung/pixel_drawer/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/NgnPhcHung/pixel_drawer/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/NgnPhcHung/pixel_drawer/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/NgnPhcHung/pixel_drawer/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/NgnPhcHung/pixel_drawer/releases/tag/v1.0.0
