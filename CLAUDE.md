# Initial

- when ever design front-end use claude skill: ui-ux-pro-max

# Work flow (Michelin brigade)

- When Big Boss gives a feature, or a project/task starts: use the project skill `supervisor` (`.claude/skills/supervisor/SKILL.md`). Source of record: `CLAUDE_FLOW_SPEC.md`.
- The main session is the head chef (supervisor). It plans, dispatches, observes and writes the ledger in `.claude/supervisor/ledgers/`. It writes no product code.
- Workers are station chefs: `middle-developer` by default, `senior-developer` for hard logic, architecture, auth, payments, data migrations or multi-module work. Reviewers at the pass: `code-reviewer` + `ponytail:ponytail-review`.
- No limit on parallel workers. Every sub-task with no open dependency and no shared files is dispatched at the same time.
- No dispatch before Big Boss approves the ledger. No item is `done` without the pass.

## Rules for every spawned agent

- Do your own task only. Change only the files in your station.
- Need a file outside your station, or the task is unclear: stop and report. Do not guess.
- A problem outside your task: report it as a note. Do not fix it.
- Clean as you go: no debug logs, temp files, commented-out code, unused imports.
- Never write the ledger. Only the supervisor writes it.
- No git command of any kind.
- When done, report and stop. No extra work.
