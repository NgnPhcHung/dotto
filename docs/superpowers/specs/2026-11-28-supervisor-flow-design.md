# Supervisor flow — design

Source: `CLAUDE_FLOW_SPEC.md` (Current spec). Ledger format A picked by Big Boss.
Not committed: git is forbidden by the global CLAUDE.md.

## Intent

When Big Boss gives a feature, one skill (`supervisor`) breaks it into an estimated,
prioritised checklist (the ledger), runs implementation and review per item through
subagents, turns review findings into blocking bug items, and keeps the ledger true.
A side pane (`/supervisor-panel`) shows the newest ledger live, colored by status.

- Goals: fast scan (short titles, colors), honest status, every item has AC + points.
- Non-goals: sprints across features, velocity charts, multi-user editing, item history.
- Anti-goals: in-session implementation, any git step, a ledger that says "done" while tests fail.

## 1. Waterfall — what Big Boss sees down to storage

```mermaid
flowchart TD
  USER["Big Boss · gives a feature<br/>chat prompt"]
  SKILL["Skill · supervisor<br/>.claude/skills/supervisor/SKILL.md"]
  DEV["Agents · middle-developer / senior-developer<br/>~/.claude/agents/*.md"]
  REV["Review · code-reviewer agent + ponytail-review skill"]
  LEDGER[("Store · ledger markdown<br/>.claude/supervisor/ledgers/YYYY-MM-DD-&lt;feature&gt;.md")]
  PANE["Pane · /supervisor-panel mod<br/>~/.claude/dev-mods/&lt;session&gt;/supervisor-panel/hooks/register.tsx"]

  USER --> SKILL --> DEV --> REV
  SKILL -->|"only writer"| LEDGER
  PANE -->|"$.fs.list + $.fs.read every 1s"| LEDGER
  style SKILL fill:#c62828,color:#fff
  style LEDGER fill:#c62828,color:#fff
  style PANE fill:#c62828,color:#fff
```

Red = new. Everything else already exists.

## 2. Flow

### AS-IS

```mermaid
sequenceDiagram
  participant B as Big Boss
  participant C as Claude
  B->>C: feature
  C->>B: brainstorm / plan
  B->>C: approve
  C->>C: dispatch tasks (no shared status, no estimate, no live view)
```

### TO-BE

```mermaid
sequenceDiagram
  participant B as Big Boss
  participant S as supervisor skill
  participant L as ledger.md
  participant D as developer agent
  participant R as reviewers
  participant P as panel
  B->>S: feature
  S->>L: write items as "preparing"
  S->>L: each item gets title, AC, points, deps -> "todo"
  S->>B: ledger summary, wait for approval
  B->>S: approve
  loop each sub-task in dependency order
    S->>L: "in progress"
    S->>D: brief (no git) -> returns changed files
    S->>L: "in review"
    S->>R: changed files + AC
    alt findings
      S->>L: add bug B.. "todo" with "blocks T.."
    else clean, typecheck + tests green
      S->>L: "done"
    end
  end
  P-->>L: re-read every 1s
```

### Item lifecycle

```mermaid
stateDiagram-v2
  [*] --> preparing
  preparing --> todo: title + AC + points + deps
  todo --> in_progress: dispatched
  in_progress --> in_review: developer reports done
  in_review --> done: no findings, typecheck + tests green
  in_review --> in_progress: open bug blocks it, fix dispatched
  done --> [*]
```

"Blocked" is not a status: a task with any open bug (`status != done`) whose line says
`blocks <id>` is drawn with a red `blocked` badge.

## Ledger format (option A)

One file per feature: `.claude/supervisor/ledgers/YYYY-MM-DD-<feature-slug>.md`.
Newest ledger = the file with the latest `mtimeMs`.

```markdown
# Login system

- Feature: Users sign in with email and password
- Created: 2026-11-28

## Auth

- T1 · Login system · in progress · 8 pt
  - Priority: high
  - AC: valid credentials open the dashboard
  - AC: wrong password shows an error, no session
  - T1.1 · Setup Docker · done · 3 pt
  - T1.2 · Login form · in progress · 3 pt
    - AC: form validates email
    - Depends: T1.1
  - T1.3 · Session API · in review · 2 pt
  - B1.4 · Error not shown · todo · 1 pt · blocks T1.2
```

Line grammar (an item line):

```
<indent>- <ID> · <title> · <status> · <n> pt[ · blocks <ID>]
ID     = T<n>(.<n>)* | B<n>(.<n>)*
status = preparing | todo | in progress | in review | done
n pt   = 1 | 2 | 3 | 5 | 8   (optional on bugs)
```

