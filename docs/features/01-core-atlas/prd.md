---
id: atlas.feature.01_core_atlas
type: feature_prd
status: verified
last_updated: 2026-12-29
---

# Feature 01: Core Atlas Engine, Queries & MCP Server

## 1. Summary
Provides incremental Tree-sitter repository scanning across 8 language packs (`typescript`, `dart`, `csharp`, `msbuild`, `json`, `yaml`, and `markdown` and `python`, which features 06 and 07 specify), deterministic symbol/dependency graphs, layered zoom maps, declaration briefs, token-budgeted neighborhoods, execution flow and impact tracing, code health checks, and a zero-dependency stdio MCP server with automatic freshness.

## 2. Functional Requirements

- **FR-01 (Incremental Scanning):** Scan a repository into `<out>` (default `.faber-atlas/`), skipping ignored/secret files, reusing unchanged files by size and modification time (with a 0-change short-circuit when nothing changed), recording broken files without aborting, listing unsupported extensions honestly, and writing the outputs (`ast_code_map.json`, `topology.json`, `TopologyFULL.txt`, `project_structure.md`, plus search/reference sidecars `search_index.json`, `refs_index.json`, `search_index.meta.json`) atomically (a temporary file in the same folder, then a rename). A syntax error does not drop the file (CIN-04): the declarations Tree-sitter recovered outside the broken part are kept, and the file is marked `partial` with its first error (JSON and MSBuild files keep the old behavior: an unreadable file has no declarations). A truncated or invalid stored `ast_code_map.json` is ignored and rebuilt by the next scan.
  - **Folders left out by name, at any depth:** dependencies, build output, caches and asset folders: `node_modules`, `bower_components`, `vendor`, `build`, `dist`, `out`, `coverage`, `target`, `pods`, `deriveddata`, `__pycache__`, `venv`, `assets`. Letter case does not matter, here and below.
  - **Folders left out only where a tool makes them:** `ios`, `android`, `windows`, `macos`, `linux` and `web` directly in a folder that holds a `pubspec.yaml` (Flutter); `ios` and `android` also directly in a folder that holds a `package.json` (React Native, Capacitor); `bin` and `obj` directly in a folder that holds a `*.csproj`, `*.fsproj` or `*.vbproj` file (.NET). Anywhere else these folders are scanned like any other, and so are `public` and `static`.
  - **Taking a folder back in:** a negated line in a `.contextignore`, such as `!/src/build/`, brings a folder of the two lists above back into the scan. The order is: dot folders and secret files, `--exclude`, a `.gitignore`, a `.contextignore` that leaves the folder out, a `.contextignore` that takes it back in, the two lists. The first that applies decides, so a negated line never brings back what one of the first four leaves out, also not what another `.contextignore` leaves out. Within one file only the last matching line counts, as in Git.
  - **Saying so:** the scan summary lists the folders left out by name, sorted by path, without those that the first four rules leave out, those a tool makes, and `node_modules`, `bower_components`, `pods`, `deriveddata`, `__pycache__` and `venv`. The folders are not opened. `scan` and `map --zoom 0` (command line and MCP) show one line with the first 5, the number of the others and the `.contextignore` line for the first one; `scan --json` holds the whole list. Without such a folder there is no line.
- **FR-02 (Layered Zoom Map & AST Signals):** Render compact maps at `--zoom 0` (folders + counts + role tags), `--zoom 1` (files + top-level symbols, tests excluded by default), and `--zoom 2` (method-level map with optional `--fields`, `--full`, `--depth`, `--folders`), extracting deterministic entrypoints, thrown exceptions, and closed-vocabulary roles (`http`, `event`, `job`, `db`, `auth`, `ui`, `io`). `search` ranks by what the names, paths, routes, events and calls say about the words of the query: question words are left out, a word found in few files counts more than one found everywhere, other forms of a word match (`deleted`, `delete`), and one file fills at most three places while other files have matches. It matches words, not meaning. Its quality is measured by the retrieval check of feature 04.
- **FR-03 (Briefs, Targeted Reads & Token-Budgeted Neighborhoods):** Produce bounded declaration skeletons and folded data shapes (`brief`), return complete enclosing declarations with leading comments and line numbers (`read` by `file:line`, `file:start-end`, `file#Symbol`, `file:Symbol`, or `Class.method`, confined inside `root`), and return target files plus surrounding importers/imports within an optional token budget (`neighborhood`).
  - **Answer size over MCP:** `map`, `brief`, `neighborhood`, `flow`, `impact`, `read` and `health` answers stay under about 6,000 tokens. A larger `map` shows fewer folder levels and a larger `flow` or `impact` fewer steps, so breadth stays; anything else is cut at a line end. The answer says what was left out and how to ask for less. A larger `neighborhood` `budget` raises its limit. The CLI prints everything.
