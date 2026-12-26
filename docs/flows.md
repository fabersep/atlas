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
| `external` | A system outside this product does it, such as the AI coding tool running a hook or starting the MCP server. |
| `GAP-XX` | Nobody owns it yet. Explained in section 5. |

---

## 2. States

### 2.1 Project Index

```mermaid
stateDiagram-v2
    [*] --> missing
    missing --> current: first scan completes
    current --> stale: repository files change
    stale --> current: incremental scan completes
    current --> unreadable: schema mismatch or file damage
    stale --> unreadable: schema mismatch or file damage
    unreadable --> current: full scan rebuilds index
```

| State | Meaning | Enters when | Leaves when | Who moves it |
| :--- | :--- | :--- | :--- | :--- |
| `missing` | No index files exist yet in the repository. | A repository has never been scanned or its index folder is removed. | A scan finishes and writes the index files. | `person` |
| `current` | Stored map and topology match all scanned files and the current schema version. | A full or incremental scan writes the four index files atomically. | A tracked file changes on disk, or the index becomes unreadable. | `code` |
| `stale` | One or more tracked files were added, edited, or deleted after the last scan. | Files in the repository change on disk after a scan. | An incremental scan refreshes the changed files. | `person` |
| `unreadable` | Stored index was written by another major schema version or is damaged on disk. | Atlas upgrades to a new major schema version or an index file is corrupted. | A fresh scan rebuilds the index from scratch. | `external` |

**Moves that must not happen**

| Move | Why not | Stopped by | What happens on an attempt |
| :--- | :--- | :--- | :--- |
| `unreadable` → answering a query without rebuilding | A mismatched schema or damaged index returns wrong symbols and call chains. | `code` | Refused with a schema version or read error; the next scan rebuilds the index from scratch. |
| `missing` → `current` for the home folder or filesystem root via MCP, hooks, or desktop setup | Mapping the whole home folder or filesystem root scans unrelated personal files and hangs. | `code` | Refused with an error asking for a real project folder. |
| `missing` → `current` for the home folder or filesystem root via CLI `faber-atlas scan` | Direct CLI scan has no guard against scanning the home folder or filesystem root (`GAP-03`). | `GAP-03` | Nothing stops it. |

### 2.2 Offloaded Command Log

```mermaid
stateDiagram-v2
    [*] --> in_progress
    in_progress --> saved: command exits and renames log
    in_progress --> stale_partial: wrapper killed before exit
    saved --> pruned: retention limit exceeded
    stale_partial --> pruned: next run prunes stale logs
    pruned --> [*]
```

| State | Meaning | Enters when | Leaves when | Who moves it |
| :--- | :--- | :--- | :--- | :--- |
| `in_progress` | Command output exceeded the offload limit (or is binary or interrupted) and is streaming to a temporary partial file. | The wrapper opens a new partial log file after verifying the log folder is ignored by git. | The command finishes and renames the file, or the wrapper dies unexpectedly. | `code` |
| `saved` | Finished log file on disk, referenced by a PASS line or Preview Card. | The command finishes and the wrapper renames the partial file to its final extension. | Log retention deletes the oldest finished logs beyond the count or size limit. | `code` |
| `stale_partial` | Orphaned partial log left behind by a dead wrapper process. | The wrapper process is forcibly killed before it can rename the partial file. | A later `hygiene run` prunes stale partial logs. | `external` |
| `pruned` | Log file has been deleted to keep disk usage bounded. | Log retention removes a stale partial log or an oldest finished log. | Final | `code` |

**Moves that must not happen**

| Move | Why not | Stopped by | What happens on an attempt |
| :--- | :--- | :--- | :--- |
| `in_progress` → `pruned` by another run | Pruning an active log would destroy a concurrent command's output. | `code` | Skipped; pruning ignores partial logs whose writer process is still alive. |
| Creating a log before the log folder is ignored by git | Saved command logs could be committed to the repository. | `code` | Refused with an error; the wrapper prints an in-memory Preview Card without writing to disk. |
| Writing unredacted secrets to a log when redaction is on | A forced kill mid-stream would leave secrets on disk. | `code` | Secrets are masked line by line in memory before any bytes reach disk. |

### 2.3 AI Tool Setup