Meta lines under an item: `- Priority: high|normal|low|deferred` (top-level tasks only),
`- AC: <text>` (one per criterion), `- Depends: <ID>[, <ID>]`.
`## <Topic>` headings are optional (only when the feature has more than one topic).

Rules the skill enforces:
- Parent points = sum of its sub-task points. Over 8: split the parent.
- Title: max ~5 words.
- Parent status: `done` only when every child and every bug under it is `done`.
- Bug ID continues the parent's numbering (`B1.4` after `T1.3`).

## Colors

| Status | Color | Terminal |
|---|---|---|
| preparing | gray | `gray` |
| todo | blue | `blue` |
| in progress | yellow | `yellow` |
| in review | purple | `magenta` |
| done | green | `green` |
| blocked (badge) | red | `red` |

## 3. Impact

| Layer | File | From | To | Blast radius |
|---|---|---|---|---|
| Skill | `pixel_drawer/.claude/skills/supervisor/SKILL.md` | none | process, ledger grammar, dispatch + review rules | new file, this project only |
| Store | `pixel_drawer/.claude/supervisor/ledgers/` | none | one `.md` per feature | new folder |
| Pane | `~/.claude/dev-mods/<session>/supervisor-panel/.claude-plugin/plugin.json` | none | mod manifest | new |
| Pane | `.../supervisor-panel/hooks/hooks.json` | none | `{ "modules": ["./register.tsx"] }` | new |
| Pane | `.../supervisor-panel/hooks/register.tsx` | none | `/supervisor-panel` command, `Pane` render, 1s poll, line parser | new, ~120 LOC |
| Pane | `.../supervisor-panel/types/index.d.ts` | none | `PluginState` for parsed ledger atom | new |
| Pane | `.../supervisor-panel/hooks/parse-ledger.test.ts` | none | parser self-check | new |

No existing file changes. Existing agents (`middle-developer`, `senior-developer`,
`code-reviewer`) and the `ponytail:ponytail-review` skill are used as they are.

## 4. Approaches

| # | Ledger format | Trade-off | Picked |
|---|---|---|---|
| A | One markdown file per feature | Readable raw, matches spec sample; line parser can miss a bad line | yes |
| B | One JSON file per feature | Safe parse; hard to read raw, one bad comma blanks the panel | no |
| C | One file per item (beans style) | No edit collisions; many files, bigger parser | no |

Panel: a Claude Code mod pane, because the plugin-authoring guide says a panel kept
beside the chat is a mod, not an artifact page. A static HTML page cannot poll local files.

## Decisions made by Claude (check these)

1. Skill is project-level (`pixel_drawer/.claude/skills/`), not global.
2. Approval gate after the ledger is written and before the first dispatch (global CLAUDE.md: dispatch only after plan approval).
3. Dispatch granularity: one developer dispatch per sub-task; review per sub-task (the spec sample shows a sub-task `in review`).
4. Agent choice per sub-task: `middle-developer` by default, `senior-developer` for architecture, auth, payments, data migrations, multi-module work.
5. Only the supervisor (main session) writes the ledger. Subagents never touch it: no edit collisions.
6. No git, so reviewers get the list of changed files the developer reports, not a diff.
7. "Done" needs typecheck + tests green; the skill reads `package.json` for the commands. If the project has none yet, the skill says so in the ledger item and does not mark it done silently.
8. Panel reads the newest ledger by `mtimeMs`; lines that do not match the grammar show as one gray "unparsed line" row, never dropped silently.
9. Mod lives in this session's dev-mods folder. Other sessions need `claude --plugin-dir <folder>` or a repo install later.

## Left to the builder

- Pane layout details (indent, column widths, totals row "done pt / total pt").
- Exact wording of the developer and reviewer briefs inside `SKILL.md`.

## 5. Verification

- [ ] `claude plugin validate <mod folder>` passes — fails if manifest or hooks are wrong.
- [ ] `tsc -p <mod folder>` clean — fails on wrong `$` API use.
- [ ] `claude plugin test <mod folder>`: parser test feeds the spec sample and asserts 9 items, statuses, points, `B1.4` marks `T1.2` blocked, one bad line becomes "unparsed".
- [ ] Manual: `/supervisor-panel` opens the pane; edit a status in the sample ledger, the color changes within ~1s.
- [ ] Manual: give the supervisor a tiny feature (e.g. "add a clear-canvas button"); the ledger is written as `preparing` -> `todo`, the flow stops for approval, no git command runs.
