---
id: atlas.feature.02_init_stats_and_doctor
type: feature_prd
status: verified
last_updated: 2026-11-28
---

# Feature 02: Multi-Agent Init, Doctor & Privacy-First Stats/Share

## 1. Problem & Goal
Developers adopting Atlas need three things beyond the core engine:
1. A safe, one-time setup (`faber-atlas init`, run once per computer, not per project) that wires the MCP server into their AI coding tools without risking destructive edits.
2. A read-only health check (`faber-atlas doctor`) that verifies their local setup, index freshness, and `.gitignore` hygiene.
3. A 100% local, zero-telemetry measurement view (`faber-atlas stats` and `stats --share`) so users can see their real token compression, scan speed, and MCP usage — and optionally share an anonymized benchmark card.

## 2. Functional Requirements

- **FR-01 (Multi-Agent Init — Direct Apply, Preview, Scout & Undo):**
  - `faber-atlas init` auto-detects installed agent environments (Claude Code, Antigravity, Cursor) or accepts explicit `--engine` flags (also `claude-desktop`).
  - Init runs once and serves every project (`02/AC-12`): each tool gets one global entry with no project pinned (`npx -y @fabersep/atlas mcp`; Claude Code: top-level `mcpServers` in `~/.claude.json`, Antigravity: `~/.gemini/config/mcp_config.json`, Cursor: `~/.cursor/mcp.json`). Per-project entries an earlier build wrote (`projects[<root>].mcpServers` in `~/.claude.json`) are removed. Running init again, in any folder, changes nothing. Claude Desktop has no project folder, so its entry keeps `--root` and init says which project it maps and which it mapped before.
  - The MCP server finds the project itself (`02/AC-18`): `--root` when given; else the nearest folder with `.git` at or above the client's workspace root from MCP `roots/list` (the one holding the start folder, or the first), or at or above the folder the tool started it in. It never maps the user's home folder or the file system root (`02/AC-19`): such a call returns an error that tells the agent to call again with `root`.
  - Every MCP tool takes an optional `root` (absolute project path) for clients that start the server outside the project, such as the Antigravity app, which starts it in `/` (`02/AC-20`). It goes up to the git root like any other start folder and is refused when relative, missing, the home folder or `/`. When the client can list roots but none have given a project yet, the server asks again before the call. The server writes its start folder and the client's roots to stderr, which clients keep in their MCP logs. The Antigravity Scout block tells the agent to always pass `root`.
  - A config file that is not plain JSON (comments, a half-written file) is never rewritten: init leaves it as it is and prints the entry to add by hand (`02/AC-13`). The `.bak` backup keeps the original file's permissions (`02/AC-14`).
  - Applies directly by default (creating a `<file>.faber-atlas.bak` backup on first edit of any existing file), wiring the `faber-atlas` MCP server and installing default read-only Scout configs in the user's own folders, so they apply in every project (`claude-code`: `~/.claude/agents/atlas-scout.md` with `model: haiku`, `effort: low`; `antigravity`: managed Scout block in its global rules `~/.gemini/GEMINI.md` with `Model: "flash"`). Pass `--no-scout` to skip Scout setup.
  - `--preview` (alias `--dry-run`) prints planned Before/After changes without modifying files.
  - For Claude Code, init also adds a short managed block to its global instructions `~/.claude/CLAUDE.md` saying when to use Atlas and how to load its tools (`02/AC-21`; `--no-rules` skips it), because Claude Code shows MCP tools by name only until the model loads them: in a measurement on 2026-11-28 (Sonnet, small TypeScript repo) Atlas was used in 0 of 4 questions without the block and in 2 of 4 and 2 of 6 with it. It also adds `mcp__faber-atlas` to `permissions.allow` in `~/.claude/settings.json`, so Atlas's read-only tools run without a prompt (`02/AC-22`; `--no-allow` skips it). Antigravity's permission file is not documented, so init only tells the user to choose "Always allow" at the first prompt.
  - The MCP server sends `instructions` at `initialize` and marks `map`, `flow` and `impact` always loaded for Claude Code (`02/AC-23`). Init also installs a session-start hook in Claude Code and Antigravity that puts the project's zoom 0 map in front of the model (`02/AC-24`; `--no-hooks` skips it); for Antigravity it also carries the workspace path to pass as `root`. Measured 2026-11-28 on the Immich server (778 files; 6 questions, one run each, Claude Code, low effort): with the hook, Sonnet made 35% fewer tool calls and read 16% fewer input tokens than without Atlas at the same cost and accuracy (6/6); Haiku went from 5/6 to 6/6 correct with 8% fewer tool calls and 13% fewer input tokens. The CLAUDE.md block alone did not reduce work. On a ~5k-line repository the hook added cost, so small projects gain little.
  - `--agents-md` (opt-in, per project) upserts a general `<!-- faber-atlas:start -->` navigation block into the current project's `AGENTS.md`; it is the only thing init writes into a project.
  - `--undo` cleanly removes only the `faber-atlas` MCP entry, Scout agent file, and managed blocks.
  - Engines without a verified auto-wire path (e.g., Codex) are reported honestly as manual setup with copy-paste guidance.
- **FR-01b (Dedicated Scout Configuration — `faber-atlas scout`):**
  - Lists current Scout model/effort per supported environment and lets users pick interactively from stable tier aliases (or custom model names) or set directly via `--engine`, `--model`, and `--effort` (`low` default for speed/cost). Supports optional `--discover` to query live `agy models` with graceful offline fallback.
- **FR-02 (Read-Only Doctor):**
  - `faber-atlas doctor` runs read-only checks and reports `PASS`, `WARN`, or `FAIL` for: Node version (`>=20`), index existence and schema compatibility, index freshness (stale/modified file count), parse errors, `.gitignore` coverage for `.faber-atlas/`, and local metrics log hygiene.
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
| FR-01 | `02/AC-01`, `02/AC-02`, `02/AC-03`, `02/AC-04`, `02/AC-12`, `02/AC-13`, `02/AC-14`, `02/AC-17`, `02/AC-18`, `02/AC-19`, `02/AC-20`, `02/AC-21`, `02/AC-22`, `02/AC-23`, `02/AC-24` |
| FR-01b | `02/AC-11` |
| FR-02 | `02/AC-05`, `02/AC-06`, `02/AC-15` |
| FR-03 | `02/AC-07`, `02/AC-08`, `02/AC-16` |
| FR-04 | `02/AC-09` |
| FR-05 | `02/AC-10` |