```mermaid
stateDiagram-v2
    [*] --> not_configured
    not_configured --> configured: init applies setup
    configured --> outdated_or_broken: upgrade or binary removed
    outdated_or_broken --> configured: init refreshes setup
    configured --> not_configured: init --undo removes setup
    outdated_or_broken --> not_configured: init --undo removes setup
```

| State | Meaning | Enters when | Leaves when | Who moves it |
| :--- | :--- | :--- | :--- | :--- |
| `not_configured` | AI coding tools have no Atlas MCP server, rules, Scout, or hooks installed. | Before first setup, or after `faber-atlas init --undo` removes Atlas entries. | The user runs `faber-atlas init` (or adds Codex by hand). | `person` |
| `configured` | Selected AI tools point to the global `faber-atlas` command with matching rules, Scout, and hooks. | `faber-atlas init` writes the MCP entries, rules blocks, Scout files, and hooks with backups. | The user runs `faber-atlas init --undo`, or the package or runtime changes. | `person` |
| `outdated_or_broken` | Entries still call `npx`, hooks are older than the current build, or the global binary path no longer exists. | The user upgrades Atlas without re-running setup, or removes/moves Node or the global command. | The user runs `faber-atlas init` to refresh setup, or `faber-atlas init --undo` to remove it. | `external` |

**Moves that must not happen**

| Move | Why not | Stopped by | What happens on an attempt |
| :--- | :--- | :--- | :--- |
| Rewriting a settings file that is not plain JSON | Comments or custom formatting would be lost or corrupted. | `code` | Refused; the file is left untouched and manual setup instructions are printed. |
| `configured` → `not_configured` deleting user-written files or other servers | Removing Atlas must never erase the user's own config or agents. | `code` | Unmarked files and non-Atlas entries stay untouched; backups of replaced user files are restored. |
| `init --preview` changing any file on disk | Preview must show planned edits without mutating anything. | `code` | No files or backups are written; only the planned changes are printed. |

---

## 3. Flows

### F-01: Explore a codebase question with an AI agent

**Starts with:** A person asks their AI coding agent a question about how code or a spec ID works across files. **Ends with:** The agent answers with verified file-and-line pointers, call chains, and related tests. **Specs:** [01-core-atlas](features/01-core-atlas/prd.md), [02-init-stats-and-doctor](features/02-init-stats-and-doctor/prd.md), [03-scout-investigate-events](features/03-scout-investigate-events/prd.md), [06-spec-links](features/06-spec-links/prd.md), [07-python-pack](features/07-python-pack/prd.md).

| Step | Owner |
| :--- | :--- |
| Person asks a codebase question in a project chat. | `person` |
| AI tool runs the turn-start hook (`pre-prompt` in Claude Code or `pre-invoke` in Antigravity). | `external` |
| Hook attaches structural matches or a compact Scout routing reminder, and starts a background scan if the index is missing or outdated. | `code` |
| For multi-file or open-ended exploration, the primary agent delegates discovery to the read-only `atlas-scout` subagent before calling tools of its own. | `prompt` |
| Agent (or Scout) calls `investigate`, `search`, or `map` (`zoom=0` then `zoom=1`) before Grep, Glob, or full-file reads. | `prompt` |
| MCP server resolves the project root, runs an incremental scan if freshness is on, and answers within the token budget. | `code` |
| If the answer notes partial coverage or dynamic links, the agent uses `flow`, `brief`, `neighborhood`, or narrow file reads to verify remaining lines. | `agent` |
| MCP server appends anonymized timing and token counts to the local metrics log. | `code` |
| Agent answers the person directly from the verified file-and-line pointers and chains. | `prompt` |

**If a step is forgotten or fails:** If the server started outside a project folder, it refuses to map the home folder or `/` and instructs the agent to retry with `root` set to the project path. If the agent skips Atlas in Claude Code and runs Grep or `grep`/`rg` instead, F-04 attaches Atlas matches automatically. In Cursor, Claude Desktop, and Codex, no turn-start hook or Scout is installed, so the primary agent relies on the MCP server instructions and calls Atlas tools directly. If any source file has a syntax error or exceeds the size limit, Atlas keeps partial declarations and adds a `Coverage is partial` note so the agent knows what was not fully read.

---

### F-02: Check what breaks before changing a symbol