- **FR-04 (Execution Flow & Impact):** Trace downstream call, implementation, event, job, and MediatR chains (`flow`) and upstream callers/entrypoints (`impact`) with cycle guards and depth limits. A call site may name the import it goes through (`via`, the specifier of that import as the file states it; a language pack sets it, and only when the file shows the call reaches that import). The graph uses it before any name lookup:
  - **Project file:** when the import resolves to one or more project files, the function or class is looked up in those files first (a call through a module or namespace looks for a top-level function of the module; a call on a class, or a construction, looks for the class and then its method, also inherited). A name that collides with the same name in another file never wins over the imported file. When no file defines the function or the class, the re-export rule below applies; a class found in the imported file that lacks the method gives no link. When the import resolves to several files (`from pkg import a, b`) and more than one of them defines the name, the call links to none of them rather than guessing.
  - **Re-export:** when no imported file defines the function or class (an `index.ts` or an `__init__` file that passes it on), the lookup goes on in the project files those files import, step by step, each file once and at most 4 steps. A type-only import counts like any other; an import that lists the names it takes (`binds`) counts only for those names. The nearest step at which a file defines the name decides: one file gives the link, several give none. A class found there that lacks the method, also inherited, ends the lookup without a link, as for an imported file. When no step finds the name, the call links by name only if one of the files looked at imports a package of the project itself and exactly one file of the project defines the name; otherwise it links to nothing.
  - **External package or built-in:** when the import resolves only to packages or built-ins, the call links to no project function or class, whatever the project defines under that name. A call that crosses a boundary (`[db]`, `[http]`, `[queue]`, `[fs]`) still shows as an external node.
  - **The project's own code behind a package name:** an import that resolves to no file is external only when nothing in the scan shows otherwise. When it names a package that a scanned `package.json` declares as its own name, or a Python module or package that exists elsewhere in the scan, the call keeps the old name lookup (the resolved import is marked `own`). The TypeScript pack reads `paths` and `baseUrl` from the nearest `tsconfig.json` or `jsconfig.json` above the importing file, also through a relative `extends`, so an alias leads to its file. An entry without `*` stands for exactly that specifier; among patterns the one with the longest text before the `*` counts.
  - **Import that stays unresolved:** when the import resolves to no file, no package and no built-in, the call links to nothing in the project. When it resolves to project files and also to an unresolved target, the project files are used as above.
  - **Typed values:** in TypeScript, Dart and C#, a call on a parameter or a local variable links to the method of its type when the code states that type (`store: Store`, `Store store`, `new Store()`), as in Python; in TypeScript also on `Container.get(Store)`; a name counts only inside the closure that declares it, it hides a field of the same name, and a name declared with two types has none. A field gives its type only to a call on that field of the own object (`store.save()`, `this.store.save()`), not to a member of another object (`deps.store.save()`). A call on a local name without a known type is marked `local` in the map. In TypeScript the type must be declared in the file or imported by its own name, and the call then carries `via`, so a global type (`Request`) or a type of a package never links to a project class of that name.
  - **Callers that cannot be linked:** `impact` lists functions that call the same name on a value of unknown type, on the result of another call (`ref.read(x).saveName()`) through an import that resolves to nothing, or through a re-export that leads to no file or to several, as possible callers (`possibleCallers`, up to 6 shown), and says so when it finds no caller at all, because calls at the top level of a file are not recorded.
  - **No `via`:** the lookup is unchanged (calling file, imported files, then a project-unique name), so maps from earlier scans and packs that do not set `via` behave as before.
  - The Python pack sets `via` for a bare call of an imported function, for the construction of an imported class, for a static or class method call on an imported class and for a call through an imported module (`import a.b` matches only a call written `a.b.f()`); it keeps its existing rules for what is not a call into the project, so a call that a local function of the same name shadows, or into the standard library, carries no `via`. An import inside a function counts only in that function and hides the module's import of the same name there. A name that the imported file binds itself (`from services import client`, where `client` is a variable of `services`) is no module: a method call on it links to no function, while a module that the file only passes on (`from . import tools`) still counts as that module. The resolved import lists the names the file binds (`binds`). The TypeScript pack sets `via` for a bare call of a named import, a call through a namespace import (`import * as m`) and a static call on an imported class. Other packs are unchanged. The scenarios of the Python pack that describe the old name lookup (feature 07, GAP-01 and GAP-02) are updated in the same change.
