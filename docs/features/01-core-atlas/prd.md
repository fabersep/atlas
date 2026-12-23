---
id: atlas.feature.01_core_atlas
type: feature_prd
status: draft
last_updated: 2026-12-24
---

# Feature 01: Core Atlas Engine, Queries & MCP Server

## 1. Summary
Provides incremental Tree-sitter repository scanning across 6 language packs (`typescript`, `dart`, `csharp`, `msbuild`, `json`, `yaml`), deterministic symbol/dependency graphs, layered zoom maps, declaration briefs, token-budgeted neighborhoods, execution flow and impact tracing, code health checks, and a zero-dependency stdio MCP server with automatic freshness.

## 2. Functional Requirements

- **FR-01 (Incremental Scanning):** Scan a repository into `<out>` (default `.faber-atlas/`), skipping ignored/secret files, reusing unchanged files by size and modification time, recording broken files without aborting, listing unsupported extensions honestly, and writing the outputs atomically (a temporary file in the same folder, then a rename). A syntax error does not drop the file (CIN-04): the declarations Tree-sitter recovered outside the broken part are kept, and the file is marked `partial` with its first error (JSON and MSBuild files keep the old behavior: an unreadable file has no declarations). A truncated or invalid stored `ast_code_map.json` is ignored and rebuilt by the next scan.
- **FR-02 (Layered Zoom Map & AST Signals):** Render compact maps at `--zoom 0` (folders + counts + role tags), `--zoom 1` (files + top-level symbols, tests excluded by default), and `--zoom 2` (method-level map with optional `--fields`, `--full`, `--depth`, `--folders`), extracting deterministic entrypoints, thrown exceptions, and closed-vocabulary roles (`http`, `event`, `job`, `db`, `auth`, `ui`, `io`).
- **FR-03 (Briefs & Token-Budgeted Neighborhoods):** Produce bounded declaration skeletons and folded data shapes (`brief`), and return target files plus surrounding importers/imports within an optional token budget (`neighborhood`).
- **FR-04 (Execution Flow & Impact):** Trace downstream call, implementation, event, job, and MediatR chains (`flow`) and upstream callers/entrypoints (`impact`) with cycle guards and depth limits. A call site may name the import it goes through (`via`, the specifier of that import as the file states it; a language pack sets it, and only when the file shows the call reaches that import). The graph uses it before any name lookup:
  - **Project file:** when the import resolves to one or more project files, the function or class is looked up in those files first. A name that collides with the same name in another file never wins over the imported file. If those files do not define the name (for example a package that re-exports it), the lookup goes on as before.
  - **External package or built-in:** when the import resolves only to packages or built-ins, the call links to no project function or class, whatever the project defines under that name. A call that crosses a boundary (`[db]`, `[http]`, `[queue]`, `[fs]`) still shows as an external node.
  - **No `via`, or an import that stays unresolved:** the lookup is unchanged (calling file, imported files, then a project-unique name), so maps from earlier scans and packs that do not set `via` behave as before.
  - The Python pack sets `via` for a bare call of an imported function, for the construction of an imported class and for a call through an imported module; the TypeScript pack for a bare call of a named import, a call through a namespace import (`import * as m`) and a static call on an imported class. Other packs are unchanged.
- **FR-05 (Hubs & Code Health):** Rank most central files (`hubs`) and evaluate explicit file/function length, nesting depth, duplicate blocks, and import cycles (`health`, `health-compare`).
- **FR-06 (Stdio MCP Server & Auto-Freshness):** Expose `map`, `brief`, `neighborhood`, `flow`, `impact`, `hubs`, and `health` over stdio JSON-RPC (`faber-atlas mcp`) with automatic incremental scan before queries (disableable via `--no-fresh`; also available on CLI via `--fresh`).
- **FR-07 (Versioned Schemas & Pack Contract):** Validate JSON outputs against versioned schemas and allow adding new language packs with golden fixtures without changing core modules.

## 3. Verification
All requirements in Feature 01 are verified by the 37 automated tests in `test/` (covering `CIN-01` through `CIN-21` and Phases 1–3).

## 4. Non-Goals
- **NG-01:** Type inference across files. A receiver typed from an annotation or a field keeps the existing class lookup; `via` covers calls whose import the file shows directly.
- **NG-02:** Following re-exports (`__init__.py`, `export * from`) to the file that defines the name. A name the imported file does not define falls back to the old lookup.
- **NG-03:** `via` for aliased imports in TypeScript (`import { a as b }`) and for default imports. They keep the old lookup.
- **NG-04:** Other packs (C#, Dart) are unchanged.

## 5. Edge Cases & Failure Modes

| Condition | Expected System Response |
| :--- | :--- |
| **Two imported modules both define `create`** | `a.create()` links to the `create` of `a` only |
| **Imported function exists only in an external package; the project has one function of that name** | No link to the project function |
| **Imported class from an external package; the project has a class of that name** | No link to the project class |
| **Import resolves to files and an unresolved target** | The file lookup runs first; the old lookup is the fallback |
| **A map written before `via` existed** | Read as before; calls link by the old rules |

## 6. Decisions & Rejected Alternatives

| Decision | Rejected option(s) | Reason | Link |
| :--- | :--- | :--- | :--- |
| The pack names the import (`via`); the graph resolves it with the file's resolved imports | The pack names the target file itself | Resolution of imports already happens once per scan for every file, also for reused ones, so the target stays right when files are added or removed | `private` |
| An imported file that lacks the name falls back to the old lookup | No link at all | Re-exports are common; a missing link is a regression, and this case cannot link to a colliding name in another imported file first | `private` |

## 7. Open Questions & Dependencies

| ID | Question / Dependency | Impact | Status |
| :--- | :--- | :--- | :--- |
| **OQ-01** | Should typed receivers (an annotation naming an imported class) also carry `via`? Default: no, later work | Fewer wrong links for typed receivers | `Open` |

## 8. Review & Approval Record

> One row per event, appended at the end, never rewritten.

| Date | Kind | Scope | Author model | Reviewer model | Outcome | Ledger |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
