---
id: atlas.feature.02_init_stats_and_doctor.bdd
type: acceptance_criteria
status: verified
last_updated: 2026-11-27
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
- **THEN** the existing server entry is preserved, a `.bak` backup is created, the `faber-atlas` MCP server entry is added, and the default read-only Scout subagent is created with `haiku` and `low` effort.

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

## Read-Only Doctor (FR-02)

### 02/AC-05: Doctor reports PASS on a healthy, freshly scanned repository
- **GIVEN** a scanned repository whose `.faber-atlas/` folder is ignored in `.gitignore` and has no stale or broken files
- **WHEN** the user runs `faber-atlas doctor`
- **THEN** all checks report `PASS`, exit code is `0`, and no files are modified.

### 02/AC-06: Doctor reports FAIL when index is missing and WARN when index is stale or unignored
- **GIVEN** a repository with no index (or a modified source file after scan and missing `.gitignore` entry)
- **WHEN** the user runs `faber-atlas doctor`
- **THEN** a missing index produces a `FAIL` check with exit code `1`, while stale files or missing `.gitignore` entry produce `WARN` checks without mutating files.

## Privacy-First Metrics Log (FR-03)

### 02/AC-07: Scan and MCP calls record numeric-only local metrics
- **GIVEN** a repository scanned with Atlas and queried via the MCP server
- **WHEN** `.faber-atlas/metrics.jsonl` is inspected
- **THEN** it contains both `scan` and `mcp_call` records with numeric counts, token estimates, and durations, and contains zero file paths, repository names, or symbol names.

### 02/AC-08: Metrics log rotates when exceeding retention limits
- **GIVEN** a `metrics.jsonl` containing entries older than 90 days
- **WHEN** a new metric event is recorded
- **THEN** entries older than 90 days are pruned while recent entries are preserved.

## Local Stats & Shareable Benchmark Card (FR-04, FR-05)

### 02/AC-09: Stats reports compression, zoom sizes, and runtime metrics
- **GIVEN** a scanned repository with recorded scan and MCP metrics
- **WHEN** the user runs `faber-atlas stats --json`
- **THEN** the output includes file/declaration counts, raw vs skeleton token reduction percentage, zoom 0/1/2 token sizes, MCP schema footprint, and scan/MCP call statistics.

### 02/AC-10: Shareable benchmark card contains strictly anonymized aggregate numbers
- **GIVEN** a scanned repository with distinctive directory, file, and symbol names
- **WHEN** the user runs `faber-atlas stats --share`
- **THEN** the generated Markdown card includes aggregate compression, zoom, and latency metrics and contains none of the repository's name, paths, or symbol identifiers.
