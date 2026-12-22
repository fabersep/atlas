---
id: atlas.feature.01_core_atlas
type: feature_prd
status: verified
last_updated: 2026-12-22
---

# Feature 01: Core Atlas Engine, Queries & MCP Server

## 1. Summary
Provides incremental Tree-sitter repository scanning across 6 language packs (`typescript`, `dart`, `csharp`, `msbuild`, `json`, `yaml`), deterministic symbol/dependency graphs, layered zoom maps, declaration briefs, token-budgeted neighborhoods, execution flow and impact tracing, code health checks, and a zero-dependency stdio MCP server with automatic freshness.

## 2. Functional Requirements

- **FR-01 (Incremental Scanning):** Scan a repository into `<out>` (default `.faber-atlas/`), skipping ignored/secret files, reusing unchanged files by size and modification time, recording broken files without aborting, listing unsupported extensions honestly, and writing the outputs atomically (a temporary file in the same folder, then a rename). A syntax error does not drop the file (CIN-04): the declarations Tree-sitter recovered outside the broken part are kept, and the file is marked `partial` with its first error (JSON and MSBuild files keep the old behavior: an unreadable file has no declarations). A truncated or invalid stored `ast_code_map.json` is ignored and rebuilt by the next scan.
- **FR-02 (Layered Zoom Map & AST Signals):** Render compact maps at `--zoom 0` (folders + counts + role tags), `--zoom 1` (files + top-level symbols, tests excluded by default), and `--zoom 2` (method-level map with optional `--fields`, `--full`, `--depth`, `--folders`), extracting deterministic entrypoints, thrown exceptions, and closed-vocabulary roles (`http`, `event`, `job`, `db`, `auth`, `ui`, `io`).
- **FR-03 (Briefs & Token-Budgeted Neighborhoods):** Produce bounded declaration skeletons and folded data shapes (`brief`), and return target files plus surrounding importers/imports within an optional token budget (`neighborhood`).
- **FR-04 (Execution Flow & Impact):** Trace downstream call, implementation, event, job, and MediatR chains (`flow`) and upstream callers/entrypoints (`impact`) with cycle guards and depth limits.
- **FR-05 (Hubs & Code Health):** Rank most central files (`hubs`) and evaluate explicit file/function length, nesting depth, duplicate blocks, and import cycles (`health`, `health-compare`).
- **FR-06 (Stdio MCP Server & Auto-Freshness):** Expose `map`, `brief`, `neighborhood`, `flow`, `impact`, `hubs`, and `health` over stdio JSON-RPC (`faber-atlas mcp`) with automatic incremental scan before queries (disableable via `--no-fresh`; also available on CLI via `--fresh`).
- **FR-07 (Versioned Schemas & Pack Contract):** Validate JSON outputs against versioned schemas and allow adding new language packs with golden fixtures without changing core modules.

## 3. Verification
All requirements in Feature 01 are verified by the 37 automated tests in `test/` (covering `CIN-01` through `CIN-21` and Phases 1–3).