**Starts with:** A person names a symbol and asks what changing it breaks, or runs `faber-atlas impact <symbol>`. **Ends with:** A list of upstream callers, entrypoints (HTTP routes, events, jobs), and affected tests, plus any callers Atlas could not link statically. **Specs:** [01-core-atlas](features/01-core-atlas/prd.md), [03-scout-investigate-events](features/03-scout-investigate-events/prd.md), [07-python-pack](features/07-python-pack/prd.md).

| Step | Owner |
| :--- | :--- |
| Person asks what changing a named symbol breaks (or runs `faber-atlas impact <symbol>` on the CLI). | `person` |
| Agent calls `impact` on that symbol directly, skipping Scout delegation and running before Grep. | `prompt` |
| Atlas refreshes changed files (on MCP, or on CLI with `--fresh`) and traces upstream callers across imports, fields, implementations, events, and jobs. | `code` |
| Atlas returns the upstream tree, affected entrypoints, and a note naming any dynamic or ambiguous callers it could not link. | `code` |
| Agent (or person) checks any named unlinked callers with targeted text search if needed, then plans the change. | `agent` |

**If a step is forgotten or fails:** If the symbol does not exist in the map, Atlas returns an unknown-symbol error (exit code `2` on CLI) along with any `Coverage is partial` note. On CLI without `--fresh`, `impact` reads the stored index and fails with an error if no index exists yet; running `faber-atlas scan` or adding `--fresh` recovers.

---

### F-03: Run a verbose test, build, or lint command cleanly

**Starts with:** An agent or person runs a test, build, lint, type-check, or CI-log command through `faber-atlas hygiene run -- <command>`. **Ends with:** Small output prints as is; a large passing check prints one `PASS` line; any other large or failing output prints a Preview Card with a path to the full redacted log on disk. **Specs:** [05-output-hygiene](features/05-output-hygiene/prd.md).

| Step | Owner |
| :--- | :--- |
| Agent wraps a single verbose command with `faber-atlas hygiene run -- <command>` (leaving pipes, redirects, and chains unwrapped). | `prompt` |
| If the opt-in output hook (`hygiene hook`) is enabled, the AI tool rewrites an unwrapped plain command (check commands only in Antigravity) to run through `hygiene run`. | `external` |
| Wrapper resolves the project root, validates config (flags, project config, global config, defaults), and spawns the command without a shell. | `code` |
| Wrapper strips ANSI codes and redacts known secret patterns line by line in memory before writing anything to disk. | `code` |
| If output stays within the line and byte limits, wrapper prints the cleaned output directly without writing a log file. | `code` |
| If output exceeds the limits (or is binary or interrupted), wrapper verifies git ignore rules and streams to a partial log file. | `code` |
| When the command exits, wrapper renames the partial log to its final extension and prunes stale and oldest logs. | `code` |
| Wrapper prints a one-line `PASS` summary for a passing check command, or a Preview Card for other offloaded output, and records anonymized savings. | `code` |
| On a failure, the agent greps or reads only the needed line ranges from the saved log instead of re-running the command. | `prompt` |
| For a large failure or multi-job CI log that one grep does not settle, the agent delegates the saved log path to the read-only `atlas-log-scout` subagent and works from its root-cause report. | `prompt` |

**If a step is forgotten or fails:** If the agent forgets to wrap a verbose command and the opt-in output hook is off, raw output lands directly in the chat. In Cursor and Codex, the hygiene rules are not written automatically by `init`, so the agent only sees them if the person adds the printed rule text by hand. If the log folder cannot be written or is not git-ignored, or if the command runs in the home folder with no git repository, the wrapper prints an in-memory Preview Card with a warning and writes nothing to disk. If the command exceeds the capture cap, the wrapper stops saving bytes to disk but keeps draining the pipe so the real exit code and tail are preserved.

---

### F-04: Enrich an agent's text search automatically

**Starts with:** Claude Code runs `Grep` or a `Bash` command containing `grep` or `rg`. **Ends with:** Atlas attaches matching symbols, routes, events, and jobs as extra context without blocking or approving the search. **Specs:** [02-init-stats-and-doctor](features/02-init-stats-and-doctor/prd.md).

