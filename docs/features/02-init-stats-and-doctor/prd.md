---
id: atlas.feature.02_init_stats_and_doctor
type: feature_prd
status: verified
last_updated: 2026-11-28
---

# Feature 02: Multi-Agent Init, Doctor & Privacy-First Stats/Share

## 1. Problem & Goal
Developers adopting Atlas need three things beyond the core engine:
1. A safe, one-command setup (`faber-atlas init`) that wires the MCP server into their AI coding tools (and optionally adds a concise instruction block to `AGENTS.md`) without risking destructive edits.
2. A read-only health check (`faber-atlas doctor`) that verifies their local setup, index freshness, and `.gitignore` hygiene.
3. A 100% local, zero-telemetry measurement view (`faber-atlas stats` and `stats --share`) so users can see their real token compression, scan speed, and MCP usage — and optionally share an anonymized benchmark card.

## 2. Functional Requirements

- **FR-01 (Multi-Agent Init — Direct Apply, Preview, Scout & Undo):**
  - `faber-atlas init` auto-detects installed agent environments (Claude Code, Antigravity, Cursor) or accepts explicit `--engine` flags (also `claude-desktop`).
  - The server entry is per project wherever the tool allows it, so running init in a second project never repoints the first (`02/AC-12`): Claude Code gets a local-scope entry under `projects[<root>].mcpServers` in `~/.claude.json` (what `claude mcp add` writes; an older top-level `faber-atlas` entry is moved there), Cursor gets `<root>/.cursor/mcp.json`. Antigravity and Claude Desktop have one global config; init writes it and says which project Atlas now maps and which it mapped before.
  - A config file that is not plain JSON (comments, a half-written file) is never rewritten: init leaves it as it is and prints the entry to add by hand (`02/AC-13`). The `.bak` backup keeps the original file's permissions (`02/AC-14`).
  - Applies directly by default (creating a `.bak` backup on first edit of any existing file), wiring the `faber-atlas` MCP server and installing default read-only Scout configs (`claude-code`: `.claude/agents/atlas-scout.md` with `model: haiku`, `effort: low`; `antigravity`: managed Scout block in `AGENTS.md` with `Model: "flash"`). Pass `--no-scout` to skip Scout setup.
  - `--preview` (alias `--dry-run`) prints planned Before/After changes without modifying files.
  - `--agents-md` (opt-in) upserts a general `<!-- faber-atlas:start -->` navigation block into `AGENTS.md`.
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
- No editing of `AGENTS.md` beyond the Antigravity Scout block (added only when Antigravity is targeted and Scout is on) and the general navigation block (only with `--agents-md`).
- No modification of files during `doctor` or `stats`.

## 4. Scenario Coverage Matrix

| Requirement | Acceptance Criteria |
| :--- | :--- |
| FR-01 | `02/AC-01`, `02/AC-02`, `02/AC-03`, `02/AC-04`, `02/AC-12`, `02/AC-13`, `02/AC-14`, `02/AC-17` |
| FR-01b | `02/AC-11` |
| FR-02 | `02/AC-05`, `02/AC-06`, `02/AC-15` |
| FR-03 | `02/AC-07`, `02/AC-08`, `02/AC-16` |
| FR-04 | `02/AC-09` |
| FR-05 | `02/AC-10` |
