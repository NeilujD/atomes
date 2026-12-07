# Issue tracker: Orbit

Issues and specs for this repo live in Orbit, project `atomes` (task keys `ATO-<number>`). Linear (team `CORE`) was the tracker before 2026-12-03: every Linear issue is now an Orbit task, and its description ends with a "Linear" part that names the old key (`CORE-137`) and milestone.

## Access

- Use the Orbit MCP connector (`orbit`, user level) to read and write tasks. Load its tools by name first (ToolSearch `select:mcp__orbit__get_task,mcp__orbit__list_comments`).
- If it is not connected, follow `CLAUDE.md` ("Issue tracker"): a sub-session uses the orchestrator brief; any other session stops and asks the user to check `/mcp`.
- If neither works, stop and tell the user; do not fall back to local files.
- No Orbit CLI, and no script against the Orbit API.

## Labels

`list_labels` lists them. `create_task` and `update_task` set them with `label_ids`; `update_task` replaces the whole set, so send every label the task keeps.

## Milestones and relations

- **Milestone:** set `milestone_id` (from `list_milestones`) with `create_task` or `update_task`.
- **Blockers:** `create_task_relation` with `type: "blocked_by"` (or `blocks`). `list_task_relations` reads them: a `blocks` relation with `direction: "incoming"` is a blocker of the task.

## Conventions

- One Orbit project, `atomes`. Each build-guide phase adds milestones; each milestone is a gate you can check (e.g. "M1 · Signed in").
- The spec of a new phase is an Orbit doc (`create_doc`, `get_doc`). Specs written before the move stay Linear documents, linked from their tasks; read them through the Linear MCP.
- Implementation tickets are tasks in the project, one task per ticket, never one combined task. A ticket that splits in parts uses sub-issues (`parent_task_id`).
- Milestone: the task's `milestone_id`.
- Triage state is an Orbit label (see `triage-labels.md`).
- Blocking: a `blocked_by` relation to each blocker (above). A ticket is unblocked when every blocker is Done (or Cancelled, or Duplicate). Never start a blocked ticket: fetch the ticket, then each blocker, and if a blocker is open, stop and ask the user. For a migrated task, the old Linear relations are not in Orbit: search the old keys (`list_tasks` with `query: "CORE-226"`) when the description names them.
- Comments and conversation history are Orbit task comments (`list_comments`, `create_comment`).
- Branch names include the task key (e.g. `ato-12-to-buy-list`).

## When a skill says "publish to the issue tracker"

Create the tasks in the Orbit project `atomes` through the Orbit MCP, status Backlog, with their triage label in `label_ids`.

## When a skill says "fetch the relevant ticket"

Fetch the Orbit task by key (`get_task` with `ATO-12`). The user normally passes the key or URL. An old `CORE-12` key: `list_tasks` with `query: "CORE-12"`.

## Wayfinding operations

Used by `/wayfinder`.

- **Map**: an Orbit doc for the phase (Notes / Decisions-so-far / Fog).
- **Child ticket**: a task in the project, with the question in the body. The first body line records the type (`research`/`prototype`/`grilling`/`task`).
- **Blocking**: a `blocked_by` relation. A ticket is unblocked when every blocker is Done.
- **Frontier**: open, unblocked, unassigned tasks in the project; lowest task number wins.
- **Claim**: assign to yourself (`get_me` user id) and set "In Progress" before any work.
- **Resolve**: post the answer as a comment, set "Done", then append a gist + link to Decisions-so-far in the map doc.
