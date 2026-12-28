---
id: atlas.feature.02_init_stats_and_doctor
type: feature_prd
status: in_review
last_updated: 2026-12-28
---

# Feature 02: Multi-Agent Init, Doctor & Privacy-First Stats/Share

## 1. Problem & Goal
Developers adopting Atlas need three things beyond the core engine:
1. A safe, one-time setup (`faber-atlas init`, run once per computer, not per project) that wires the MCP server into their AI coding tools without risking destructive edits.
2. A read-only health check (`faber-atlas doctor`) that verifies their local setup, index freshness, and `.gitignore` hygiene.
3. A 100% local, zero-telemetry measurement view (`faber-atlas stats` and `stats --share`) so users can see their real token compression, scan speed, and MCP usage — and optionally share an anonymized benchmark card.

## 2. Functional Requirements

- **FR-01 (Multi-Agent Init — Direct Apply, Preview, Scout & Undo):**
  - `faber-atlas init` auto-detects installed agent environments (Claude Code, Antigravity, Cursor, Claude Desktop, Codex) or accepts explicit `--engine` flags. Setup and `--undo` use the same detection (`02/AC-28`). In a terminal, without `--engine`, `--yes`, `--preview`, `--undo` or `--json`, it lists only the detected tools, all selected: arrows move, Space toggles, Enter confirms (`02/AC-31`).
  - Every entry and hook starts Atlas through the global `faber-atlas` command (`npm install -g @fabersep/atlas`), never through `npx`, which asks the npm registry for the current version at each start and runs a newer published version without asking (`02/AC-36`). Init needs that command: when it is not on the `PATH` (for example when init itself was started with `npx`, whose cache copy does not count) it changes nothing, says to run `npm install -g @fabersep/atlas` first and exits with `1` (`02/AC-37`; undo needs no command). A terminal tool (Claude Code, Codex) gets the bare `faber-atlas`. A desktop app (Claude Desktop, Cursor, Antigravity) does not start from the user's shell, so its `PATH` may lack the folder of a version manager such as nvm; it gets the command's absolute path instead, quoted in hook commands when it holds spaces. npm's command is a script that looks up `node` on the `PATH`, so the entry starts with the absolute path of the Node that ran init (`<node> <faber-atlas> mcp`, `02/AC-40`); a command that is not a Node script (pnpm, Volta, Windows `.cmd`) is started by its path alone and finds Node its own way. Doctor reports a command or Node path that no longer exists, a bare command that is not on the `PATH` and an entry that still uses `npx` (`02/AC-39`).
  - Init runs once and serves every project (`02/AC-12`): each tool gets one global entry with no project pinned (`faber-atlas mcp`; Claude Code: top-level `mcpServers` in `~/.claude.json`, Antigravity: `~/.gemini/config/mcp_config.json`, Cursor: `~/.cursor/mcp.json`). Per-project entries an earlier build wrote (`projects[<root>].mcpServers` in `~/.claude.json`) are removed. Running init again, in any folder, changes nothing. Claude Desktop has no project folder, so its entry keeps `--root` and init says which project it maps and which it mapped before; running init again without `--root` keeps that project, and init never saves the home folder or the file system root there (`02/AC-26`).
  - The MCP server finds the project itself (`02/AC-18`): `--root` when given; else the nearest folder with `.git` at or above the client's workspace root from MCP `roots/list` (the one holding the start folder, or the first), or at or above the folder the tool started it in. It never maps the user's home folder or the file system root (`02/AC-19`), not even with `--root` (`02/AC-26`): such a call returns an error that tells the agent to call again with `root`.
  - Every MCP tool takes an optional `root` (absolute project path) for clients that start the server outside the project, such as the Antigravity app, which starts it in `/` (`02/AC-20`). It goes up to the git root like any other start folder and is refused when relative, missing, the home folder or `/`. When the client can list roots but none have given a project yet, the server asks again before the call. The server writes its start folder and the client's roots to stderr, which clients keep in their MCP logs. The Antigravity Scout block tells the agent to always pass `root`.
  - A config file that is not plain JSON (comments, a half-written file) is never rewritten: init leaves it as it is and prints the entry to add by hand (`02/AC-13`). The `.bak` backup keeps the original file's permissions (`02/AC-14`).
  - Applies directly by default (creating a `<file>.faber-atlas.bak` backup on first edit of any existing file), wiring the `faber-atlas` MCP server and installing default read-only Scout configs in the user's own folders, so they apply in every project (`claude-code`: `~/.claude/agents/atlas-scout.md` with `model: haiku`, `effort: low`; `antigravity`: managed Scout block in its global rules `~/.gemini/GEMINI.md` with `Model: "flash"`). Pass `--no-scout` to skip Scout setup. Running init again keeps the model and effort that each installed Scout file or block has, unless `--scout-model` or `--scout-effort` is given (`02/AC-43`).
  - `--preview` (alias `--dry-run`) prints the planned changes without modifying files.
  - Output is one line per tool; `--details` lists every Atlas entry or line that changes. Neither these nor `--json` show other contents of the user's files, which can hold tokens; `--json` reports `engine`, `kind`, `filePath`, `changed` and `changes` per file (`02/AC-29`).
  - `--help` on any command prints the usage and changes nothing; `init` and `scout` reject unknown options, unknown tools and missing values before any write (`02/AC-30`).
  - For Claude Code, init also adds a short managed block to its global instructions `~/.claude/CLAUDE.md` saying when to use Atlas and how to load its tools (`02/AC-21`; `--no-rules` skips it), because Claude Code shows MCP tools by name only until the model loads them: in a measurement on 2026-11-28 (Sonnet, small TypeScript repo) Atlas was used in 0 of 4 questions without the block and in 2 of 4 and 2 of 6 with it. It also adds `mcp__faber-atlas` to `permissions.allow` in `~/.claude/settings.json`, so Atlas's read-only tools run without a prompt (`02/AC-22`; `--no-allow` skips it). Antigravity's permission file is not documented, so init only tells the user to choose "Always allow" at the first prompt.
  - `--agents-md` (opt-in, per project) upserts a general `<!-- faber-atlas:start -->` navigation block into the current project's `AGENTS.md`; it is the only thing init writes into a project.
  - `--undo` removes only what Atlas wrote, in both the new and the `npx` form (hook ownership is matched on the command text: `faber-atlas <command>`, as a bare name or a path, or `npx -y @fabersep/atlas <command>`): its MCP entry, its hook commands, its managed blocks and the files that carry its marker. A file the user wrote at the same path is restored from its backup or left alone, and other commands in a shared hook group stay (`02/AC-27`).
  - Codex is set up by hand (`02/AC-34`): init prints Codex's own `codex mcp add` command and the matching TOML entry, and never edits `~/.codex/config.toml`. Codex writes servers added later inside a marked block at the end of that file, so an undo of such a block would delete them, and a safe edit would need a TOML parser. The printed steps also say two things Codex needs before Atlas helps (`02/AC-45`): that the project's `AGENTS.md` should tell Codex to use Atlas (in a test on 2026-12-28, one run each, it called Atlas by itself only with that text), which `faber-atlas init --agents-md` adds; and that Codex asks before each Atlas call, with the optional setting that turns this question off (`default_tools_approval_mode = "approve"` in the server's entry) and its effect: Atlas can then also read other projects on the computer, and write its index there, without a question. The setting is never part of the entry to copy.
  - The MCP tools carry no mark that they only read (`readOnlyHint`). Such a mark would turn the question off in every client that trusts it, while a call can name another project with `root` and writes an index there; that choice stays with the user.
  - Claude Code's `PreToolUse` search hook runs for the Grep tool and, through `if` conditions (Claude Code 2.1.85 or later), for shell commands that run `grep` or `rg` (`02/AC-24`, `02/AC-32`). Agents mostly write compound commands, so the hook reads every search in a command, not only a leading one; in 819 searches of real sessions the earlier leading-only rule had answered 1. Claude Code cannot match a command that contains `$` and starts every handler for it, so each handler answers only for its own tool and no answer is given twice. Both the Grep tool and these shell searches get the short Atlas matches as context only (never allowed, rewritten or blocked, `02/AC-35`), and nothing when the command is not understood or no name matches. A new setup run upgrades an older entry, and also replaces the `npx` entries and hooks of 0.3.0 and earlier without leaving duplicates (`02/AC-38`). Before answering, the hook refreshes a stale index when that is quick, otherwise it answers from the stored index and says it may be old. An agent often calls no Atlas tool, so when the index is missing, made by another version or far behind, both hooks start a full scan in the background and do not wait for it (`02/AC-42`). They do so only in the session's own project; another project that a command searches is only read.
- **FR-01b (Dedicated Scout Configuration — `faber-atlas scout`):**
  - Lists current Scout model/effort per supported environment and lets users pick interactively from stable tier aliases (or custom model names) or set directly via `--engine`, `--model`, and `--effort` (`low` default for speed/cost). Supports optional `--discover` to query live `agy models` with graceful offline fallback.
- **FR-02 (Read-Only Doctor):**
  - `faber-atlas doctor` runs read-only checks and reports `PASS`, `WARN`, or `FAIL` for: Node version (`>=20`), index existence and schema compatibility, index freshness (stale/modified file count), parse errors, `.gitignore` coverage for `.faber-atlas/`, local metrics log hygiene, the Claude Code search hook (`WARN` when it needs `init` again, `02/AC-32`), the program the AI tools start for Atlas (`02/AC-39`), and the rules blocks, Scout files and skill that init wrote into the home folder (`WARN` when their text is not the one this version writes, `02/AC-44`).
  - An index that does not exist yet is a `WARN` with a hint (the MCP server builds it on its first call, or `faber-atlas scan .`), since that is the normal state right after init; an index that exists but cannot be read (another schema version) is a `FAIL`.
  - Every scan writes `.faber-atlas/.gitignore` (`*`) once, so the index never shows up in `git status`; doctor counts that as ignored (`02/AC-15`).
  - Supports `--json`. Exits `0` when no `FAIL` checks exist, `1` if any `FAIL` exists. Never modifies files.
- **FR-03 (Privacy-First Local Metrics Log):**
  - Every `scan` and MCP tool call appends a single JSON line to `<out>/metrics.jsonl` containing only timestamps, event kind, tool name (one of Atlas's own tools; anything else a client sends is logged as `unknown`, `02/AC-16`), numeric counts, token estimates, durations, language counts, and boolean success status.
  - Strictly zero repository names, file paths, symbol names, or source code snippets are ever written.
  - Automatically rotates/prunes entries older than 90 days or exceeding 10 MB.
- **FR-04 (Local Stats Report):**
  - `faber-atlas stats` reads the current index (`<out>`) and `<out>/metrics.jsonl` (windowed by `--days`, default `30`) and reports:
    - Index compression: files scanned/parsed, declarations, language counts, raw source tokens vs skeleton tokens (% reduction), layered zoom token sizes (`zoom 0`, `zoom 1`, `zoom 2` and % vs raw), AST signal counts, import cycles, and MCP tool schema token footprint.
    - Runtime performance: scan counts, median full-scan and incremental-rescan latency (ms), MCP call counts by tool, error rate, median response tokens, and median tool latency.
  - Supports `--json`.
- **FR-05 (Anonymized Shareable Benchmark Card):**
  - `faber-atlas stats --share` renders a clean Markdown card (or JSON with `--share --json`) containing strictly aggregate numbers (languages, file/declaration totals, % token savings, zoom sizes, scan/rescan ms, MCP usage summary).
  - Contains zero repository names, directory names, file paths, symbol names, usernames, or machine paths.

## 3. Non-Goals
- No remote telemetry, analytics endpoints, or automatic submission.
- No files written into a project by init, except the navigation block in `AGENTS.md` with `--agents-md`.
- No modification of files during `doctor` or `stats`.

## 4. Scenario Coverage Matrix

| Requirement | Acceptance Criteria |
| :--- | :--- |
| FR-01 | `02/AC-01`, `02/AC-02`, `02/AC-03`, `02/AC-04`, `02/AC-12`, `02/AC-13`, `02/AC-14`, `02/AC-17`, `02/AC-18`, `02/AC-19`, `02/AC-20`, `02/AC-21`, `02/AC-22`, `02/AC-26`, `02/AC-27`, `02/AC-28`, `02/AC-29`, `02/AC-30`, `02/AC-31`, `02/AC-32`, `02/AC-33`, `02/AC-34`, `02/AC-35`, `02/AC-36`, `02/AC-37`, `02/AC-38`, `02/AC-40`, `02/AC-41`, `02/AC-42`, `02/AC-43`, `02/AC-45` |
| FR-01b | `02/AC-11` |
| FR-02 | `02/AC-05`, `02/AC-06`, `02/AC-15`, `02/AC-39`, `02/AC-44` |
| FR-03 | `02/AC-07`, `02/AC-08`, `02/AC-16` |
| FR-04 | `02/AC-09` |
| FR-05 | `02/AC-10` |

## 5. Review & Approval Record

> One row per event, appended at the end, never rewritten.

| Date | Kind | Scope | Author model | Reviewer model | Outcome | Ledger |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 2026-12-22 | waiver | FR-01, AC-26 to AC-31 | claude-opus | — | owner went from the reviewed plan directly to the change | private |
| 2026-12-22 | approval | FR-01, AC-26 to AC-31 | claude-opus | — | owner | private |
| 2026-12-24 | approval | FR-01, FR-02, AC-24 (no permission decision), AC-35 to AC-39 | claude-sonnet | — | owner | private |
| 2026-12-24 | approval | FR-01, AC-40 | claude-opus-5-6 | — | owner | private |
| 2026-12-25 | waiver | FR-01, AC-32, AC-33, AC-41, AC-42 | claude-opus-5-6 | — | owner asked for the fix directly; approval is decided at the pull request | private |
| 2026-12-28 | waiver | FR-01, AC-43 | claude-opus-5-6 | — | owner asked for the fix directly after a design discussion; approval is decided at the pull request | private |
| 2026-12-28 | waiver | FR-02, AC-44 | claude-opus-5-6 | — | owner asked for the change directly after a design discussion; approval is decided at the pull request | private |
| 2026-12-28 | discussion | FR-01 (Codex setup text, no read-only mark), AC-45 | claude-opus-5-6 | gemini-4-neon-medium | done | private |
| 2026-12-28 | approval | FR-01 (Codex setup text, no read-only mark), AC-45 | claude-opus-5-6 | — | owner | private |
