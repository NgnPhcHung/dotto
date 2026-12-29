# Dotto

A free pixel art editor in your browser, where your AI can draw with you.

**[Try it now](https://dotto.phuchung.hair)**

If you like Dotto, please give it a star on [GitHub](https://github.com/NgnPhcHung/dotto).

![Dotto: a pencil draws a toilet stroke by stroke, then its lid opens and closes](.github/assets/dotto-demo.gif)

## The idea

Dotto is a pixel editor that runs in the browser. You draw by hand, and your AI (Claude) can draw on the same canvas, live. It is your own canvas, on your own page.

There is nothing to install. Click Connect AI, paste one link into Claude, and ask it to draw.

![The Dotto editor with a toilet drawing, its layers, palette and timeline](.github/assets/dotto-editor.png)

## Features

- Drawing tools: pencil, eraser, line, rectangle, fill, color picker, and select (move part of your drawing).
- Layers: add layers and rename them (up to 8 layers).
- Drag to reorder frames and layers.
- Color panel: a color picker, Hex and Alpha fields, your palette (starts with 8 colors, Clear to make your own) and the last 10 colors you used.
- Undo and redo.
- Save and open: save your drawing as a JSON file and open it again later.
- Export to PNG with a scale option.
- Autosave: your drawing is saved in your browser and comes back when you return. It keeps only one drawing.
- Large canvas: width and height each up to 2000 px.
- Frames and timeline (sprite editor): up to 64 frames, onion skin, FPS, and play.
- Export sheet: save all frames in one PNG (a sprite sheet).
- Connect AI: Claude can use every editor feature. You choose if it asks you first before risky steps (see [AI freedom](#ai-freedom)).
- AI drawing mode: Blast (the drawing appears at once) or Realtime (the AI writes the whole drawing first, so the canvas stays empty for a while; then Dotto draws it by hand, stage by stage, with a short pause between stages: sketch, silhouette, outline, colors, shading, details).
- Draw together: up to 4 people draw on one canvas live, peer to peer, with no account. Join with a short room code.
- Brush size: 1 to 32 px for the pencil and eraser (Alt + scroll to change it).

## What's new

The current version is 1.4.1. See [CHANGELOG.md](CHANGELOG.md), or click the "What's new" button (the `/updates` page) on the [live site](https://dotto.phuchung.hair/updates).

## How to use

### Draw by hand

Open [dotto.phuchung.hair](https://dotto.phuchung.hair). Pick a tool and a color, and draw on the canvas. Use Save to download your drawing, or Export PNG to get an image.

### Draw together

1. The host clicks Share, then Start sharing. A room code like `K7Q-4PX` shows.
2. The host sends the code to a guest.
3. The guest clicks Share, types the code under Join a drawing, and clicks Join.

The browsers then connect directly. Up to 4 people can join, the host included. If room codes are not available, the host sees "Sharing is not available, try again" with a Retry button.

To run locally, use `pnpm dev`: room codes work with no setup. Redis is optional: `REDIS_URL=redis://localhost:6379 pnpm dev`.

### Let Claude draw (hosted, no install)

1. Click Connect AI on the page. A help box opens with your private link.
2. Click Copy link.
3. Add the link to your Claude client: see the Claude app or Claude Code part below.

The badge next to the button shows "Waiting for AI". It changes to "AI connected" after the first AI call. Keep the Dotto tab open while Claude draws.

The link is private. Anyone who has it can draw on your page. With "AI decides" (the default, see [AI freedom](#ai-freedom)), they can also use the five tools marked **can ask for OK** in the list below without your OK.

#### Claude app (claude.ai or Claude Desktop)

Works on every plan. The Free plan allows one custom connector.

1. Open Customize > Connectors.
2. Click + Add, then Add custom connector.
3. Paste your link as the URL. If it asks for a sign-in method, choose No sign-in. Save.
4. In a chat, click + > Connectors and turn Dotto on.
5. Keep the Dotto tab open. Ask Claude to draw.

You add the connector only once. It works on claude.ai and in the Claude desktop app. On Team or Enterprise, an Owner adds it in Organization settings > Connectors.

#### Claude Code (CLI)

Run this command with your link:

```
claude mcp add --transport http --scope user dotto <your link>
```

`--scope user` makes it work in all your projects. Without it, it works only in the current project.

To check, run `claude mcp list`, or type `/mcp` in a session.

To remove it, run:

```
claude mcp remove dotto
```

#### Local helper (advanced)

You only need this if you do not want to use the hosted link. Run this inside the project folder:

```
claude mcp add dotto -- pnpm -s --filter @dotto/mcp-server start
```

The `-s` flag is needed because the pnpm banner breaks stdio. In the app, tick "Use the local helper app instead (advanced)" and click Connect AI. Your browser may ask to allow access to devices on your local network. Choose Allow.

If you use the helper with the hosted site, start the helper with `DOTTO_ORIGINS` set to the site address. By default it only accepts localhost.

### AI freedom

You choose if the AI asks you before risky steps. Click the ? button next to Connect AI, and pick one under AI freedom:

- **AI decides** (default): the AI starts a new canvas, opens a drawing, clears the palette, and starts or joins a Draw together room without asking you.
- **Ask me first**: the editor tab shows a dialog before each of these, and nothing happens until you confirm.

### The draw command

The connection has a `draw` command. Use it when you want Claude to draw with the Dotto tools only.

1. Run `/dotto:draw`. Some clients show it as `/mcp__dotto__draw`.
2. In your next message, type what you want to draw.

`dotto` is the name you gave the connection. If you chose another name, the command starts with that name.

### Example prompts

- "Draw a red apple with a green leaf on my canvas."
- "Fill the background with dark blue and add a few yellow stars."
- "Look at what I drew and add a simple shadow under it."

## How it works

```mermaid
flowchart LR
  A[AI client] -->|"POST /api/mcp/token (MCP Streamable HTTP)"| B[Vercel function]
  B -->|push request| R[(Redis list)]
  T[Browser tab] -->|long-poll /api/relay/poll| R
  T -->|run the tool on the canvas| T
  T -->|POST /api/relay/reply| R
  R -->|reply| B
  B --> A
```

The 37 MCP tools. Five of them can ask you first (marked **can ask for OK**). They ask only with "Ask me first" (see [AI freedom](#ai-freedom)): then you must confirm in the editor tab, and if you cancel, or do not answer within 45 seconds, nothing changes.

- `get_document_info`: returns the canvas size, palette, layers, frames, active frame, FPS, onion skin, play state, active layer, color, tool, brush size, undo and redo state, recent colors, the session lock, the AI drawing mode, the zoom (when the canvas is on screen), and the Draw together state (off, hosting, joining, or joined, with the room code).
- `get_region`: reads a rectangle of pixels (up to 64 x 64) from one layer. You can pass a frame number (starting at 1).
- `apply_ops`: draws with pixels, line, rect, and fill operations, and moves pixels with move operations. A batch is all-or-nothing and is one undo step. You can pass a frame number (starting at 1).
- `new_document` (**can ask for OK**): starts a new blank drawing. It replaces the current drawing. Undo brings the old drawing back until the tab is reloaded or closed.
- `add_frame`: adds a blank frame after the active frame.
- `duplicate_frame`: copies the active frame.
- `delete_frame`: deletes the active frame. You cannot delete the only frame.
- `move_frame`: moves the active frame one step left or right.
- `set_active_frame`: selects a frame by its number.
- `set_fps`: sets the playback speed.
- `set_onion_skin`: turns onion skin on or off.
- `set_playing`: starts or stops playback.
- `add_layer`: adds a layer above the active layer (at most 8 layers).
- `delete_layer`: deletes a layer. You cannot delete the only layer. Undo brings it back.
- `rename_layer`: renames a layer (1 to 32 characters).
- `move_layer`: moves a layer one step up or down.
- `set_layer_visible`: shows or hides a layer.
- `set_active_layer`: selects the layer you draw on.
- `undo`: undoes the newest step, like Ctrl+Z.
- `redo`: redoes the newest undone step, like Ctrl+Shift+Z.
- `add_palette_color`: adds a color to the palette.
- `remove_palette_color`: removes a color from the palette.
- `clear_palette` (**can ask for OK**): removes every color from the palette.
- `set_tool`: selects the tool (pencil, eraser, line, rect, fill, picker, or select).
- `set_color`: sets the active color.
- `set_brush_size`: sets the brush size (1 to 32).
- `move_frame_to`: moves a frame to another place in the timeline (frame numbers start at 1).
- `set_zoom`: zooms the canvas (1/16 to 64). The zoom is rounded to a sharp step, like the zoom buttons.
- `pan_view`: moves the view by screen pixels.
- `reset_view`: fits the whole drawing in the canvas, like the 0 key.
- `export_png`: returns the drawing as a PNG image, so the AI can see it. It can be one frame or a sprite sheet of all frames, with a scale (1 to 16) and a background color. With `download`, the editor tab is also asked to save the file (the browser may still block it). A PNG over 1.4 MB is refused and nothing is saved: use a smaller scale.
- `save_document`: saves the drawing as a `drawing.pixel.json` file, like the Save button.
- `open_document` (**can ask for OK**): opens a drawing from the text of a `.pixel.json` file. It replaces the current drawing. Undo brings the old drawing back until the tab is reloaded or closed.
- `start_session` (**can ask for OK**): starts a Draw together room and returns the room code. Anyone with the code can see and change the drawing.
- `join_session` (**can ask for OK**): joins a Draw together room with a room code. The host's drawing replaces yours, and undo cannot bring yours back.
- `end_session`: ends the Draw together session, or stops joining a room.
- `get_drawing_guide`: returns the pixel-art method (palette, shading, outlines, animation and checks). The AI calls it once before its first drawing. It works even when the editor tab is closed.

The view tools need the editor tab open with the canvas on screen. If it is not, they return an error.

## Privacy and limits

- Your drawing stays in your browser. It is saved there (autosave) and is never stored on a server.
- Tool calls and their replies pass through Redis for a short time and expire within 60 seconds. Replies can include pixels the AI reads with get_region and images from export_png. A call can include a drawing file sent with open_document.
- Your private link token is kept in your browser's localStorage.
- Anyone with your link can draw on your page, so keep it private.
- When you draw together, your drawing and cursor go directly to the other people's browsers. With a room code, the server keeps the connection codes (which hold your IP address) for up to 30 minutes, only to pass them between the host and the guests; it never sees the drawing. The browsers share their IP addresses with each other and with Google's STUN server (stun.l.google.com), so they can find a direct link.

## Contributing

Bug reports, ideas and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first.

## License

Dotto uses the [MIT License](LICENSE). The fonts keep their own license, the SIL Open Font License: see [OFL.txt](apps/web/public/fonts/OFL.txt).
