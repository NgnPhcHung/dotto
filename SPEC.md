# Idea

the main idea of this project is create an drawable pixel art flatform on browser, that's it
can be export to some images format: png for now i will consider more in the future

# Requirement

## Tech stack

- Front-end only
- Development language: Typescript
- Deployment: Vercel
- Architect: TDD first, agile/scrum
- AI connection: MCP
- Test: vitest
- Framework: React 19 + Vite
- CICD: husky, sonnar lint, biome, github action

## Requirement

- Light weight front-end application
- Have code linter and formater
- SEO 90 score
- No server side rendering, just front-end handle, user access to this application draw and export
- Suport MCP feature, use json format to identify shape, position, color, cordinate:
  -  example, remember this exmaple just sample idea no need to follow exact what is describe:

  ```JSON
     {
     last_modify: iso timestamp,
     x: 100,
     y: 100,
     color: #feabc5
     }

  ```

# How to start

- init github first, use ssh key personal
- Commit -> push -> create PR at each task/bug fix/enhancment
- main branch: main
- develop branch: dev
- repo: https://github.com/NgnPhcHung/pixel_drawer.git

# How this project work

- Based on prioroty, PR can auto merge after `Agent review code` approve if it not `CRITICAL` marked
  - Open: priority meaning, `CRITICAL` marker, auto-merge option (A/B/C), public or private repo

# Decisions (2026-11-28)

Full design: `docs/superpowers/specs/2026-11-28-pixel-drawer-design.md`

| Area          | Decision                                                                                              |
| ------------- | ----------------------------------------------------------------------------------------------------- |
| Canvas size   | User picks width and height, each 1-2000                                                              |
| Layers        | Max 8; add, delete, rename, hide/show, reorder                                                        |
| Frames        | Max 64; frames x w x h <= 16,777,216; layers x frames x w x h <= 32,000,000; 1-30 FPS, default 8      |
| Colors        | Free colors (`#rrggbb` / `#rrggbbaa`); user builds own palette                                        |
| Pixel storage | Sparse 64x64 RGBA tiles per layer, allocated on first paint                                           |
| Saved file    | JSON v2 with `fps`; each layer has one `base64(deflate(RGBA))` cel per frame; v1 opens as 1 frame, 8 FPS |
| AI (MCP)      | Live drawing in the open tab via a local companion server (`npx`, stdio MCP + `ws://127.0.0.1`)       |
| AI tools      | `get_document_info`, `get_region` (max 64x64, hex), `apply_ops` (all-or-nothing batch, one undo step) |
| Rendering     | Viewport canvas with camera (zoom to cursor, grid)                                                    |
| Undo          | Pixel patches per stroke / AI batch                                                                   |
| PNG export    | Pure TypeScript encoder, scale 1-16x                                                                  |
| Autosave      | IndexedDB                                                                                             |
| Browsers      | Chrome, Firefox, Edge                                                                                 |
| Hosting       | Vercel Hobby (free app, no income)                                                                    |
