---
id: atlas.flows
type: flows
status: draft
last_updated: 2026-12-26
---

# FaberSEP Atlas — Flow Map

> **Purpose:** Shows the main flows from the user's words or action to a visible result, what each state means, and who makes each decision. It describes intended behavior. Requirements live in the feature PRDs, and the code that runs a flow is described in `docs/architecture.md`.

---

## 1. Who Decides

Every step and every move below has exactly one owner.

| Owner | Meaning |
| :--- | :--- |
| `code` | The software does it or refuses it on its own. Nobody has to remember it. |
| `prompt` | A text shown to the agent asks for it. Nothing forces it. |
| `agent` | The agent chooses, within the user's request. |
| `person` | A person decides or acts. |
| `external` | A system outside this product does it, such as an AI tool running a hook. |
| `GAP-XX` | Nobody owns it yet. Explained in section 5. |

---

## 2. States

### 2.1 Project Index

```mermaid
stateDiagram-v2
    [*] --> absent
    absent --> fresh: first scan or MCP query
    fresh --> stale: files change
    stale --> fresh: incremental rescan
    fresh --> unreadable: file damaged or schema changed
    unreadable --> fresh: full rebuild scan
```

| State | Meaning | Enters when | Leaves when | Who moves it |
| :--- | :--- | :--- | :--- | :--- |
| `absent` | No index exists yet; `doctor` warns and CLI queries fail. | Project opens before first scan | First scan or MCP query finishes | `person` |
| `fresh` | Index matches tracked files and current schema version. | Scan or rescan finishes | Tracked files change or index breaks | `code` |
| `stale` | Tracked files changed since last scan; `doctor` warns. | Tracked files change on disk | MCP query, `scan`, `--fresh`, or hook rescan finishes | `person` |
| `unreadable` | Stored index is damaged or wrong schema version; `doctor` fails. | Index corrupts or schema changes | Next scan or MCP query rebuilds it | `external` |

**Moves that must not happen**

| Move | Why not | Stopped by | What happens on an attempt |
| :--- | :--- | :--- | :--- |
| `absent` or `unreadable` → answered by a query | Broken or guessed data would mislead the caller. | `code` | Refused with an error asking for `faber-atlas scan`; MCP rebuilds unless `--no-fresh` is set. |
| Home folder or file system root → indexed | Scanning a home folder exposes unrelated files and stalls. | `code` | Refused with a message asking for a project `root`; hooks skip outside any project. |

### 2.2 AI Tool Setup

| State | Meaning | Enters when | Leaves when | Who moves it |
| :--- | :--- | :--- | :--- | :--- |
| `not_configured` | The AI tool has no Atlas server, rules, Scout, or hooks. | Before setup or after `init --undo` | User installs globally and runs `init` | `person` |
| `configured` | The AI tool starts Atlas via the global command with rules and hooks wired. | `faber-atlas init` applies changes | User runs `init --undo`, or the command breaks | `person` |
| `broken` | An AI tool points to a missing binary or old `npx` entry; `doctor` warns or fails. | Global command is removed, moved, or left on `npx` | User reinstalls and runs `init`, or runs `init --undo` | `external` |

**Moves that must not happen**

| Move | Why not | Stopped by | What happens on an attempt |
| :--- | :--- | :--- | :--- |
| `not_configured` → `configured` without the global command | Entries would fail to start or fall back to `npx`. | `code` | Refused with an install message; no files change. |
| `configured` → overwrites non-JSON config or deletes user files on `--undo` | Setup and removal must preserve user settings and files. | `code` | Non-JSON files are skipped with manual steps; existing files get a backup copy; `--undo` removes only Atlas-owned entries. |
| `configured` → manual Codex or Cursor steps skipped unnoticed | Codex setup and Cursor Output Hygiene rules are printed, not written. | `GAP-01` | Nothing stops it; `doctor` does not check Cursor rules or Codex config. |

---

## 3. Flows

### F-01: Ask how code works