| Step | Owner |
| :--- | :--- |
| Agent runs a `Grep` tool call or a `grep`/`rg` shell command in Claude Code. | `agent` |
| Claude Code invokes the `PreToolUse` hook (`faber-atlas pre-grep`). | `external` |
| Hook extracts code-like search terms and ignores non-code files and outside-project folders. | `code` |
| If the index is current or has at most 40 changed files within the time budget, Atlas refreshes it; otherwise it reads the stored index and starts a background scan. | `code` |
| Hook attaches matching declarations, a staleness note if files were not refreshed, and a tip to use `flow` or `impact`. | `code` |
| Original search still runs under the AI tool's normal permission rules. | `external` |

**If a step is forgotten or fails:** If no index exists yet, the hook starts a background scan for later searches and returns empty context so the current search is never delayed. If the hook fails or receives invalid input, it returns empty context silently and never blocks the search. This hook is installed only for Claude Code (Antigravity uses the turn-start hook in F-01; Cursor, Claude Desktop, and Codex have no search hook).

---

### F-05: Check code health and measure local savings

**Starts with:** A person runs `faber-atlas health`, `faber-atlas health-compare`, `faber-atlas hubs`, or `faber-atlas stats` (optionally with `--share`). **Ends with:** A local report of size/nesting/duplicate/cycle violations, dependency hubs, or anonymized token-savings metrics. **Specs:** [01-core-atlas](features/01-core-atlas/prd.md), [02-init-stats-and-doctor](features/02-init-stats-and-doctor/prd.md), [05-output-hygiene](features/05-output-hygiene/prd.md).

| Step | Owner |
| :--- | :--- |
| Person runs `faber-atlas health <folder>` with all five explicit limit flags (or `hubs`, or `stats`). | `person` |
| Atlas validates required limits (refusing to assume defaults for `health`) and reads the project index. | `code` |
| Atlas computes violations, hub rankings, or local token compression and Output Hygiene savings from the stored index and local metrics log. | `code` |
| For `health-compare`, person supplies two saved JSON health reports. | `person` |
| Atlas lists only newly crossed limits, new duplicates, and new import cycles between the two reports. | `code` |
| For `stats --share`, Atlas formats a Markdown card with strictly aggregate numbers and zero repo names, paths, or symbol names. | `code` |
| Person reviews the report or manually copies the shareable card. | `person` |

**If a step is forgotten or fails:** If any limit flag is omitted from `health`, Atlas exits with code `2` and names the missing limit. If no index exists yet, `health`, `hubs`, and `stats` exit with an error telling the person to run `faber-atlas scan` first.

---

### F-06: Diagnose and repair setup or index problems

**Starts with:** A person notices missing Atlas tools, stale results, or hook issues and runs `faber-atlas doctor`. **Ends with:** Clear `PASS`, `WARN`, and `FAIL` checks with exact repair commands, followed by a clean recovery or full removal via `faber-atlas init --undo`. **Specs:** [01-core-atlas](features/01-core-atlas/prd.md), [02-init-stats-and-doctor](features/02-init-stats-and-doctor/prd.md), [05-output-hygiene](features/05-output-hygiene/prd.md).

| Step | Owner |
| :--- | :--- |
| Person runs `faber-atlas doctor` inside a project folder. | `person` |
| Atlas runs read-only checks on Node version, index schema and freshness, parse health, git ignore rules, metrics size, Output Hygiene config and logs, Claude Code search hook, and AI tool start commands. | `code` |
| Atlas prints each check as `PASS`, `WARN`, or `FAIL` with the exact recovery command and exits `0` (no failures) or `1` (any failure). | `code` |
| Person runs the suggested repair: `faber-atlas scan .` to build or refresh the index, or `faber-atlas init` to update hooks and start commands. | `person` |
| If the person wants to remove Atlas from their AI tools completely, they run `faber-atlas init --undo`. | `person` |
| Undo removes only Atlas MCP entries, hooks, managed blocks, and marked files, restoring any backups of replaced user files. | `code` |
| If `--agents-md` was previously added to project folders, remembering which projects still contain that block has no owner. | `GAP-02` |

**If a step is forgotten or fails:** `doctor` never modifies files, so running it is always safe. If a settings file is not plain JSON, `doctor` reports that hook status is unavailable rather than failing, and `init --undo` leaves non-plain-JSON files untouched with manual removal notes.

---

### F-07: Make a project's test runners quieter for agents

**Starts with:** Test or CI output floods the chat and a person or agent invokes the `atlas-quiet-tests` workflow. **Ends with:** Agreed quiet agent-only test commands or scripts are applied while normal human test output stays unchanged. **Specs:** [05-output-hygiene](features/05-output-hygiene/prd.md).

