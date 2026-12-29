---
id: atlas.architecture
type: architecture
status: verified
last_updated: 2026-12-29
---

# FaberSEP Atlas — Architecture Guide

> **Purpose:** Documents the verified technical architecture of `@fabersep/atlas` — runtime environment, module boundaries, core data flows, public interfaces, and architectural invariants. Grounded strictly in codebase reality.

---

## 1. System Overview & Runtime Topology

FaberSEP Atlas (`@fabersep/atlas`) is a single-process **TypeScript / Node.js (`>=20`, ESM)** CLI tool, programmatic library, and zero-dependency **stdio MCP server** (`faber-atlas mcp`). It runs 100% locally with no daemon, no external database, and no network access.

Parsing is powered by `web-tree-sitter` WASM grammars shipped per language pack (`typescript`, `dart`, `csharp`, `python`, `msbuild`, `json`, `yaml`); the `markdown` pack reads documents line by line without a grammar. Scan results are persisted as four deterministic schema-locked files (`ast_code_map.json`, `topology.json`, `TopologyFULL.txt`, `project_structure.md`) plus three compact search/reference sidecars (`search_index.json`, `refs_index.json`, `search_index.meta.json`) inside `<root>/.faber-atlas/` (configurable via `--out`), enabling millisecond-level incremental rescans and fast lazy read-only queries.

```mermaid
flowchart TD
    Caller["AI Agent (MCP) / Developer (CLI) / Library"] --> Entry["CLI (src/cli.ts) & MCP Server (src/mcp/server.ts)"]
    Entry --> Scanner["Incremental Scanner (src/scan/)"]
    Scanner --> Packs["Language Packs (packs/*)"]
    Packs --> WASM["web-tree-sitter WASM Grammars (grammars/)"]
    Scanner --> Graph["Topology & Centrality (src/graph/)"]
    Graph --> Outputs["Local Artifacts (.faber-atlas/*.json, .txt, .md)"]
    Entry --> Queries["Queries: investigate, search, read, map, brief, neighborhood, flow, impact, hubs, health"]
    Queries --> Outputs
    Entry --> Ops["Setup & Diagnostics: init, doctor, stats"]
    Entry --> Hygiene["Output Hygiene: hygiene run (src/hygiene/)"]
    Hygiene --> Logs["Offloaded logs (.faber-atlas/logs/)"]
    Hygiene --> Metrics
    Ops --> Metrics["Local Metrics Log (.faber-atlas/metrics.jsonl)"]
```

---

## 2. Module Boundaries

> Focus on high-level module responsibilities and allowed dependencies; avoid embedding full file trees that drift quickly.

