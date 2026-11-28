---
id: atlas.architecture
type: architecture
status: verified
last_updated: 2026-11-27
---

# FaberSEP Atlas — Architecture Guide

> **Purpose:** Documents the verified technical architecture of `@fabersep/atlas` — runtime environment, module boundaries, core data flows, public interfaces, and architectural invariants. Grounded strictly in codebase reality.

---

## 1. System Overview & Runtime Topology

FaberSEP Atlas (`@fabersep/atlas`) is a single-process **TypeScript / Node.js (`>=20`, ESM)** CLI tool, programmatic library, and zero-dependency **stdio MCP server** (`faber-atlas mcp`). It runs 100% locally with no daemon, no external database, and no network access.

Parsing is powered by `web-tree-sitter` WASM grammars shipped per language pack (`typescript`, `dart`, `csharp`, `msbuild`, `json`, `yaml`). Scan results are persisted as four deterministic files inside `<root>/.faber-atlas/` (configurable via `--out`), enabling millisecond-level incremental rescans and instant read-only queries.

```mermaid
flowchart TD
    Caller["AI Agent (MCP) / Developer (CLI) / Library"] --> Entry["CLI (src/cli.ts) & MCP Server (src/mcp/server.ts)"]
    Entry --> Scanner["Incremental Scanner (src/scan/)"]
    Scanner --> Packs["Language Packs (packs/*)"]
    Packs --> WASM["web-tree-sitter WASM Grammars (grammars/)"]
    Scanner --> Graph["Topology & Centrality (src/graph/)"]
    Graph --> Outputs["Local Artifacts (.faber-atlas/*.json, .txt, .md)"]
    Entry --> Queries["Queries: map, brief, neighborhood, flow, impact, hubs, health"]
    Queries --> Outputs
    Entry --> Ops["Setup & Diagnostics: init, doctor, stats"]
    Ops --> Metrics["Local Metrics Log (.faber-atlas/metrics.jsonl)"]
```

---

## 2. Module Boundaries

> Focus on high-level module responsibilities and allowed dependencies; avoid embedding full file trees that drift quickly.

| Module / Directory | Responsibility | Allowed Dependencies | Notes |
| :--- | :--- | :--- | :--- |
| `src/cli.ts` | Argument parsing, command dispatch, exit codes, human/JSON formatting | `src/*`, `packs/index.ts` | Bin entry point (`faber-atlas`) |
| `src/mcp/` | Zero-dependency JSON-RPC 2.0 stdio MCP server and auto-freshness wrapper | `src/scan/`, `src/queries/`, `src/graph/`, `src/health/`, `src/metrics/`, `packs/index.ts` | Exposes 7 read-only tools over stdio |
| `src/scan/` | File walking coordination, incremental reuse (mtime + size), import resolution, AST role inference, dependency audit | `src/walk/`, `src/packs/`, `src/graph/`, `src/outputs.ts`, `src/tokens.ts` | Never parses unchanged files unless `--full` |
| `src/walk/` | Directory traversal honoring `.gitignore`, `.contextignore`, defaults, and `--exclude` | `ignore`, Node `fs`/`path` | Dot folders (including `.faber-atlas/`) are skipped |
| `src/queries/` | Read-only structural queries: layered `map` (`--zoom 0|1|2`), `neighborhood`, `flow`, `impact` | `src/model.ts`, `src/text/`, `src/tokens.ts` | Pure functions over `CodeMap` + `Topology` |
| `src/graph/` | Dependency graph construction, centrality score, PageRank, cluster grouping, import cycle detection | `src/model.ts` | Deterministic node/edge ordering |
| `src/health/` | File/function line limits, nesting depth, duplicate block detection, report diffing (`health-compare`) | `src/model.ts`, `src/packs/` | Requires explicit limits; never assumes defaults |
| `src/text/` | Compact text renderers (briefs, skeletons, JSON/YAML shape folding, `project_structure.md`) | `src/model.ts`, `src/packs/symbols.ts` | Keeps large enums/constants/data files bounded |
| `src/init/` | One-time, global multi-agent MCP config, Scout files in the user's folders, optional project `AGENTS.md` block; planner/applier/undo | Node `fs`/`path`/`os` | `--preview` writes nothing; `<file>.faber-atlas.bak` backup on first edit; never rewrites a file that is not plain JSON |
| `src/metrics/` | Privacy-first local `metrics.jsonl` logger, `stats` aggregator, `--share` anonymized card, read-only `doctor` | `src/outputs.ts`, `src/queries/map.ts`, `src/walk/`, `src/tokens.ts` | Strictly zero paths, code, or symbol names in metrics/share |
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
    Scan->>Scan: resolveImports() + inferFileRoles() + dependencyAudit()
    Scan->>Graph: buildTopology(records)
    Scan->>Out: writeOutputs(ast_code_map.json, topology.json, TopologyFULL.txt, project_structure.md)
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

