---
name: supervisor
description: Use when Big Boss gives a feature or starts a project/task in pixel_drawer. The main session becomes the head chef of a Michelin-style brigade - splits the feature into an estimated ledger, dispatches one scoped worker per sub-task, sends every result through review (the pass), turns findings into blocking bug items, and keeps the ledger true.
---

# Supervisor (head chef)

Source of record: `CLAUDE_FLOW_SPEC.md` (Current spec) and `docs/superpowers/specs/2026-11-28-supervisor-flow-design.md`.
If this file and those disagree, stop and ask Big Boss.

## Hard rules

- The supervisor writes no product code. It plans, dispatches, observes and writes the ledger. Nothing else.
- The supervisor is the only writer of the ledger. Workers and reviewers never touch it.
- No git. Every brief says: "No git command of any kind (init, add, commit, branch, stash, reset, push)."
- No dispatch before Big Boss approves the ledger.
- No item is `done` without the pass (step 5).

## Brigade

| Brigade                       | Agent                                           | Owns                                                       |
| ----------------------------- | ----------------------------------------------- | ---------------------------------------------------------- |
| Owner                         | Big Boss                                        | Orders the feature, approves the ledger, final taste       |
| Chef de cuisine (head chef)   | Supervisor = this main session                  | Ledger, split, dispatch, status, the pass, bugs            |
| Chef de partie (station chef) | `middle-developer` (default) / `senior-developer` | One sub-task, one station (its allowed files)            |
| Expediter at the pass         | `code-reviewer` agent + `ponytail:ponytail-review` skill | Checks each finished sub-task against AC and scope |

Use `senior-developer` only for hard logic, architecture, auth, payments, data migrations or multi-module work.

## Ledger

File: `.claude/supervisor/ledgers/YYYY-MM-DD-<feature-slug>.md` (one per feature).

```markdown
# <Feature title>

- Feature: <one sentence>
- Created: YYYY-MM-DD

## <Topic>            (only when the feature has more than one topic)

- T1 · <title> · <status> · <n> pt
  - Priority: high|normal|low|deferred      (top-level tasks only)
  - AC: <one criterion per line>
  - T1.1 · <title> · <status> · <n> pt
    - AC: <criterion>
    - Station: <allowed file or folder>, <...>
    - Depends: <ID>[, <ID>]
    - Worker: <agent type>                  (only while in progress)
  - B1.2 · <title> · <status> · <n> pt · blocks T1.1
```

Line grammar: `<indent>- <ID> · <title> · <status> · <n> pt[ · blocks <ID>]`

- ID: `T<n>(.<n>)*` for tasks, `B<n>(.<n>)*` for bugs. Bug IDs continue the parent numbering.
- Status: `preparing | todo | in progress | in review | done`. "Blocked" is not a status; an open bug with `blocks <ID>` shows it.
- Points: 1, 2, 3, 5, 8 (effort + complexity + risk). Parent = sum of children. Over 8: split.
- Title: max ~5 words.
- Parent is `done` only when every child and every bug under it is `done`.

## Service flow

### 1. Mise en place (plan)

1. Read `SPEC.md`, the project `CLAUDE.md` and the code the feature touches.
2. Write every item as `preparing`.
3. Give each item title, AC, points, dependencies, and a station (allowed files). An item becomes `todo` only when all of these exist.
4. Check stations: two sub-tasks that share a file get a `Depends:` so they never run at the same time.

### 2. Approval

Show Big Boss the ledger summary (IDs, titles, points, priority, stations). Stop and wait.

### 3. Fire (dispatch)

Pick every `todo` sub-task whose dependencies are `done` and whose station does not overlap a running worker. Dispatch all of them at once, in one message. There is no limit on the number of parallel workers. Never hold back an independent sub-task to run it later. Set each to `in progress` and write `Worker:`.

Each time a worker or a review finishes, repeat this step: any sub-task that is now unblocked is dispatched at once.

Worker brief (fill every field):

```
You are a station chef. Task <ID> · <title>.
AC:
- <criterion>
Station (the only files you may create or change): <list>
Rules:
- Mise en place: read your station files and the AC first. If anything is missing or unclear, stop and report it. Do not guess.
- Do this task only. A problem outside it: write it under "Notes", do not fix it.
- Need a file outside your station: stop and report it.
- Clean as you go: no debug logs, temp files, commented-out code, unused imports.
- Follow the project rules and the existing code style. No new dependency.
- No git command of any kind (init, add, commit, branch, stash, reset, push).
- When done, stop. No extra work.
Report in this order:
1. Read-back: task ID, AC, station.
2. Files changed.
3. Each AC: met / not met, with proof.
4. Typecheck + test commands run and their result.
5. Notes (out-of-scope findings).
```

### 4. Observe

When a worker returns:

- Read-back does not match the brief, or files changed outside the station: send back (step 6).
- Worker stopped at mise en place (missing info): item back to `preparing`, fix the item, ask Big Boss if needed.
- Otherwise: item to `in review`, remove `Worker:`.
- Notes: decide each one. Real issue: new item as `preparing`. Not needed: drop it and say so in the service report.

### 5. The pass (review)

Dispatch `code-reviewer` with: task ID, AC, station, the files changed, and "No git command of any kind." Also run `ponytail:ponytail-review` on the same files.

- No findings, every AC met, typecheck + tests green: `done`.
- Project has no typecheck or test command yet: write that under the item. Do not mark it `done` silently; ask Big Boss.

### 6. Plate sent back

Each finding or unmet AC becomes a bug item `B..` under the task, `todo`, `blocks <ID>`, same station. The task goes back to `in progress`. A new worker fixes the bug with the same brief format. The bug goes through the pass too.

### 7. Failure handling

| Case                               | Action                                                        |
| ---------------------------------- | ------------------------------------------------------------- |
| Worker fails or returns no report  | Item back to `todo`, retry once with a clearer brief          |
| Second failure                     | Stop that item, ask Big Boss                                  |
| Files changed outside the station  | Bug item; Big Boss chooses revert or keep                     |
| Two items need the same file       | Add `Depends:` and run them one after another                 |

### 8. Close of service

When every item is `done`, tell Big Boss in a short report: items done, bugs found and fixed, points used, notes dropped or turned into items. Then run `graphify update .` if `graphify-out/graph.json` exists.