- **FR-05 (Hubs & Code Health):** Rank most central files (`hubs`) and evaluate explicit file/function length, nesting depth, duplicate blocks, and import cycles (`health`, `health-compare`).
- **FR-06 (Stdio MCP Server & Auto-Freshness):** Expose `map`, `brief`, `neighborhood`, `flow`, `impact` (including `diff`/`base`), `read`, `hubs`, and `health` over stdio JSON-RPC (`faber-atlas mcp`), next to `investigate` and `search` (feature 03), with 6 core tools marked `anthropic/alwaysLoad` (`investigate`, `search`, `map`, `flow`, `impact`, `read`), compact `SERVER_INSTRUCTIONS`, server-side bounds clamping (`hubs.top: 1..100`, `flow`/`impact.depth: 1..10`), and automatic incremental scan before queries (with in-memory caching + Git working-tree stamp; disableable via `--no-fresh`; also available on CLI via `--fresh`).
- **FR-07 (Versioned Schemas & Pack Contract):** Validate JSON outputs against versioned schemas and allow adding new language packs with golden fixtures without changing core modules.

## 3. Verification
Each requirement is covered by scenarios in [acceptance_criteria.md](acceptance_criteria.md), and its coverage table names the automated test of every scenario.

## 4. Non-Goals
- **NG-01:** Type inference across files. A receiver typed from an annotation or a field keeps the existing class lookup; `via` covers calls whose import the file shows directly.
- **NG-02:** Reading which names a file re-exports, or under which other name (`export { make as create }`). The re-export rule looks for the name as the call states it, so a renamed function gives no link, or, when a file within the 4 steps defines a function of that name, a wrong one.
- **NG-03:** `via` for aliased imports in TypeScript (`import { a as b }`) and for default imports. They keep the old lookup.
- **NG-04:** Other packs (C#, Dart) are unchanged.
- **NG-05:** TypeScript shadowing by a local variable or parameter of an imported name. Such a call keeps `via` and links as the name lookup did before.
- **NG-06:** Telling the names of one `from pkg import a, b` apart; a name defined by more than one of those files links to none.

## 5. Edge Cases & Failure Modes

| Condition | Expected System Response |
| :--- | :--- |
| **A web app in `apps/web` of a repository with several packages** | Scanned |
| **A Flutter app whose `web` folder is next to its `pubspec.yaml`** | `web` is left out |
| **A code folder named `build` or `vendor`** | Left out and named by `scan` and `map --zoom 0`; a line such as `!/src/build/` in `.contextignore` takes it back in |
| **An index made before this rule** | The next scan finds the folders and adds their files |
| **Two imported modules both define `create`** | `a.create()` links to the `create` of `a` only |
| **Imported function exists only in an external package; the project has one function of that name** | No link to the project function |
| **Imported class from an external package; the project has a class of that name** | No link to the project class |
| **Import resolves to files and an unresolved target** | The file lookup runs first, then the re-export rule |
| **A name passed on by an `index.ts` or `__init__` file, and another file defines the same name** | Links to the file the passing file imports, never to the other one |
| **A name the imported file takes from a built-in object (`export const { isArray } = Array`)** | No link, even when one project function has that name |
| **Files that re-export each other in a circle, or a chain of more than 4 files** | Each file is looked at once and the lookup ends after 4 steps; no link |
| **Imported file defines the class but not the method** | No link; the old lookup does not run |
| **Imported module is a built-in or standard library module, call crosses a boundary** | No project link; the boundary node stays |
| **Import of a workspace package of the same repository** | The old name lookup; equal names in several packages can still give a wrong or a missing link |
| **Import resolves to no target** | No project link |
| **The same name imported at module level and inside a function** | The function uses its own import, every other function the one of the module |
| **Method call on an imported Python object** | No link to a function, whatever function has that name |
| **A map written before `via` existed** | Read as before; calls link by the old rules |

## 6. Decisions & Rejected Alternatives

| Decision | Rejected option(s) | Reason | Link |
| :--- | :--- | :--- | :--- |
| The pack names the import (`via`); the graph resolves it with the file's resolved imports | The pack names the target file itself | Resolution of imports already happens once per scan for every file, also for reused ones, so the target stays right when files are added or removed | `private` |
| An imported file that lacks the name falls back to the old lookup | No link at all | Re-exports are common and a missing link would be a regression; the old lookup then runs, as it did before this change. Replaced on 2026-12-28 by the re-export rule: the old lookup linked a re-exported class to a class of the same name in another file | `private` |
| Look for a re-exported name in the files the passing file imports | Record every re-exported name and its new name in the map | On a large TypeScript project the simple lookup found exactly one file for 159 of 208 calls with an ambiguous name and never several; the recorded names would need a new map field in every pack, for renamed exports only | `private` |
| Leave platform folders out only next to the file of the tool that makes them | Leave them out by name everywhere | On a large project with a web app in `web/`, 347 of 2,013 code files were missing from the map, and nothing said so | `private` |
| Keep leaving out `build`, `dist`, `vendor` and `assets` by name, and say so | Scan them unless an ignore file covers them | Some projects commit build output (272 generated files in one case), and in the projects checked `assets` held 632 data files and 2 code files; a wrong skip is now visible and one line undoes it | `private` |
| Scan `public` and `static` | Leave them out by name | In the projects checked they held 17 files of own code and no minified library | `private` |
| Stop after 4 steps | No limit | Every right link on that project was found within 3 steps; without a limit a missing name can walk through a thousand files | `private` |

## 7. Open Questions & Dependencies

| ID | Question / Dependency | Impact | Status |
| :--- | :--- | :--- | :--- |
| **OQ-02** | A `tsconfig.json` that extends a config of a package, or that only lists `references` to the configs with the aliases, gives no alias. Default: later work | Such aliases still count as external | `Open` |
| **OQ-01** | Should typed receivers (an annotation naming an imported class) also carry `via`? Parameters and local variables do since 2026-12-25; fields still use the name lookup | Fewer wrong links for typed fields | `Partly done` |
| **OQ-03** | Calls at the top level of a file (route registrations, scripts) belong to no function and are not recorded. Default: later work; `impact` says so | Missing callers in files without functions | `Open` |

## 8. Review & Approval Record

> One row per event, appended at the end, never rewritten.

| Date | Kind | Scope | Author model | Reviewer model | Outcome | Ledger |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 2026-12-24 | discussion | whole spec | claude-sonnet-5-5 | gemini-4-neon-medium | done | `private` |
| 2026-12-24 | approval | FR-04 and AC-59 to AC-66 | — | — | approved by the two-model discussion; the owner decides at the pull request | `private` |
| 2026-12-24 | approval | FR-04, the project's own code behind a package name (AC-69 to AC-71) | — | — | approved by the owner | `private` |
| 2026-12-24 | approval | FR-04 and AC-59 to AC-68, with the defaults of OQ-01 and OQ-02 (later work) | — | — | approved by the owner | `private` |
| 2026-12-25 | waiver | FR-03 (answer size), FR-04 (typed values, possible callers), AC-72 to AC-75 | claude-opus-5-6 | — | owner asked to fix what the feature check found; approval is decided at the pull request | `private` |
| 2026-12-25 | waiver | FR-02 (search ranking), AC-76 to AC-78 | claude-opus-5-6 | — | owner asked to fix what the benchmark review found; approval is decided at the pull request | `private` |
| 2026-12-28 | discussion | FR-04 (re-export, possible callers), NG-02, edge cases and decisions on re-exports, AC-63, AC-79 to AC-82 | claude-opus-5-6 | gemini-4-neon-medium | done | `private` |
| 2026-12-28 | approval | FR-04 (re-export, possible callers), NG-02, edge cases and decisions on re-exports, AC-63, AC-79 to AC-82 | claude-opus-5-6 | — | owner | `private` |
| 2026-12-28 | discussion | FR-01 (folders left out), edge cases and decisions on folders, AC-83 to AC-85 | claude-opus-5-6 | gemini-4-neon-medium | done | `private` |
| 2026-12-28 | approval | FR-01 (folders left out, with the clearer wording of the `.contextignore` order), edge cases and decisions on folders, AC-83 to AC-85 | claude-opus-5-6 | — | owner | `private` |