---

## 4. Public Interfaces & Contracts

- **CLI Commands (`faber-atlas <command>`):**
  - `scan <folder>` (`--out`, `--exclude`, `--full`, `--json`)
  - `map [<path>]` (`--zoom 0|1|2`, `--include-tests`, `--fields`, `--full`, `--depth`, `--folders`, `--fresh`, `--root`, `--out`)
  - `brief <file>...` (`--fresh`, `--root`, `--out`)
  - `neighborhood <file>...` (`--budget`, `--contents`, `--list`, `--fresh`, `--root`, `--out`, `--json`)
  - `flow <symbol>` / `impact <symbol>` (`--depth`, `--include-tests`, `--fresh`, `--root`, `--out`, `--json`)
  - `hubs` (`--top`, `--fresh`, `--root`, `--out`, `--json`)
  - `health <folder>` (explicit limit flags required, `--out`, `--json`) & `health-compare <before> <after>` (`--json`)
  - `mcp` (`--root`, `--out`, `--no-fresh`)
  - `init` (`--apply`, `--undo`, `--engine`, `--root`, `--agents-md`, `--json`)
  - `stats` (`--root`, `--out`, `--days`, `--share`, `--json`)
  - `doctor` (`--root`, `--out`, `--json`)
  - Exit codes: `0` success, `1` runtime/doctor failure, `2` usage/validation error.
- **MCP Tools (`faber-atlas mcp`, server name `faber-atlas`):** `map`, `brief`, `neighborhood`, `flow`, `impact`, `hubs`, `health`.
- **Programmatic Library (`@fabersep/atlas`):** Exports `scan`, `renderMap`, `flow`, `impact`, `renderFlow`, `neighborhood`, `hubs`, `health`, `compareHealth`, `McpHandler`, `serveMcp`, `planOrApplyInit`, `computeStats`, `runDoctor`, `PACKS`, and TypeScript types from `src/index.ts`.
- **On-Disk Artifacts (`<root>/.faber-atlas/`):** `ast_code_map.json`, `topology.json`, `TopologyFULL.txt`, `project_structure.md`, and append-only `metrics.jsonl` (rotated at 10 MB / 90 days).

---

## 5. Cross-Cutting Concerns

| Concern | Status | Implementation / Approach | Location |
| :--- | :--- | :--- | :--- |
| **Error Handling** | Implemented | Typed errors (`OutputMissingError`, `OutputVersionError`, `UnknownSymbolError`, `HealthLimitsError`, `ParseError`); broken source files recorded without aborting scan | `src/outputs.ts`, `src/queries/flow.ts`, `src/health/types.ts` |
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

### Prohibited Practices
- ❌ **Leaking project identifiers into metrics/share:** Never write repo names, file paths, symbol names, or source snippets into `metrics.jsonl` or `stats --share`.
- ❌ **Silently guessing unsupported languages or health limits:** Unsupported files must be listed as `other` with no symbols; `health` must reject missing limit flags.
- ❌ **Destructive config edits in `init`:** Never overwrite user MCP configs or `AGENTS.md` without dry-run default, managed blocks, and `.bak` backup.

---

## 7. Technical Debt & Open Architectural Questions

- **GAP-01 (Language coverage):** Python, Go, and Rust packs are not yet included in v0.1 (Python tracked separately).
- **GAP-02 (Codex auto-wiring):** `faber-atlas init` auto-wires Claude Code, Claude Desktop, Antigravity, and Cursor MCP configs; Codex CLI MCP config remains manual (printed as guidance).
- **GAP-03 (Dynamic dispatch / deep generics):** Tree-sitter static call resolution handles typed fields/constructors, `implements`, and common event/job/MediatR bridges, but does not replace a full compiler semantic layer (deferred to Phase 4 in `ROADMAP.md`).