**Starts with:** User asks how something works or assigns a multi-file task. **Ends with:** Agent answers or edits using verified locations without broad full-file reads. **Specs:** [01-core-atlas](features/01-core-atlas/prd.md), [03-scout-investigate-events](features/03-scout-investigate-events/prd.md), [06-spec-links](features/06-spec-links/prd.md), [07-python-pack](features/07-python-pack/prd.md).

| Step | Owner |
| :--- | :--- |
| User asks a code question or assigns a multi-file task. | `person` |
| The AI tool runs the turn-start hook (`pre-prompt` in Claude Code, `pre-invoke` in Antigravity). | `external` |
| Atlas attaches matches or Scout routing guidance and starts a background scan if the index is missing or stale. | `code` |
| For open-ended multi-file discovery, the agent delegates to `atlas-scout`; for targeted lookups, it calls `investigate`, `search`, `map`, `flow`, or `brief`. | `prompt` |
| Atlas refreshes changed files incrementally and returns a budgeted answer with chains, spec links, and any partial-coverage note. | `code` |
| The agent reads only narrow line ranges or files it will edit and answers the user. | `agent` |

**If a step is forgotten or fails:** If the agent uses raw search in Claude Code, `pre-grep` attaches Atlas matches without blocking; Cursor and Codex have no hooks and rely on MCP instructions. If a call lacks a project folder, Atlas asks for `root`.

### F-02: Check what a change breaks

**Starts with:** User names a symbol and asks what changing it affects. **Ends with:** Agent reports upstream callers, routes, events, jobs, and tests that reach it. **Specs:** [01-core-atlas](features/01-core-atlas/prd.md), [03-scout-investigate-events](features/03-scout-investigate-events/prd.md), [07-python-pack](features/07-python-pack/prd.md).

| Step | Owner |
| :--- | :--- |
| User asks what changing a named symbol breaks. | `person` |
| The agent calls `impact` directly on that symbol before searching raw text. | `prompt` |
| Atlas refreshes the index incrementally and returns upstream callers, entrypoints, and any callers it could not link statically. | `code` |
| The agent inspects the affected callers and reports the blast radius or updates them. | `agent` |

**If a step is forgotten or fails:** Raw text search can miss event, job, or interface callers across folders. If the symbol is unknown, Atlas returns an error with any partial-coverage note so the agent can locate it with `search`.

### F-03: Run a noisy command

**Starts with:** Agent needs to run tests, a build, a linter, or another verbose command. **Ends with:** Small output prints as is; large output is saved redacted on disk and replaced by a `PASS` line or Preview Card. **Specs:** [05-output-hygiene](features/05-output-hygiene/prd.md).

| Step | Owner |
| :--- | :--- |
| The agent wraps the command with `faber-atlas hygiene run --` (or the opt-in `hygiene hook` rewrites plain commands). | `prompt` |
| Atlas runs the command without a shell, strips formatting, redacts secrets, saves large output locally, and prints small output, a `PASS` line, or a Preview Card. | `code` |
| On a failure, the agent reads only the needed lines from the saved log or delegates a large failure to `atlas-log-scout`. | `prompt` |
| The agent fixes or reports the root causes to the user. | `agent` |

**If a step is forgotten or fails:** Without the wrapper or hook, full output lands in chat; in Antigravity the opt-in hook rewrites only check commands. If the log folder is unwritable or inside the home folder, Atlas prints an in-memory Preview Card and keeps the exit code.

### F-04: Diagnose and repair setup or index

**Starts with:** User suspects Atlas is disconnected, stale, or failing and runs `faber-atlas doctor`. **Ends with:** All checks pass and the index and tool entries are healthy. **Specs:** [02-init-stats-and-doctor](features/02-init-stats-and-doctor/prd.md), [05-output-hygiene](features/05-output-hygiene/prd.md).

| Step | Owner |
| :--- | :--- |
| User runs `faber-atlas doctor` inside a project. | `person` |
| Atlas runs read-only checks on Node, index health, git ignore rules, metrics, Output Hygiene, hooks, and start commands. | `code` |
| User applies the reported fix (`scan`, fixing config or ignore rules, or reinstalling and running `init`). | `person` |
| Atlas rebuilds the index or updates the tool configurations cleanly. | `code` |