| Module / Directory | Responsibility | Allowed Dependencies | Notes |
| :--- | :--- | :--- | :--- |
| `src/bin.ts` | Bin entry point (`faber-atlas`): sends `hygiene` to `src/hygiene/cli.ts` without loading the language packs, everything else to `src/cli.ts` | `src/hygiene/cli.ts`, `src/cli.ts` (dynamic imports) | Keeps the wrapper's memory near Node's own floor |
| `src/cli.ts` | Argument parsing, command dispatch, exit codes, human/JSON formatting | `src/*`, `packs/index.ts` | Full CLI |
| `src/hygiene/` | Output Hygiene: config resolution and validation, token-based check-command matching, spawn without shell, streaming ANSI strip and secret redaction, small-output pass-through, `.part` log lifecycle and retention, content-kind detection, PASS line and Preview Card, opt-in Bash hook, `init` plans, `doctor` checks | `src/projectRoot.ts`, `src/version.ts`, `src/metrics/log.ts`, `src/init/` (plans), Node `child_process`/`fs` | CLI only (`hygiene run`, `hygiene hook`); never imported by `src/mcp/` |
| `src/mcp/` | Zero-dependency JSON-RPC 2.0 stdio MCP server, RAM index cache with Git working-tree stamp, and auto-freshness wrapper | `src/scan/`, `src/queries/`, `src/graph/`, `src/health/`, `src/metrics/`, `packs/index.ts` | Exposes 10 read-only tools over stdio (6 `alwaysLoad`, 4 deferred) |
| `src/scan/` | File walking coordination, incremental reuse (mtime + size) with 0-change short-circuit, import resolution, state of the paths documents name (`specPaths.ts`), AST role inference, dependency audit, sidecar index updates | `src/walk/`, `src/packs/`, `src/graph/`, `src/search/`, `src/outputs.ts`, `src/tokens.ts` | Never parses unchanged files unless `--full` |
| `src/walk/` | Directory traversal honoring `.gitignore`, `.contextignore`, defaults, and `--exclude` | `ignore`, Node `fs`/`path` | Dot folders (including `.faber-atlas/`) are skipped |
| `src/search/` | Compact pre-inverted BM25F full-text sidecar (`search_index.json`), compact inverted reference sidecar (`refs_index.json`), `<1 ms` freshness stamp (`search_index.meta.json`), and code-aware stemmer/tokenizer | `src/model.ts`, `src/queries/map.ts`, `src/version.ts`, Node `fs`/`path` | Zero external dependencies; lazy-loaded via `WeakMap` |
| `src/queries/` | Read-only structural queries: layered `map` (`--zoom 0|1|2`), `search`, `investigate`, `read`, `neighborhood`, demand-driven lazy `flow`, `impact` (including `diffImpact`), and spec links (`specs.ts`) | `src/model.ts`, `src/search/`, `src/text/`, `src/tokens.ts` | Pure functions over `CodeMap` + `Topology` |
| `src/graph/` | Dependency graph construction, centrality score, PageRank, cluster grouping, import cycle detection | `src/model.ts` | Deterministic node/edge ordering |
| `src/health/` | File/function line limits, nesting depth, duplicate block detection, report diffing (`health-compare`) | `src/model.ts`, `src/packs/` | Requires explicit limits; never assumes defaults |
| `src/text/` | Compact text renderers (briefs, skeletons, JSON/YAML shape folding, `project_structure.md`) | `src/model.ts`, `src/packs/symbols.ts` | Keeps large enums/constants/data files bounded |
| `src/init/` | One-time, global multi-agent MCP config, Scout files in the user's folders, optional project `AGENTS.md` block; planner/applier/undo | Node `fs`/`path`/`os` | `--preview` writes nothing; `<file>.faber-atlas.bak` backup on first edit; never rewrites a file that is not plain JSON |
| `src/metrics/` | Privacy-first local `metrics.jsonl` logger, `stats` aggregator, `--share` anonymized card, read-only `doctor` | `src/outputs.ts`, `src/queries/map.ts`, `src/walk/`, `src/tokens.ts`, `src/hygiene/doctor.ts` | Strictly zero paths, code, or symbol names in metrics/share |
| `packs/<lang>/` | Self-contained language pack implementing `LanguagePack` (WASM grammar, symbol/call/signal extraction, import resolution, fixtures) | `src/packs/`, `web-tree-sitter`, language grammar packages | Core never imports language-specific internals |
| `schema/` | Versioned JSON Schemas (`ast_code_map.schema.json`, `topology.schema.json`) and schema lock | None | Verified in `test/schemas.test.ts` with `ajv` |

---

## 3. Core Data & Execution Flows

### Flow 1: Incremental Scan & Index Persistence

```mermaid
sequenceDiagram
    participant Caller as CLI / MCP
    participant Scan as src/scan/scan.ts
    participant Walk as src/walk/walk.ts
    participant Pack as packs/<lang>
    participant Graph as src/graph/topology.ts
    participant Out as .faber-atlas/

    Caller->>Scan: scan({ root, out, packs })
    Scan->>Walk: walk(root, exclude)
    Walk-->>Scan: WalkedFile[] (path, sizeBytes, mtimeMs)
    Scan->>Out: previousCodeMap(out, GENERATOR_VERSION)
    loop Each file
        alt sizeBytes & mtimeMs unchanged
            Scan->>Scan: Reuse previous FileRecord
        else Modified or new
            Scan->>Pack: parse(source, file)
            Pack-->>Scan: symbols, imports, calls, signals, skeleton
        end
    end
    Scan->>Scan: resolveImports() + resolveSpecPaths() + inferFileRoles() + dependencyAudit()
    Scan->>Graph: buildTopology(records)
    Scan->>Out: writeOutputs() + buildOrUpdateSidecarIndexes() (search_index.json, refs_index.json, search_index.meta.json)
    Scan-->>Caller: { map, topology, out }
```

