---
id: atlas.feature.02_init_stats_and_doctor.bdd
type: acceptance_criteria
status: verified
last_updated: 2026-11-28
---

# Feature 02: Acceptance Criteria (BDD)

## Multi-Agent Init & Scout (FR-01, FR-01b)

### 02/AC-01: Init preview inspects changes without modifying files
- **GIVEN** a project directory and a user home directory containing existing agent configuration files
- **WHEN** the user runs `faber-atlas init --preview`
- **THEN** the command prints a preview of planned MCP and Scout configuration changes and leaves all files on disk unmodified.

### 02/AC-02: Init applies directly with backup, preserves other servers, and installs default Scout
- **GIVEN** an agent MCP configuration file that already defines another MCP server
- **WHEN** the user runs `faber-atlas init --engine claude-code`
- **THEN** the existing server entry is preserved, a `.bak` backup is created, the `faber-atlas` MCP server entry is added for this project only (`projects[<root>].mcpServers` in `~/.claude.json`, never at the top level), and the default read-only Scout subagent is created with `haiku` and `low` effort.

### 02/AC-03: Init managed blocks are idempotent and preserve custom rules
- **GIVEN** a project directory with an existing `AGENTS.md` containing custom rules
- **WHEN** the user runs `faber-atlas init --engine antigravity --agents-md` twice
- **THEN** the custom rules are preserved intact and exactly one Scout block (`flash`) and one navigation block appear in `AGENTS.md`.

### 02/AC-04: Init undo removes only Atlas MCP, Scout, and managed blocks
- **GIVEN** an environment previously configured with `faber-atlas init --agents-md`
- **WHEN** the user runs `faber-atlas init --undo --agents-md`
- **THEN** the `faber-atlas` MCP server entry, Scout subagent file, and managed blocks are removed while all other servers and user instructions remain intact.

### 02/AC-11: Scout command updates model and effort per environment
- **GIVEN** a project directory
- **WHEN** the user runs `faber-atlas scout --engine claude-code --model sonnet --effort medium` and `faber-atlas scout --engine antigravity --model flash_lite`
- **THEN** each environment's Scout configuration is updated cleanly and reported accurately by `faber-atlas scout`.

### 02/AC-12: Each project keeps its own server entry
- **GIVEN** a user who runs `faber-atlas init` in one project and then in a second one
- **WHEN** Claude Code or Cursor is targeted
- **THEN** each project has its own `faber-atlas` entry whose `--root` is that project (Claude Code: `projects[<root>].mcpServers` in `~/.claude.json`, an older top-level entry moved there; Cursor: `<root>/.cursor/mcp.json`), and the first project still maps itself
- **AND** for Antigravity and Claude Desktop, which read one global config, init says which project Atlas now maps and which it mapped before.

### 02/AC-13: A config that is not plain JSON is left untouched
- **GIVEN** an MCP config file with comments or broken JSON
- **WHEN** the user runs `faber-atlas init` for that tool
- **THEN** the file and its other servers are left exactly as they were, no backup is written, and init prints the `faber-atlas` entry to add by hand.

### 02/AC-14: The backup keeps the original permissions
- **GIVEN** a private config file (mode `0600`, as `~/.claude.json`)
- **WHEN** init backs it up before its first edit
- **THEN** the `.bak` file has the same mode, so it is no easier to read than the original.

### 02/AC-17: The CLI prints its version
- **GIVEN** an installed `faber-atlas`
- **WHEN** the user runs `faber-atlas --version`
- **THEN** it prints the version from `package.json` and exits `0`.

## Read-Only Doctor (FR-02)

### 02/AC-05: Doctor reports PASS on a healthy, freshly scanned repository
- **GIVEN** a scanned repository whose `.faber-atlas/` folder is ignored in `.gitignore` and has no stale or broken files
- **WHEN** the user runs `faber-atlas doctor`
- **THEN** all checks report `PASS`, exit code is `0`, and no files are modified.

### 02/AC-06: Doctor WARNs when the index is not built yet or stale, FAILs when it is unreadable
- **GIVEN** a repository with no index yet (as right after init), or a modified source file after a scan, or an index folder from an older build (another schema version, no `.gitignore` of its own and no entry in the repository's `.gitignore`)
- **WHEN** the user runs `faber-atlas doctor`
- **THEN** a missing index is a `WARN` that says it is built on the first MCP call or by `faber-atlas scan .` (exit code `0`), a stale file or an index folder that git does not ignore is a `WARN`, an unreadable index is a `FAIL` with exit code `1`, and no file is changed.

### 02/AC-15: The index folder ignores itself
- **GIVEN** a git repository without a `.gitignore` entry for `.faber-atlas/`
- **WHEN** it is scanned (by `faber-atlas scan` or the MCP server)
- **THEN** `.faber-atlas/.gitignore` holds `*`, the index never shows in `git status`, and doctor's `gitignore-hygiene` check passes.

## Privacy-First Metrics Log (FR-03)

### 02/AC-07: Scan and MCP calls record numeric-only local metrics
- **GIVEN** a repository scanned with Atlas and queried via the MCP server
- **WHEN** `.faber-atlas/metrics.jsonl` is inspected
- **THEN** it contains both `scan` and `mcp_call` records with numeric counts, token estimates, and durations, and contains zero file paths, repository names, or symbol names.

### 02/AC-08: Metrics log rotates when exceeding retention limits
- **GIVEN** a `metrics.jsonl` containing entries older than 90 days
- **WHEN** a new metric event is recorded
- **THEN** entries older than 90 days are pruned while recent entries are preserved.

### 02/AC-16: A tool name Atlas does not know is logged as "unknown"
- **GIVEN** an MCP client that calls a tool name Atlas does not offer (any text, such as a project or customer name)
- **WHEN** the call fails and its metric is recorded
- **THEN** `metrics.jsonl` records the tool as `unknown` and never the text the client sent.

## Local Stats & Shareable Benchmark Card (FR-04, FR-05)

### 02/AC-09: Stats reports compression, zoom sizes, and runtime metrics
- **GIVEN** a scanned repository with recorded scan and MCP metrics
- **WHEN** the user runs `faber-atlas stats --json`
- **THEN** the output includes file/declaration counts, raw vs skeleton token reduction percentage, zoom 0/1/2 token sizes, MCP schema footprint, and scan/MCP call statistics.

### 02/AC-10: Shareable benchmark card contains strictly anonymized aggregate numbers
- **GIVEN** a scanned repository with distinctive directory, file, and symbol names
- **WHEN** the user runs `faber-atlas stats --share`
- **THEN** the generated Markdown card includes aggregate compression, zoom, and latency metrics and contains none of the repository's name, paths, or symbol identifiers.