**If a step is forgotten or fails:** Unresolved failures can break MCP startup, reject `hygiene run` on bad config, or leave logs untracked by git. Because `doctor` never writes files, running it is always safe.

### F-05: Set up or remove Atlas for AI tools

**Starts with:** User installs `@fabersep/atlas` globally and runs `faber-atlas init` (or `init --undo`). **Ends with:** Selected AI tools are wired with backups (or reverted on `--undo`). **Specs:** [02-init-stats-and-doctor](features/02-init-stats-and-doctor/prd.md), [05-output-hygiene](features/05-output-hygiene/prd.md).

| Step | Owner |
| :--- | :--- |
| User installs `@fabersep/atlas` globally and runs `faber-atlas init` (optionally `--preview`, `--output-hook`, `--agents-md`, or `--undo`). | `person` |
| Atlas checks for the global command, detects AI tools, and opens the tool picker unless flags bypass it. | `code` |
| User selects which AI tools to configure and confirms. | `person` |
| Atlas backs up existing files, writes MCP entries, Scout files, rules, permissions, and hooks, and prints manual steps for Codex and Cursor. | `code` |
| User opens a new chat, chooses "Always allow" on Antigravity's first call, and completes any manual steps. | `person` |
| After upgrading `@fabersep/atlas`, re-running `faber-atlas init` refreshes rules, Scout files, and hooks. | `GAP-02` |

**If a step is forgotten or fails:** Missing the global command stops `init` before any file changes. Skipping printed Codex or Cursor steps leaves those tools without Atlas or Output Hygiene rules (`GAP-01`), and skipping `init` after an upgrade leaves older rules in place (`GAP-02`).

---

## 4. What the Agent Sees

| Text | When the agent sees it | Rules it carries |
| :--- | :--- | :--- |
| MCP instructions & tool schemas (`src/mcp/server.ts`) | Session start and tool load | F-01, F-02: use Atlas before raw search; `map` zoom order; pass `root` if asked. |
| Claude Code rules (`~/.claude/CLAUDE.md`) | Every Claude Code session | F-01, F-02: route to `atlas-scout`, call `impact` directly. F-03: use `hygiene run` and `atlas-log-scout`. |
| Claude Code Scout (`~/.claude/agents/atlas-scout.md`) | When delegated to `atlas-scout` | F-01: start with `investigate` or `search`, batch calls, <= 5 turns, read-only, <= 400 words. |
| Claude Code Log Scout (`~/.claude/agents/atlas-log-scout.md`) | When delegated to `atlas-log-scout` | F-03: grep failures, read narrow ranges, group root causes, <= 200 words, read-only. |
| Antigravity rules (`~/.gemini/GEMINI.md`) | Every Antigravity session | F-01, F-02: invoke `atlas-scout` with MCP and `root`, call `impact` directly. F-03: use `hygiene run` and `atlas-log-scout`. |
| Enrich hooks (`pre-prompt`, `pre-invoke`, `pre-grep`) | New prompt or Claude search | F-01, F-03: attaches matches or Scout routing; reminds to use chains and `hygiene run`. |
| Project rules (`AGENTS.md`, via `--agents-md`) | Sessions in an opted-in repo | F-01, F-02: prefer Atlas MCP tools and reserve full reads for edited files. |

---

## 5. Gaps

| ID | What nobody owns | Effect today |
| :--- | :--- | :--- |
| `GAP-01` | Verifying manual Codex and Cursor setup in F-05 and section 2.2 | Users who miss the printed note get no Atlas MCP in Codex or no Output Hygiene rules in Cursor and Codex, while `doctor` still passes. |
| `GAP-02` | Detecting outdated rules, Scout files, and skills after an upgrade in F-05 | Unless the user remembers to re-run `init` after upgrading, AI tools keep older prompts and Scout instructions silently. |