### Flow 2: Auto-Fresh MCP Tool Call

```mermaid
sequenceDiagram
    participant Agent as AI Coding Agent
    participant MCP as src/mcp/server.ts
    participant Scan as ensureFreshIndex()
    participant Query as src/queries/*
    participant Log as .faber-atlas/metrics.jsonl

    Agent->>MCP: JSON-RPC tools/call (e.g. flow, map, impact)
    MCP->>Scan: Incremental scan (unless --no-fresh)
    Scan-->>MCP: Fresh CodeMap + Topology
    MCP->>Query: Execute pure query
    Query-->>MCP: Formatted text / JSON
    MCP->>Log: Append anonymized timing & token counters
    MCP-->>Agent: JSON-RPC tool result
```

### Spec Links (documents, code and tests)

- **Extraction:** the `markdown` pack stores the IDs a document declares with the backticked paths next to them (`specs` on the file record); the code packs store the test names that hold an ID (`tests`). Both fields are optional and left out when empty. A pack marks prose with `document`, so an unread document does not make a code answer incomplete. The ID grammar is shared in `src/packs/specIds.ts`.
- **Resolution on every scan:** each path becomes `file`, `folder`, `unscanned` or `missing`, also for documents that were not read again. Ignored paths are answered from the same rules as the scan, which look only at the names in the parent folder, and symbolic links are never followed.
- **Identity at query time:** `src/queries/specs.ts` groups declarations by feature folder (or document) and links tests by feature number and ID. A name that fits several features is listed with its candidates, never linked.
- **Boundaries:** documents have no symbols, so code search, the map, the import graph and code health do not see their content. Hooks call `search` without the spec lookup. An excerpt is read only when the file is still the scanned file and not a link.

### Flow 3: Output Hygiene (`faber-atlas hygiene run -- <command>`)

```mermaid
sequenceDiagram
    participant Agent as AI Agent / Developer
    participant Run as src/hygiene/run.ts
    participant Cap as src/hygiene/capture.ts
    participant Child as Command (no shell, stdin ignored)
    participant Logs as .faber-atlas/logs/

    Agent->>Run: hygiene run [flags] -- cmd args
    Run->>Run: Resolve git root (null for the home folder), load and validate config (flags > .faber-atlas.json > global > defaults)
    Run->>Child: spawn
    loop Each stdout/stderr chunk (arrival order)
        Child-->>Cap: bytes
        Cap->>Cap: First 8 KB of stdout: binary (magic bytes or NUL) or text
        Cap->>Cap: Text: cut into lines (16 KB segments for long lines), strip ANSI, redact, feed head/tail/error-line and stdout-kind trackers
        alt Still small (<= max_lines and <= max_bytes, or a file read <= max_read_bytes)
            Cap->>Cap: Keep in memory
        else Large or binary
            Cap->>Logs: .gitignore first, then append to <name>.part (stop at max_capture_mb, keep draining)
        end
    end
    Child-->>Run: close (exit code or signal)
    alt Never offloaded
        Run-->>Agent: The cleaned output, exactly
    else Offloaded
        Run->>Logs: Rename .part to <name>.<log|json|md|ext>, prune stale .part files and the oldest finished logs
        Run->>Run: Append a closed-enum hygiene event to metrics.jsonl
        Run-->>Agent: PASS line (check command, exit 0) or Preview Card
    end
```

- **Streaming and memory:** each stream keeps one partial line (at most a 16 KB segment, cut at a delimiter that does not split a token); trackers keep only bounded line prefixes (head, a ring of the last `max(10, preview_tail)` lines, the first 10 error lines); the small-output buffer is at most `max_bytes` plus one segment; the JSON buffer is at most `min(2 MB, max_capture_mb)`. Past the capture cap only the first 4 KB of each line is decoded for the preview, and a garbage collection runs every 2 MB read, so pipe buffers do not pile up.
- **Redaction:** text is handled as latin1 strings (one char per byte), so patterns never corrupt other bytes and logs keep the raw bytes; redaction happens before any write, so a `SIGKILL` leaves no unredacted secret on disk. A PEM block is masked line by line with per-stream state.
- **`.part` lifecycle:** the log is written as `<UTC time>-<pid>-<seq>-<slug>.part` and renamed when the run ends (`SIGINT`/`SIGTERM` are forwarded to the child first). Pruning never touches another run's `.part`; a `.part` whose process is dead, or unchanged for an hour, is stale and removed.
- **`hygiene` metric event:** `{ ts, event: "hygiene", mode: check|general, outcome: pass_line|card|fail_card|interrupted, kind: text|json|ndjson|markdown|binary, rawLines, rawBytes, emittedLines, emittedBytes, redactions, durationMs }`; no command, path or output text.