| Step | Owner |
| :--- | :--- |
| Person asks to quiet noisy test output (or agent starts the `atlas-quiet-tests` skill). | `person` |
| Agent inspects project runner configs and CI workflows and reports each detected runner (or states plainly when a runner is custom or unknown). | `prompt` |
| Agent proposes agent-only minimal-output flags or scripts (keeping default human output unchanged) and shows the exact edits. | `prompt` |
| Agent waits for explicit approval before editing any config or script. | `prompt` |
| Person reviews the proposed edits and approves or declines them. | `person` |
| After approval, agent applies only the agreed edits and lists the quiet commands to run through `faber-atlas hygiene run --`. | `agent` |

**If a step is forgotten or fails:** Because no code enforces the approval gate, an agent that ignores the skill instructions could edit test configs prematurely. In Antigravity, Cursor, and Codex, no standalone skill file is installed; Antigravity receives a shorter summary in its global rules, and Cursor and Codex receive it only if the person pasted the manual hygiene note.

---

### F-08: Set up Atlas for AI coding tools and tune the Scout

**Starts with:** A person installs `@fabersep/atlas` globally and runs `faber-atlas init` (once per machine). **Ends with:** Selected AI tools are wired to the global `faber-atlas` MCP server, Scout, rules, and hooks, ready for the next chat session. **Specs:** [02-init-stats-and-doctor](features/02-init-stats-and-doctor/prd.md), [03-scout-investigate-events](features/03-scout-investigate-events/prd.md), [05-output-hygiene](features/05-output-hygiene/prd.md).

| Step | Owner |
| :--- | :--- |
| Person installs `@fabersep/atlas` globally (`npm install -g @fabersep/atlas`). | `person` |
| Person runs `faber-atlas init` (optionally with `--preview` first, or `--output-hook` to enable automatic shell wrapping). | `person` |
| Atlas verifies the global `faber-atlas` command exists on `PATH` and stops without changes if it is missing. | `code` |
| In an interactive terminal without `--engine` or `--yes`, Atlas lists detected AI tools and lets the person toggle and confirm them. | `person` |
| Atlas writes backup files on first edit and installs MCP configs, Scout files and rules, navigation and hygiene blocks, and hooks for the selected tools. | `code` |
| For Codex (and for Cursor hygiene rules), Atlas prints the exact manual setup command or rule text. | `code` |
| Person applies the printed manual steps for Codex or Cursor by hand. | `person` |
| In Antigravity, person chooses "Always allow" on the first Atlas tool call so it stops prompting. | `person` |
| To change the Scout model or effort later, person runs `faber-atlas scout` to pick or pass a new model or effort. | `person` |
| After upgrading `@fabersep/atlas` later, refreshing managed rules, Scout prompts, and hooks with `faber-atlas init` has no owner. | `GAP-01` |

**If a step is forgotten or fails:** If `@fabersep/atlas` is not installed globally, `init` exits `1` without touching any file. If Claude Desktop is selected from the home folder or `/`, `init` refuses and asks for `--root <project folder>`. If a user cancels the interactive tool picker, no files are modified.

---

## 4. What the Agent Sees

