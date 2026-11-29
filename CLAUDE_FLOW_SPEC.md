# Task / progress implementation flow

## Expectations (original)

### 1. Rules

create supervisor skill, when i give you a feature, use check list of agile method apply sprint to estimate complexity, efforts,
paraphase it in to topics(s)(if needed), then under each topic(s) create sub/small taskes for them, then start implement
after done each implement for each task, dispatch reviewer (can use ponytail-review) to review code, UI,
if discover bug(s) create another item unter that check list to block that item and fix bugs or things does not matching Acceptant critera
Each task/ check list created have to have it own short title for me to quick sumaries

### 2. Statuses

each items/tasks have some status:

preparing - AI agent writing task
todo - pending waiting to be implement
in progress - implementing
in review - AI agent is reviewing this
done - done

Each statuses have it own color to easy to visualize

### 3. Sample

- [ ] Task 1: Implemen login system for NASA - in progress
  - Task 1.1: SETUP Docker abc xyz yyy xxx - pending
  - Task 1.2 - in progress
  - Task 1.3 - in review
- [ ] Task 2 - Done
  - Task 2.1 Done
  - Task 2.2 Done
  - Bug 2.3 Done

### 4. Visualize

- Lets create an observe panel that i can observe these check list and item

### 5. Inspire

https://github.com/hmans/beans

### 6. Supervisor (master chef)

when project start, task start, create super visider/like master chef to manage spawned agents
each agent have there own business like agent A cut onion, agent B clean vegetable, agent C prepare spicies and once their job done is done, do no more out of scope of task,
master chef observe all of them,

### 7. Michelin kitchen

like all of AI client, work like they are workin in michelin restaurant

### 8. Parallel

no limit number of agent work in paralle
if task does not depend each order can dispatch multiple agent

## Current spec

### 1. Rules

Create a supervisor skill. When I give you a feature:

- Estimate each item in story points (1, 2, 3, 5, 8). Points cover effort + complexity + risk. Over 8: split it.
- Give each top-level task a priority: high | normal | low | deferred.
- Paraphrase the feature into topic(s) if needed, then tasks under each topic, then small sub-tasks.
- After each task is implemented, dispatch a reviewer (code-reviewer + ponytail-review) to check code, UI and acceptance criteria (AC).
- Each bug or unmet AC becomes a bug item under that task. It blocks the task until it is fixed.
- Every item has a short title so I can scan it fast.

### 2. Statuses

| Status      | Meaning                                              |
| ----------- | ---------------------------------------------------- |
| preparing   | AI agent is writing the task                         |
| todo        | Ready (has title, AC, points, dependencies), waiting |
| in progress | Being implemented or fixed                           |
| in review   | AI reviewer is checking it                           |
| done        | Every AC met, typecheck + tests green, no open bug   |

Each status has its own color. "Blocked" is not a status: an open bug with `blocks <id>` shows that task as blocked.

### 3. Sample

- T1 · Login system · in progress · 8 pt
  - Priority: high
  - T1.1 · Setup Docker · done · 3 pt
  - T1.2 · Login form · in progress · 3 pt
  - T1.3 · Session API · in review · 2 pt
- T2 · Logout · done · 3 pt
  - Priority: normal
  - T2.1 · Logout button · done · 1 pt
  - T2.2 · Clear session · done · 2 pt
  - B2.3 · Token not cleared · done · blocks T2

### 4. Visualize

An observe panel (`/supervisor-panel`) shows the newest ledger live.

### 5. Supervisor (master chef)

When a project or a feature starts, the session creates one supervisor. It manages every spawned agent.
All agents work like the brigade of a Michelin restaurant: fixed roles, fixed stations, one standard for every plate.

| Brigade                       | Agent                                           | Owns                                                       |
| ----------------------------- | ----------------------------------------------- | ---------------------------------------------------------- |
| Owner (orders the menu)       | Big Boss                                        | Gives the feature, approves the plan, does the final taste |
| Chef de cuisine (head chef)   | Supervisor (main session)                       | Ledger, task split, dispatch, status, the pass, bugs       |
| Chef de partie (station chef) | Worker: `middle-developer` / `senior-developer` | One task only, at one station (its allowed files)          |
| Expediter at the pass         | Reviewer: `code-reviewer` + `ponytail-review`   | Checks each finished task (the plate) before it is `done`  |

Kitchen standards:

| Kitchen rule                    | Meaning for agents                                                                                                                           |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Mise en place (prepare first)   | Before coding, the worker reads its allowed files and AC. Something missing: it stops and reports. Item goes back to `preparing`.            |
| "Oui, Chef" (read-back)         | The worker report starts with a read-back: task id, AC, allowed files. The supervisor compares it with the brief. A mismatch fails the task. |
| One station, one cook           | Two workers never change the same files at the same time.                                                                                    |
| Clean as you go                 | No debug logs, temp files, commented-out code or unused imports left behind.                                                                 |
| Same plate every time           | Follow the project rules and the existing code style. No new library without asking Big Boss.                                                |
| Nothing leaves without the pass | No item becomes `done` without reviewer approval and a supervisor check.                                                                     |
| Plate sent back                 | Rejected work becomes a bug item. A new worker fixes it, at the same station, with the same scope.                                           |
| Close of service                | When every item is `done`, the supervisor writes a short service report: items done, bugs found, points used.                                |

Supervisor rules:

- Writes no code itself. It only plans, dispatches, observes and updates the ledger.
- Spawns one worker per sub-task. Default worker: `middle-developer`. Hard logic, auth, payments, data migrations or multi-module work: `senior-developer`.
- Each worker brief has: task id, title, AC, allowed files, and "no git, no work outside this task".
- No limit on parallel workers. Every sub-task with no open dependency and no shared files is dispatched at the same time.
- A sub-task with an open dependency stays `todo`. Two sub-tasks that share a file get a dependency, so they run one after another.
- Observes every worker: moves its item `todo` → `in progress` on dispatch, → `in review` when the worker reports done.
- Sends each finished task to the reviewer. A failed AC or a scope break becomes a bug item that blocks the task, and a new worker fixes it.

Worker rules:

- Does its own task only. Like cook A only cuts onions.
- Touches only its allowed files. Needs another file: stops and asks the supervisor.
- Finds a problem outside its task: reports it as a note, does not fix it. The supervisor decides if it becomes a new item.
- When done: reports files changed, AC checked one by one, and typecheck + test result. Then stops. No extra work.

Failure handling:

| Case                               | Supervisor action                                                              |
| ---------------------------------- | ------------------------------------------------------------------------------ |
| Worker fails or returns no report  | Item back to `todo`, retry once with a clearer brief                           |
| Second failure                     | Stop that task, ask Big Boss                                                   |
| Worker changed files outside scope | Reviewer opens a bug item, the change is reverted or kept by Big Boss's choice |
| Two workers need the same file     | Run them one after another, not in parallel                                    |

The observe panel shows which worker owns each `in progress` item.

### 6. Inspire

https://github.com/hmans/beans