---

## 4. Public Interfaces & Contracts

- **CLI Commands (`faber-atlas <command>`):**
  - `scan <folder>` (`--out`, `--exclude`, `--full`, `--json`)
  - `search <query>` (`--folder`, `--limit`, `--include-tests`, `--fresh`, `--root`, `--out`, `--json`)
  - `investigate <query>` (`--budget`, `--folder`, `--limit`, `--depth`, `--include-tests`, `--fresh`, `--root`, `--out`, `--json`)
  - `read <target>` (`--max-lines`, `--fresh`, `--root`, `--out`, `--json`)
  - `map [<path>]` (`--zoom 0|1|2`, `--include-tests`, `--fields`, `--full`, `--depth`, `--folders`, `--fresh`, `--root`, `--out`)
  - `brief <file>...` (`--fresh`, `--root`, `--out`)
  - `neighborhood <file>...` (`--budget`, `--contents`, `--list`, `--fresh`, `--root`, `--out`, `--json`)
  - `flow <symbol>` / `impact <symbol> | --diff [--base <ref>]` (`--depth`, `--include-tests`, `--fresh`, `--root`, `--out`, `--json`)
  - `hubs` (`--top`, `--fresh`, `--root`, `--out`, `--json`)
  - `health <folder>` (explicit limit flags required, `--out`, `--json`) & `health-compare <before> <after>` (`--json`)
  - `mcp` (`--root`, `--out`, `--no-fresh`)
  - `init` (applies directly; `--preview`, `--undo`, `--details`, `--yes`, `--engine`, `--root`, `--agents-md`, `--no-scout`, `--no-rules`, `--no-allow`, `--no-hooks`, `--output-hook`, `--json`)
  - `stats` (`--root`, `--out`, `--days`, `--share`, `--json`)
  - `doctor` (`--root`, `--out`, `--json`)
  - `hygiene run` (`--mode auto|check|general`, `--no-redact`, `--max-lines`, `--max-bytes`, `--preview-head`, `--preview-tail`, `--preview-line-chars`, `--max-logs`, `--max-total-mb`, `--max-capture-mb`, then `-- <command>`) and `hygiene hook` (opt-in Claude Code Bash `PreToolUse` hook); `hygiene run` exits with the command's code (`128 + signal` when killed), `2` on a usage or config error, `127` when the command is not found
  - Exit codes: `0` success, `1` runtime/doctor failure, `2` usage/validation error.
- **MCP Tools (`faber-atlas mcp`, server name `faber-atlas`):** 10 read-only tools — 6 `alwaysLoad` (`investigate`, `search`, `map`, `flow`, `impact` with `diff`/`base`, `read`) and 4 deferred (`brief`, `neighborhood`, `hubs`, `health`).
- **Programmatic Library (`@fabersep/atlas`):** Exports `scan`, `renderMap`, `search`, `investigate`, `readTarget`, `flow`, `impact`, `diffImpact`, `renderFlow`, `neighborhood`, `hubs`, `health`, `compareHealth`, `MCP_TOOLS`, `McpHandler`, `serveMcp`, `planOrApplyInit`, `computeStats`, `runDoctor`, `PACKS`, and TypeScript types from `src/index.ts`.
- **On-Disk Artifacts (`<root>/.faber-atlas/`):** `ast_code_map.json`, `topology.json`, `TopologyFULL.txt`, `project_structure.md`, pre-inverted BM25F `search_index.json`, compact inverted `refs_index.json`, freshness stamp `search_index.meta.json`, append-only `metrics.jsonl` (rotated at 10 MB / 90 days), and `logs/` (Output Hygiene logs, pruned to `max_logs` / `max_total_mb`).
- **Config files (Output Hygiene):** repo-root `.faber-atlas.json` (committed, team-shared) and `$FABER_USER_HOME/.faber/atlas/config.json` (else `~/.faber/atlas/config.json`).

