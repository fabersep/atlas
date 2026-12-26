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

Every step and move below has one owner.

| Owner | Meaning |
| :--- | :--- |
| `code` | Software does or refuses it. |
| `prompt` | Agent-facing text asks for it. Nothing forces it. |
| `agent` | Agent chooses within the user's request. |
| `person` | A person decides or acts. |
| `external` | Outside system acts (AI host, OS, git, npm). |
| `GAP-XX` | Nobody owns it yet (section 5). |

---

## 2. States

### 2.1 Project Index

```mermaid
stateDiagram-v2
    [*] --> absent
    absent --> fresh: scan
    fresh --> stale: edit
    stale --> fresh: rescan
    fresh --> unreadable: corrupt/schema
    unreadable --> fresh: rebuild
    fresh --> absent: delete
```

| State | Meaning | Enters when | Leaves when | Who moves it |
| :--- | :--- | :--- | :--- | :--- |
| `absent` | No local index | Unscanned or deleted | MCP query or scan | `person` |
| `fresh` | Matches schema, version, disk | Scan completes | Edit, upgrade, damage, delete | `code` |
| `stale` | Behind disk or minor release | Edit or minor upgrade | MCP, `--fresh`, scan, hook | `external` |
| `unreadable` | Corrupt JSON or old schema | Damage or schema bump | Scan rebuilds | `external` |

**Moves that must not happen**

| Move | Why not | Stopped by | What happens on an attempt |
| :--- | :--- | :--- | :--- |
| `absent` → `fresh` on home or `/` (MCP, hooks, Desktop) | Maps unrelated files | `code` | MCP asks `root`; hooks skip; Desktop refuses |
| Read wrong-schema `unreadable` | Wrong answers | `code` | Refused with rescan error |
| Expose partial index write | Truncated JSON | `code` | Atomic rename; MCP queues calls |

### 2.2 Offloaded Command Log

```mermaid
stateDiagram-v2
    [*] --> in_memory
    in_memory --> [*]: small
    in_memory --> active: offload
    active --> saved: exit
    active --> stale: killed
    saved --> pruned: limits
    stale --> pruned: cleanup
    pruned --> [*]
```

| State | Meaning | Enters when | Leaves when | Who moves it |
| :--- | :--- | :--- | :--- | :--- |
| `in_memory` | Memory only, no writes | `hygiene run` starts | Offloads (`active`) or prints small (Final) | `code` |
| `active` | Open partial log | Exceeds limits, binary, or signal | Exits (`saved`) or killed (`stale`) | `code` |
| `saved` | Finalized disk log | Exit or signal handled | Pruned over count/MB limits | `code` |
| `stale` | Orphaned partial log | OS kills wrapper | Cleanup deletes dead owner's log | `external` |
| `pruned` | Deleted | Retention cleanup | Final | `code` |

**Moves that must not happen**

| Move | Why not | Stopped by | What happens on an attempt |
| :--- | :--- | :--- | :--- |
| `in_memory` → `active` without git ignore or in home | Leaks logs | `code` | In-memory card with warning |
| `active` → `pruned` by parallel run | Deletes live log | `code` | Skipped while owner lives |
| Unredacted secret written to `active` | Kill leaks secret | `code` | Redacted before disk write |

### 2.3 AI Tool Setup (Automated Tools)

| State | Meaning | Enters when | Leaves when | Who moves it |
| :--- | :--- | :--- | :--- | :--- |
| `unconfigured` | No Atlas entries | Before setup or `--undo` | `init` runs | `code` |
| `configured` | Current entries, prompts, hooks | `init` writes with backups | Upgrade, broken path, `--undo` | `code` |
| `outdated` | Legacy `npx`, old hook, stale prompts | Upgrade without `init` | `init` or `--undo` | `external` |
| `broken` | Node or Atlas path missing | Node change or uninstall | Reinstall + `init`, or `--undo` | `external` |

**Moves that must not happen**

| Move | Why not | Stopped by | What happens on an attempt |
| :--- | :--- | :--- | :--- |
| `unconfigured` → `configured` without global binary | Uses `npx` over network | `code` | Exits 1 with install hint; no writes |
| Overwrite commented or invalid JSON | Breaks user config | `code` | Untouched; manual entry printed |
| `configured` → `unconfigured` deleting user items | Must remove only Atlas | `code` | Removes marked items; restores backups |

