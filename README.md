# Pixel Drawer

A free pixel art editor in your browser, where your AI can draw with you.

Live site: https://pixeldrawer-e2ke.vercel.app

## The idea

Pixel Drawer is a pixel editor that runs in the browser. You draw by hand, and your AI (Claude) can draw on the same canvas, live. It is your own canvas, on your own page.

There is nothing to install. Click Connect AI, paste one link into Claude, and ask it to draw.

## Features

- Drawing tools: pencil, eraser, line, rectangle, fill, and color picker.
- Layers: add layers and rename them (up to 8 layers).
- Color panel: a color picker, Hex and Alpha fields, your palette (starts with 8 colors, Clear to make your own) and the last 10 colors you used.
- Undo and redo.
- Save and open: save your drawing as a JSON file and open it again later.
- Export to PNG with a scale option.
- Autosave: your drawing is saved in your browser and comes back when you return. It keeps only one drawing.
- Large canvas: width and height each up to 2000 px.
- Frames and timeline (sprite editor): up to 64 frames, onion skin, FPS, and play.
- Export sheet: save all frames in one PNG (a sprite sheet).
- Connect AI: let Claude draw on your canvas.
- AI drawing mode: Blast (the drawing appears at once) or Realtime (pixels appear one by one).

## What's new

The current version is 1.6.0. See [CHANGELOG.md](CHANGELOG.md), or click the "What's new" button (the `/updates` page) on the live site.

## How to use

### Draw by hand

Open the live site. Pick a tool and a color, and draw on the canvas. Use Save to download your drawing, or Export PNG to get an image.

### Let Claude draw (hosted, no install)

1. Click Connect AI on the page. A help box opens with your private link.
2. Click Copy link.
3. Add the link to your Claude client: see the Claude app or Claude Code part below.

The badge next to the button shows "Waiting for AI". It changes to "AI connected" after the first AI call. Keep the Pixel Drawer tab open while Claude draws.

The link is private. Anyone who has it can draw on your page.

#### Claude app (claude.ai or Claude Desktop)

Works on every plan. The Free plan allows one custom connector.

1. Open Customize > Connectors.
2. Click + Add, then Add custom connector.
3. Paste your link as the URL. If it asks for a sign-in method, choose No sign-in. Save.
4. In a chat, click + > Connectors and turn Pixel Drawer on.
5. Keep the Pixel Drawer tab open. Ask Claude to draw.

You add the connector only once. It works on claude.ai and in the Claude desktop app. On Team or Enterprise, an Owner adds it in Organization settings > Connectors.

#### Claude Code (CLI)

Run this command with your link:

```
claude mcp add --transport http --scope user pixel-drawer <your link>
```

`--scope user` makes it work in all your projects. Without it, it works only in the current project.

To check, run `claude mcp list`, or type `/mcp` in a session.

To remove it, run:

```
claude mcp remove pixel-drawer
```

#### Local helper (advanced)

You only need this if you do not want to use the hosted link. Run this inside the project folder:

```
claude mcp add pixel-drawer -- pnpm -s --filter @pixel-drawer/mcp-server start
```

The `-s` flag is needed because the pnpm banner breaks stdio. In the app, tick "Use the local helper app instead (advanced)" and click Connect AI. Your browser may ask to allow access to devices on your local network. Choose Allow.

If you use the helper with the hosted site, start the helper with `PIXEL_DRAWER_ORIGINS` set to the site address. By default it only accepts localhost.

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

The MCP tools:

- `get_document_info`: returns the canvas size, palette, and layers.
- `get_region`: reads a rectangle of pixels from one layer.
- `apply_ops`: draws with pixels, line, rect, and fill operations. A batch is all-or-nothing and is one undo step.

Main limits:

- Canvas: width and height each 1 to 2000 (any mix, such as 2000 x 200). One cel (one layer in one frame) is up to 21,400,000 characters in the file and a file is up to 180 MB.
- Layers: up to 8. Layer name: up to 32 characters.
- Frames: up to 64. Frames x width x height is at most 16,777,216, and layers x frames x width x height is at most 32,000,000. FPS: 1 to 30 (default 8).
- Saved file: JSON format v2 with `fps` and one cel per frame in each layer. A v1 file still opens as 1 frame at 8 FPS.
- Palette: up to 256 colors.
- One `apply_ops` batch: up to 1,000 operations and 65,536 points in total.
- `get_region`: up to 64 x 64 pixels.
- File size limit: 180,000,000 bytes.

## Development

Requirements: Node 24 or newer, and pnpm 10.34.3 (set in `packageManager`).

```
nvm use
corepack enable
pnpm install
pnpm dev
```

`nvm use` reads `.nvmrc` (Node 24). `pnpm dev` starts the editor at http://localhost:5173. The hosted Connect AI link needs the Vercel functions and Redis, so locally use the local helper (see Local helper above).

Other commands:

```
pnpm test
pnpm lint
pnpm typecheck
pnpm build
```

Project structure:

- `apps/web`: the web app (editor, export, and the AI bridge).
- `packages/contract`: shared schemas, tool definitions, and limits.
- `packages/mcp-server`: the local helper app for Claude Code.
- `api`: the Vercel functions (`/api/mcp/<token>` and the `/api/relay` endpoints).

## Deploy your own

1. Create a Vercel project from this repository. `vercel.json` sets the install and build commands.
2. Add a Redis database and set its URL in the `REDIS_URL` environment variable. `KV_URL` and `DRAW_PIXEL_REDIS_URL` are also accepted.

```
REDIS_URL=rediss://default:<password>@<host>:<port>
```

The URL must start with `redis://` or `rediss://`.

## Privacy and limits

- Your drawing stays in your browser. It is saved there (autosave) and is never stored on a server.
- Tool calls and their replies pass through Redis for a short time and expire after 60 seconds. Replies can include pixels the AI reads with get_region.
- Your private link token is kept in your browser's localStorage.
- Anyone with your link can draw on your page, so keep it private.