---

## 5. Cross-Cutting Concerns

| Concern | Status | Implementation / Approach | Location |
| :--- | :--- | :--- | :--- |
| **Error Handling** | Implemented | Typed errors (`OutputMissingError`, `OutputVersionError`, `UnknownSymbolError`, `HealthLimitsError`, `ParseError`); broken source files recorded without aborting scan (a syntax error leaves the file `partial` with its recovered declarations); a damaged stored index is rebuilt by the next scan; outputs are written atomically | `src/outputs.ts`, `src/queries/flow.ts`, `src/health/types.ts` |
| **Configuration & Defaults** | Implemented | Zero-config defaults (`.faber-atlas`, `zoom=1` in MCP, `--fresh` on in MCP); explicit flags override | `src/cli.ts`, `src/mcp/server.ts` |
| **Caching & Incrementality** | Implemented | Reuse parsed `FileRecord` when `sizeBytes`, `mtimeMs`, `schemaVersion`, and `generatorVersion` match | `src/scan/scan.ts`, `src/outputs.ts` |
| **Security & Privacy** | Implemented | Zero network, zero telemetry, secret files excluded by default, `metrics.jsonl` and `--share` strip all paths/names/code | `src/walk/`, `src/metrics/` |
| **Logging & Diagnostics** | Implemented | Read-only `doctor` (PASS/WARN/FAIL) and local `metrics.jsonl` counters | `src/metrics/` |
| **Testing & Quality Gates** | Implemented | Strict TypeScript build, Node built-in test runner, golden fixture checks per pack, JSON Schema lock test | `test/`, `packs/*/fixtures/` |

---

## 6. Architectural Invariants & Anti-Patterns

### Invariants (Must Hold)
- **Deterministic outputs:** Identical source trees produce byte-identical normalized outputs across runs and supported Node versions (`>=20`).
- **Strict schema compatibility:** Readers refuse artifacts whose `schemaVersion` differs from `SCHEMA_VERSION` instead of silently migrating.
- **Zero-LLM & zero-network guarantee:** Core scanning, queries, MCP, stats, and doctor never make HTTP requests or call AI models.
- **Pack isolation:** Core modules depend only on the `LanguagePack` interface, never on concrete language packs.
- **MCP stays read-only:** command execution (`hygiene run`) is CLI only and never exposed through `faber-atlas mcp`.

### Prohibited Practices
- ❌ **Leaking project identifiers into metrics/share:** Never write repo names, file paths, symbol names, or source snippets into `metrics.jsonl` or `stats --share`.
- ❌ **Silently guessing unsupported languages or health limits:** Unsupported files must be listed as `other` with no symbols; `health` must reject missing limit flags.
- ❌ **Destructive config edits in `init`:** Never overwrite user MCP configs or `AGENTS.md` without managed blocks or markers and a `.bak` backup, never remove what Atlas did not write, and never print their other contents.

---

## 7. Technical Debt & Open Architectural Questions

- **GAP-01 (Language coverage):** Go and Rust packs are not yet included.
- **GAP-02 (Codex auto-wiring):** `faber-atlas init` auto-wires Claude Code, Claude Desktop, Antigravity, and Cursor MCP configs; Codex CLI MCP config remains manual (init prints the exact `codex mcp add` command and TOML entry, `02/AC-34`).
- **GAP-03 (Dynamic dispatch / deep generics):** Tree-sitter static call resolution handles typed fields/constructors, `implements`, and common event/job/MediatR bridges, but does not replace a full compiler semantic layer (deferred to Phase 4 in `ROADMAP.md`). A Python or TypeScript call through an import goes to the file that import names (`docs/features/01-core-atlas/prd.md`, FR-04). Calls without a named import, typed receivers, inherited methods and the other packs are matched by name, so equal names can link wrongly (`docs/features/07-python-pack/prd.md`, GAP-01).