---

## 3. Flows

### F-01: Ask how code works, find a bug, or look up a spec ID

**Starts with:** Code question, bug report, multi-file task, or spec ID. **Ends with:** Verified pointers, call/event/job chains, and spec links. **Specs:** [01-core-atlas](features/01-core-atlas/prd.md), [03-scout-investigate-events](features/03-scout-investigate-events/prd.md), [06-spec-links](features/06-spec-links/prd.md), [07-python-pack](features/07-python-pack/prd.md).

| Step | Owner |
| :--- | :--- |
| Ask about code, a bug, or a spec ID | `person` |
| Host fires prompt hook (`pre-prompt` or `pre-invoke`) | `external` |
| Hook adds matches (or Antigravity Scout line) and hygiene reminder; starts background scan if missing/outdated | `code` |
| Route open-ended multi-file discovery to Scout; skip for named files, literals, or local edits | `prompt` |
| Host runs Scout with read-only tools | `external` |
| Scout runs <=5 parallel turns (text-search fallback) and returns <=400 words with coverage note | `prompt` |
| Know from runtime instructions to pass a spec ID to `search` or `investigate` | `GAP-03` |
| Choose Atlas tools and terms (`investigate`, `search`, `map`, `brief`, `neighborhood`, `flow`) | `agent` |
| Pass absolute `root` when host starts Atlas outside workspace | `prompt` |
| MCP resolves root, rescans changes, returns matches/chains/specs/coverage, caps size, logs metrics | `code` |
| On Claude Code `Grep`/`grep`/`rg`, host fires search hook | `external` |
| Search hook refreshes small stale index (or warns and scans in background) without blocking | `code` |
| Read targeted ranges during discovery; full-read only files to edit | `prompt` |

**If a step is forgotten or fails:** Skipping Atlas uses normal search (enriched in Claude Code). Missing `root` outside a project asks to retry with `root`. Syntax errors keep partial symbols with a coverage note; corrupt indexes rebuild.

### F-02: Check what changing a symbol breaks

**Starts with:** Question about what changing a named symbol breaks, or `impact`. **Ends with:** Upstream callers, entrypoints, and possible unlinked callers. **Specs:** [01-core-atlas](features/01-core-atlas/prd.md), [03-scout-investigate-events](features/03-scout-investigate-events/prd.md), [07-python-pack](features/07-python-pack/prd.md).

| Step | Owner |
| :--- | :--- |
| Ask what changing a named symbol breaks | `person` |
| Call `impact` directly before text search, skipping Scout | `prompt` |
| Rescan changes (MCP or `--fresh`), trace callers/entrypoints, list <=6 possible callers, cap MCP size | `code` |
| Inspect callers and tests to plan edits | `agent` |

**If a step is forgotten or fails:** Unknown symbols error (with coverage note) and fall back to `search`. Top-level calls are unrecorded; `impact` notes this when empty.

### F-03: Run tests, builds, or verbose commands

**Starts with:** Test, build, lint, CI log, or large CLI command. **Ends with:** Clean small output, `PASS` line, or Preview Card with redacted disk log. **Specs:** [05-output-hygiene](features/05-output-hygiene/prd.md).

| Step | Owner |
| :--- | :--- |
| Wrap single verbose commands in `faber-atlas hygiene run --`; keep chains, pipes, redirects unwrapped | `prompt` |
| With opt-in `--output-hook`, host fires `hygiene hook` | `external` |
| Hook rewrites eligible single commands (check commands only in Antigravity) without approving | `code` |
| Wrapper resolves git root, validates config, spawns without shell (stdin closed), strips ANSI, redacts, prints small output | `code` |
| On large/binary/interrupted runs, checks git ignore, writes capped log, drains, prunes, logs metrics, prints `PASS`/card, keeps exit code | `code` |
| Grep or read saved log ranges instead of re-running | `prompt` |
| Delegate large failures or CI logs to read-only Log Scout (<=200-word root-cause report) | `prompt` |

**If a step is forgotten or fails:** Unwrapped runs flood chat. Bad config exits `2`; missing binary exits `127`. Home/unwritable runs print an in-memory card with warning. Signals finalize logs and exit `128 + signal`.