| Text | When the agent sees it | Rules it carries |
| :--- | :--- | :--- |
| MCP server instructions (`src/mcp/server.ts`) | On MCP `initialize` in every connected AI tool | F-01: use Atlas tools (`investigate`, `search`, `map`, `flow`, `impact`, `brief`) before Grep, Glob, or reading files; fall back to Grep/Read for literals or when Atlas has no answer; pass `root` if Atlas says the folder is not a project |
| MCP tool descriptions (`src/mcp/server.ts`) | On MCP `tools/list` (`investigate`, `search`, `map`, `flow`, `impact` marked always-loaded in Claude Code) | F-01: query style for `investigate`/`search`, `map` `zoom=0` then `zoom=1`, `root` parameter; F-02: `impact` for upstream callers and entrypoints; F-05: `health` requires explicit limits |
| Claude Code code-navigation rules (`~/.claude/CLAUDE.md`, from `src/init/init.ts`) | Start of every Claude Code session | F-01: delegate multi-file/open-ended discovery to `atlas-scout` first (when Scout is installed), call Atlas before Grep/Glob/Read, reserve full-file `Read` for files to edit; F-02: call `impact` directly before Grep for named-symbol breakage |
| Claude Code Atlas Scout prompt (`~/.claude/agents/atlas-scout.md`, from `src/init/scout.ts`) | When Claude Code invokes `atlas-scout` | F-01: start with `investigate` or `search`/`map`, batch calls in parallel, target <= 4 turns (hard stop 5), fallback to Grep/Glob, <= 400-word report with `Coverage` note, never edit files |
| Antigravity Scout rules (`~/.gemini/GEMINI.md`, from `src/init/scout.ts`) | Start of every Antigravity session | F-01: define and invoke read-only `atlas-scout` with MCP enabled, pass `root` on every Atlas call, reserve full-file `read_file` for files to edit; F-02: call `impact` directly before grep or `run_command` for named-symbol breakage |
| Output Hygiene rules (`~/.claude/CLAUDE.md` and `~/.gemini/GEMINI.md`, from `src/hygiene/assets.ts`) | Start of every Claude Code or Antigravity session (manual paste for Cursor and Codex) | F-03: wrap single verbose commands with `faber-atlas hygiene run --`, leave pipes/redirects/chains unwrapped, inspect saved logs instead of re-running, delegate large failures to `atlas-log-scout`; F-07: follow `atlas-quiet-tests` and wait for approval before editing |
| Claude Code Log Scout prompt (`~/.claude/agents/atlas-log-scout.md`, from `src/hygiene/assets.ts`) | When Claude Code invokes `atlas-log-scout` | F-03: grep saved log for failure markers and summary lines, read only ranges around hits, group cascading failures by root cause, <= 200-word report, never edit files or run commands |
| Quiet Tests skill (`~/.claude/skills/atlas-quiet-tests/SKILL.md`, from `src/hygiene/assets.ts`) | When invoked in Claude Code | F-07: detect test/CI runners, propose quiet agent-only flags keeping human defaults, show exact changes and wait for explicit approval before editing |
| Claude Code prompt hook context (`faber-atlas pre-prompt`, `src/context/pre-prompt.ts`) | On each non-system user prompt in Claude Code | F-01: structural matches for the prompt and reminder to use `investigate`/`flow`/`impact`; F-03: reminder to wrap verbose single commands with `faber-atlas hygiene run --` when hygiene rules are installed |
| Claude Code search hook context (`faber-atlas pre-grep`, `src/context/pre-grep.ts`) | Before `Grep` or `Bash` `grep`/`rg` in Claude Code | F-04: structural matches, staleness notice if index was not refreshed, tip to use `flow`/`impact` instead of extra Grep/Read calls |
| Antigravity turn-start hook message (`faber-atlas pre-invoke`, `src/context/pre-invoke.ts`) | Once per new user prompt in Antigravity | F-01: compact `atlas-scout` routing reminder with `root` (or search hits when Scout is off); F-02: direct `impact` call for named-symbol breakage; F-03: reminder to wrap verbose single commands when hygiene rules are installed |
| Optional project navigation block (`<project>/AGENTS.md`, from `src/init/init.ts` with `--agents-md`) | Start of session in that project | F-01: use Atlas MCP tools before Grep/Glob/Read; reserve full-file reads for files being edited |

---

## 5. Gaps

| ID | What nobody owns | Effect today |
| :--- | :--- | :--- |
| `GAP-01` | Re-running `faber-atlas init` after upgrading `@fabersep/atlas` (F-08, state 2.3) | Managed rules blocks, Scout/Log-Scout prompts, and the Quiet Tests skill silently stay on older versions after an npm upgrade; `doctor` only flags `npx` entries and outdated `pre-grep` hooks, not stale rules or agent prompts. |
| `GAP-02` | Tracking and removing per-project `--agents-md` blocks during `faber-atlas init --undo` (F-06) | Running `faber-atlas init --undo` without `--agents-md` in each project where it was added silently leaves the Atlas navigation block behind in those projects' `AGENTS.md` files. |
| `GAP-03` | Blocking direct CLI `faber-atlas scan` on the user's home folder or filesystem root (state 2.1) | While MCP, hooks, Output Hygiene, and Claude Desktop setup refuse to map the home folder or `/`, running `faber-atlas scan ~` or `faber-atlas scan /` directly on the CLI is not stopped and scans unrelated files. |