### F-04: Set up, customize, upgrade, or remove Atlas

**Starts with:** Global install and `init`, `scout`, or `init --undo`. **Ends with:** Global tool wiring with backups, updated Scout, or clean removal. **Specs:** [02-init-stats-and-doctor](features/02-init-stats-and-doctor/prd.md), [03-scout-investigate-events](features/03-scout-investigate-events/prd.md), [05-output-hygiene](features/05-output-hygiene/prd.md).

| Step | Owner |
| :--- | :--- |
| Install globally and run `faber-atlas init` (or `--preview`) | `person` |
| Validate flags, require global binary, detect tools, show picker | `code` |
| Pick AI tools and confirm | `person` |
| Write global MCP (Node+binary for desktop apps), rules, Scout, Log Scout, skill, allow, hooks with backups; skip non-JSON | `code` |
| Apply manual steps for Codex, Cursor rules, non-JSON files, and Antigravity's permission prompt | `person` |
| Update code Scout model/effort on `faber-atlas scout` | `code` |
| Sync Log Scout model/effort on `faber-atlas scout` | `GAP-02` |
| Check/refresh rules, Scout files, skills, and prompt hooks after upgrade | `GAP-01` |
| Remove marked Atlas items and restore backups on `init --undo` | `code` |

**If a step is forgotten or fails:** Missing global binary exits `1` without writes (`--undo` still works). Skipping `init` after upgrade leaves stale prompts and hooks active.

---

## 4. What the Agent Sees

| Text | When seen | Rules carried |
| :--- | :--- | :--- |
| MCP instructions & error (`src/mcp/server.ts`) | Init, `NoProjectError` | F-01 (Atlas first; retry `root`); F-02 (`impact`) |
| MCP tool schemas (`src/mcp/server.ts`) | Start (`alwaysLoad`) / lazy | F-01 (`root`, zoom, spec IDs in `search`/`investigate`); F-02 (`impact`) |
| Claude Code rules (`~/.claude/CLAUDE.md`) | Every session | F-01 (Scout, Atlas first, edit-only reads); F-02 (`impact`); F-03 (wrap, saved logs, Log Scout) |
| Claude Code agents (`~/.claude/agents/atlas-scout.md`, `atlas-log-scout.md`) | When spawned | F-01 (<=5 turns, <=400 words, coverage, `root`); F-03 (targeted reads, root causes, <=200 words) |
| Claude Code skill (`~/.claude/skills/atlas-quiet-tests/SKILL.md`) | When invoked | No flow-map rules (one-time quiet-tests setup) |
| Antigravity blocks (`~/.gemini/GEMINI.md`) | Every turn | F-01 (Scout, `root`, <=5 turns, <=400 words, edit-only reads); F-02 (`impact`); F-03 (wrap, Log Scout <=200 words) |
| Enrich hooks (`src/context/pre-prompt.ts`, `pre-grep.ts`, `pre-invoke.ts`) | Prompt, search, turn | F-01 (Scout/matches, `root`, `pre-grep` stale note); F-02 (`impact`); F-03 (hygiene reminder) |
| Preview Card hint (`src/hygiene/card.ts`) | Preview Cards | F-03 (grep/read log; Log Scout on large failures) |
| Project block (`AGENTS.md`, `--agents-md`) | Opted-in repos | F-01 (Atlas first; edit-only reads) |
| Printed manual rule (`src/hygiene/assets.ts`) | If pasted in Cursor/Codex | F-03 (wrap commands, subagent on large failures) |

---

## 5. Gaps

| ID | What nobody owns | Effect today |
| :--- | :--- | :--- |
| `GAP-01` | Checking/refreshing rules, Scout/Log Scout, skills, and prompt hooks after upgrade (F-04; Setup `outdated`) | `doctor` checks only start commands and `pre-grep`; stale prompts and hooks persist until `init` re-runs. |
| `GAP-02` | Syncing Log Scout model/effort on `faber-atlas scout` (F-04) | `init --scout-model` writes both, but `scout` updates only code Scout, leaving Log Scout outdated. |
| `GAP-03` | Mentioning spec ID lookup in MCP instructions, global rules, Scout prompts, or hooks (F-01) | Only `search`/`investigate` schemas mention spec IDs; hosts with lazy MCP schemas may grep docs instead. |
