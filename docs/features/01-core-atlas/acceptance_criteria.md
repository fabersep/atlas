---
id: feature.core_atlas.acceptance_criteria
type: acceptance_criteria
feature: core_atlas
status: draft
last_updated: 2026-12-28
---

# Core Atlas Engine, Queries & MCP Server — Acceptance Criteria (BDD)

> **Purpose:** Defines the testable behavioral contract for the **Core Atlas Engine** using atomic **GIVEN / WHEN / THEN** scenarios. Discussions and approvals of these scenarios are recorded in the PRD's **Review & Approval Record** ([prd.md](prd.md)), not here.
>
> These scenarios were written from the tests and code that already exist. The tests of this feature carry their own IDs (`CIN-NN`, `Phase N`), which are kept; the Evidence column names the file and the start of the test title. A scenario marked `Pending` has no test, or a test that covers only part of it (`partial:`); the gap is written next to it. Some tests of other features (`03/AC-NN`) also guard behavior of this one.

---

## 1. Scenario Coverage & Traceability Matrix

| Scenario ID | Requirement | Group | Summary | Status | Evidence |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `AC-01` | `FR-01` | Happy Path | A scan writes the published outputs | `Verified` | `test/scan.test.ts`, `CIN-01` |
| `AC-02` | `FR-01` | Edge Case | Ignore rules, exclusions and secret files are honoured | `Verified` | `test/scan.test.ts`, `CIN-02` |
| `AC-03` | `FR-01` | Happy Path | A rescan parses only what changed and equals a full scan | `Verified` | `test/scan.test.ts`, `CIN-03` |
| `AC-04` | `FR-01` | Error Handling | A syntax error keeps the declarations outside the broken part | `Verified` | `test/scan.test.ts`, `CIN-04` |
| `AC-05` | `FR-01` | Edge Case | Unsupported languages are listed, never guessed | `Verified` | `test/scan.test.ts`, `CIN-05` |
| `AC-06` | `FR-01` | Error Handling | A damaged stored map is rebuilt and no temporary file is left | `Verified` | `test/trust.test.ts`, `03/AC-14: a truncated or invalid` |
| `AC-07` | `FR-01` | Edge Case | Outputs are written through a temporary file and a rename | `Verified` | `test/scan.test.ts`, `01/AC-07`; `test/trust.test.ts`, `03/AC-14: a prepared link` |
| `AC-08` | `FR-01` | Error Handling | Outputs of another schema version are never read | `Verified` | `test/scan.test.ts`, `01/AC-08` |
| `AC-09` | `FR-01` | Happy Path | Scanner reads C# declarations, usings, packages and project references | `Verified` | `test/csharp.test.ts`, `CIN-17 C# declarations` |
| `AC-10` | `FR-01` | Edge Case | A rescan keeps one import per target | `Verified` | `test/csharp.test.ts`, `CIN-17 a rescan` |
| `AC-11` | `FR-01` | Error Handling | A malformed project file is recorded and the scan goes on | `Verified` | `test/csharp.test.ts`, `CIN-17 a malformed` |
| `AC-12` | `FR-01` | Happy Path | The dependency audit finds dormant packages and counts every use | `Verified` | `test/queries.test.ts`, `CIN-09` |
| `AC-13` | `FR-01` | Happy Path | Dart 3 syntax is read | `Verified` | `test/syntax.test.ts`, `CIN-20: Dart 3` |
| `AC-14` | `FR-01` | Edge Case | A bare `&` in JSX text and a tagged template with type arguments are read; real errors stay errors | `Verified` | `test/syntax.test.ts`, `CIN-20: a bare & / CIN-20: a tagged template` |
| `AC-15` | `FR-01` | Happy Path | Atlas scans its own source without a dropped file | `Verified` | `test/trust.test.ts`, `03/AC-14: Atlas scans its own` |
| `AC-16` | `FR-02` | Happy Path | `--zoom 0` shows folders, file counts and role tags | `Verified` | `test/phase1.test.ts`, `Phase 1: map --zoom` |
| `AC-17` | `FR-02` | Happy Path | `--zoom 1` shows files and top-level symbols only | `Verified` | `test/phase1.test.ts`, `Phase 1: map --zoom` |
| `AC-18` | `FR-02` | Happy Path | `--zoom 2` is the default method-level map | `Verified` | `test/phase1.test.ts`, `Phase 1: map --zoom` |
| `AC-19` | `FR-02` | Error Handling | An invalid zoom is rejected | `Verified` | `test/phase1.test.ts`, `Phase 1: map --zoom` |
| `AC-20` | `FR-02` | Happy Path | A subfolder map honours `--fields`, `--depth`, `--full` and `--folders` | `Verified` | `test/queries.test.ts`, `CIN-07` |
| `AC-21` | `FR-02` | Error Handling | A path that is not in the map is named | `Verified` | `test/queries.test.ts`, `CIN-07` |
| `AC-22` | `FR-02` | Happy Path | TypeScript entrypoints, thrown exceptions and roles are extracted | `Verified` | `test/phase1.test.ts`, `Phase 1: TypeScript AST signals` |
| `AC-23` | `FR-02` | Happy Path | C# attribute entrypoints, thrown exceptions and roles are extracted | `Verified` | `test/phase1.test.ts`, `Phase 1: C# AST signals` |
| `AC-24` | `FR-03` | Edge Case | A long enum shows its first members and counts the rest | `Verified` | `test/briefs.test.ts`, `CIN-21: a long enum` |
| `AC-25` | `FR-03` | Edge Case | A long run of constants keeps its first ten | `Verified` | `test/briefs.test.ts`, `CIN-21: a long run` |
| `AC-26` | `FR-03` | Edge Case | A large data file is shaped | `Verified` | `test/briefs.test.ts`, `CIN-21: a large data file` |
| `AC-27` | `FR-03` | Happy Path | A neighborhood within a token budget lists reasons and is deterministic | `Verified` | `test/queries.test.ts`, `CIN-08` |
| `AC-28` | `FR-03` | Happy Path | Without a budget the neighborhood is every direct import and importer | `Verified` | `test/queries.test.ts`, `CIN-08` |
| `AC-29` | `FR-03` | Happy Path | The CLI prints the neighborhood and the brief | `Verified` | `test/queries.test.ts`, `CIN-08` |
| `AC-30` | `FR-03` | Error Handling | A neighborhood of a file that is not in the map is rejected | `Verified` | `test/queries.test.ts`, `CIN-08` |
| `AC-31` | `FR-04` | Happy Path | Flow follows calls, implementations, events and jobs in TypeScript | `Verified` | `test/phase2.test.ts`, `Phase 2: TypeScript flow` |
| `AC-32` | `FR-04` | Happy Path | Impact finds the upstream callers across the event bridge | `Verified` | `test/phase2.test.ts`, `Phase 2: TypeScript flow` |
| `AC-33` | `FR-04` | Edge Case | A cycle ends the trace | `Verified` | `test/phase2.test.ts`, `Phase 2: TypeScript flow` |
| `AC-34` | `FR-04` | Edge Case | The depth limit bounds the trace | `Verified` | `test/phase2.test.ts`, `01/AC-34` |
| `AC-35` | `FR-04` | Happy Path | The CLI prints flow as text and impact as JSON | `Verified` | `test/phase2.test.ts`, `Phase 2: TypeScript flow` |
| `AC-36` | `FR-04` | Error Handling | An unknown symbol is an error | `Verified` | `test/phase2.test.ts`, `Phase 2: TypeScript flow` |
| `AC-37` | `FR-04` | Happy Path | C# flow resolves fields, implementations and MediatR sends | `Verified` | `test/phase2.test.ts`, `Phase 2: C# flow` |
| `AC-38` | `FR-04` | Happy Path | Dart flow resolves field calls | `Verified` | `test/phase2.test.ts`, `Phase 2: Dart flow` |
| `AC-39` | `FR-05` | Happy Path | Hubs rank the most central files | `Verified` | `test/phase3.test.ts`, `01/AC-39` |
| `AC-40` | `FR-05` | Happy Path | Comparing two health reports lists what crossed a limit | `Verified` | `test/health.test.ts`, `CIN-18 the comparison` |
| `AC-41` | `FR-05` | Edge Case | A file already over the limit is not listed again | `Verified` | `test/health.test.ts`, `CIN-18 other limits` |
| `AC-42` | `FR-05` | Error Handling | The health command assumes no limit | `Verified` | `test/health.test.ts`, `CIN-18 the command` |
| `AC-43` | `FR-05` | Happy Path | Every function records its nesting depth | `Verified` | `test/nesting.test.ts`, `CIN-19 every function` |
| `AC-44` | `FR-05` | Happy Path | Health lists the functions nested deeper than the limit | `Verified` | `test/nesting.test.ts`, `CIN-19 health lists` |
| `AC-45` | `FR-05` | Happy Path | The comparison lists only functions that newly crossed the nesting limit | `Verified` | `test/nesting.test.ts`, `CIN-19 the comparison` |
| `AC-46` | `FR-05` | Error Handling | Health refuses outputs that predate the nesting depth | `Verified` | `test/nesting.test.ts`, `CIN-19 health refuses` |
| `AC-47` | `FR-05` | Happy Path | C# methods are measured and project files are not | `Verified` | `test/csharp.test.ts`, `CIN-17 C# methods` |
| `AC-48` | `FR-05` | Edge Case | Import cycles are reported by health and comparison | `Verified` | `test/health.test.ts`, `01/AC-48` |
| `AC-49` | `FR-06` | Happy Path | The MCP server lists its tools | `Verified` | `test/phase3.test.ts`, `Phase 3: MCP handler` |
| `AC-50` | `FR-06` | Happy Path | Each query tool answers over MCP | `Verified` | `test/phase3.test.ts`, `Phase 3: MCP handler` |
| `AC-51` | `FR-06` | Happy Path | The server scans before the first query and after a change | `Verified` | `test/phase3.test.ts`, `Phase 3: MCP handler` |
| `AC-52` | `FR-06` | Happy Path | `--fresh` rescans on the CLI | `Verified` | `test/phase3.test.ts`, `Phase 3: CLI --fresh` |
| `AC-53` | `FR-06` | Happy Path | `faber-atlas mcp` speaks JSON-RPC over stdio | `Verified` | `test/phase3.test.ts`, `Phase 3: CLI --fresh` |
| `AC-54` | `FR-06` | Edge Case | `--no-fresh` answers from the stored index | `Verified` | `test/phase3.test.ts`, `01/AC-54` |
| `AC-55` | `FR-07` | Happy Path | Every JSON output carries its versions and follows its schema | `Verified` | `test/schemas.test.ts`, `CIN-06: every JSON output` |
| `AC-56` | `FR-07` | Error Handling | A schema changes only with a new version or a reviewed lock update | `Verified` | `test/schemas.test.ts`, `CIN-06: a schema changes` |
| `AC-57` | `FR-07` | Happy Path | Every pack has fixtures and its outputs equal the golden files | `Verified` | `test/packs.test.ts`, `CIN-10` |
| `AC-58` | `FR-07` | Happy Path | A new language is added through the pack contract | `Verified` | `test/packs.test.ts`, `CIN-11` |
| `AC-59` | `FR-04` | Edge Case | Two imported modules define the same name; a call goes to the module it names | `Verified` | `test/via.test.ts`, `01/AC-59` |
| `AC-60` | `FR-04` | Edge Case | A function imported from an external package links to no project function of that name | `Verified` | `test/via.test.ts`, `01/AC-60` and `01/AC-65` |
| `AC-61` | `FR-04` | Edge Case | A class imported from an external package links to no project class of that name | `Verified` | `test/via.test.ts`, `01/AC-61` |
| `AC-62` | `FR-04` | Edge Case | The same collisions in TypeScript, for a namespace call, a named import and a static class call | `Verified` | `test/via.test.ts`, `01/AC-62` |
| `AC-63` | `FR-04` | Edge Case | A re-exported function links to its file; a call without `via` keeps the old lookup | `Verified` | `test/via.test.ts`, `01/AC-63` |
| `AC-65` | `FR-04` | Edge Case | A call through an external or built-in import keeps its boundary node | `Verified` | `test/via.test.ts`, `01/AC-65` |
| `AC-66` | `FR-04` | Edge Case | An unresolved import links to nothing; a found class without the method gives no link; one name in several imported files gives no link | `Verified` | `test/via.test.ts`, `01/AC-66` |
| `AC-67` | `FR-04` | Edge Case | An import inside a Python function counts only in that function | `Verified` | `test/via.test.ts`, `01/AC-67` |
| `AC-68` | `FR-04` | Edge Case | A method of an imported Python object links to no function; a function of an imported submodule does | `Verified` | `test/via.test.ts`, `01/AC-68` |
| `AC-69` | `FR-04` | Edge Case | A TypeScript call through a package of the project itself keeps the name lookup; an external package links to nothing | `Verified` | `test/via.test.ts`, `01/AC-69` |
| `AC-70` | `FR-04` | Edge Case | An alias of the nearest `tsconfig.json` leads to its file, also through a relative `extends` | `Verified` | `test/via.test.ts`, `01/AC-70` |
| `AC-71` | `FR-04` | Edge Case | A Python import of a sibling package of the project keeps the name lookup | `Verified` | `test/via.test.ts`, `01/AC-71` |
| `AC-72` | `FR-04` | Happy Path | A call on a typed parameter or local variable links to the method in TypeScript, Dart and C# | `Verified` | `test/linking.test.ts`, `01/AC-72` |
| `AC-73` | `FR-04` | Edge Case | `impact` names possible callers and never shows a bare empty answer | `Verified` | `test/linking.test.ts`, `01/AC-73` |
| `AC-74` | `FR-03` | Edge Case | MCP answers stay under the limit and say what they leave out | `Verified` | `test/linking.test.ts`, `01/AC-74` |
| `AC-75` | `FR-02` | Edge Case | Search puts a class before the fields named like it | `Verified` | `test/linking.test.ts`, `01/AC-75` |
| `AC-76` | `FR-02` | Happy Path | Search answers a whole question by its telling words | `Verified` | `test/search.test.ts`, `01/AC-76` |
| `AC-77` | `FR-02` | Edge Case | Search matches other forms of a word, not a short word inside a longer one | `Verified` | `test/search.test.ts`, `01/AC-77` |
| `AC-78` | `FR-02` | Edge Case | One file does not fill the search answer | `Verified` | `test/search.test.ts`, `01/AC-78` |
| `AC-79` | `FR-04` | Edge Case | A re-exported name links to the file it comes from, not to another file with the same name | `Verified` | `test/reexports.test.ts`, `01/AC-79` |
| `AC-80` | `FR-04` | Edge Case | A re-exported name that no imported file defines links to nothing | `Verified` | `test/reexports.test.ts`, `01/AC-80` |
| `AC-81` | `FR-04` | Edge Case | A name passed on from a package of the project itself links only when one file defines it | `Verified` | `test/reexports.test.ts`, `01/AC-81` |
| `AC-82` | `FR-04` | Edge Case | Two files at the same step, a chain of more than 4 files and a circle give no link; an import counts only for the names it takes | `Verified` | `test/reexports.test.ts`, `01/AC-82` |
| `AC-83` | `FR-01` | Edge Case | Platform and .NET folders are left out only next to the file of their tool | `Verified` | `test/folders.test.ts`, `01/AC-83` |
| `AC-84` | `FR-01` | Edge Case | A `.contextignore` line takes a folder back in | `Verified` | `test/folders.test.ts`, `01/AC-84` |
| `AC-85` | `FR-01` | Edge Case | `scan` and `map --zoom 0` name the folders left out by name | `Verified` | `test/folders.test.ts`, `01/AC-85` |
| `AC-64` | `FR-07` | Happy Path | The call-site schema accepts the optional non-empty `via`, the lock is updated; the golden files change only by `via`, `binds`, the `receiverType` of a static call on a named import and calls that `via` makes visible | `Verified` | `test/schemas.test.ts`, `01/AC-64`; golden diff reviewed |

---

## 2. Detailed BDD Scenarios

### Group A: FR-01 Incremental Scanning

#### Scenario AC-01: A scan writes the published outputs
- **GIVEN:** A project with TypeScript and Dart files
- **WHEN:** `faber-atlas scan <root> --out <out>` runs (library call and CLI)
- **THEN:** `ast_code_map.json`, `topology.json`, `TopologyFULL.txt` and `project_structure.md` exist in `<out>`; every file is in the map with its language, symbols, symbols (kind, `extends`, `implements`), members (names, visibility), skeleton and token counts; import edges are in the topology; local variables and private fields are not in `TopologyFULL.txt`; a second CLI scan reports all files unchanged

#### Scenario AC-02: Ignore rules, exclusions and secret files are honoured
- **GIVEN:** A project with `.gitignore`, a nested `.gitignore`, `.contextignore`, default-ignored folders (`node_modules`, `build`, `dist`, `.git`), an excluded path and secret-like files (`credentials.json`, `secrets.json`, a service-account key, a `.pem` file)
- **WHEN:** A scan runs with `exclude: ['docs/']`
- **THEN:** Only the files that no rule leaves out are in the map

#### Scenario AC-03: A rescan parses only what changed and equals a full scan
- **GIVEN:** A scanned project of 30 files; three files then change and one is deleted
- **WHEN:** The project is scanned again, then scanned with `--full` into a new folder
- **THEN:** The rescan parses 3 files and reuses 26; the deleted file and its edges are gone; an unchanged importer of the deleted file shows its import as `unresolved`; the map and topology equal those of the full scan

#### Scenario AC-04: A syntax error keeps the declarations outside the broken part
- **GIVEN:** Dart and TypeScript files with a syntax error (a broken signature, an unfinished statement in a body)
- **WHEN:** A scan runs (library call and CLI)
- **THEN:** Each broken file stays in the map with `partial: true` and its first error (`Syntax error at line N`); the declarations before and after the broken part are kept and the broken declaration is not; `summary.failed` stays empty; `summary.partial` lists the files; the CLI prints a `partial <path>: Syntax error` line

#### Scenario AC-05: Unsupported languages are listed, never guessed
- **GIVEN:** Ruby files next to a TypeScript file
- **WHEN:** A scan runs
- **THEN:** The Ruby files are in the map with language `other`, no symbols and no imports; `summary.unsupported` counts them by extension; they are not nodes of the topology

#### Scenario AC-06: A damaged stored map is rebuilt and no temporary file is left
- **GIVEN:** A stored `ast_code_map.json` that is truncated, empty, `null`, has no files list, or holds a broken file entry
- **WHEN:** The next scan runs
- **THEN:** The map is rebuilt with every file and written again; no `*.tmp` file is left in `<out>`

#### Scenario AC-07: Outputs are written through a temporary file and a rename
- **GIVEN:** A scan writes to an output folder
- **WHEN:** The write finishes or fails
- **THEN:** A reader never sees a half-written file, and a link prepared in the folder does not redirect the write

#### Scenario AC-08: Outputs of another schema version are never read
- **GIVEN:** Outputs made by another major schema version
- **WHEN:** A query command reads them
- **THEN:** It fails with a message that names the version found and asks for a new scan; nothing is converted

#### Scenario AC-09: Scanner reads C# declarations, usings, packages and project references
- **GIVEN:** The C# fixture project
- **WHEN:** A scan runs
- **THEN:** Class, interface, enum and record declarations are mapped with their members (kind, visibility, static, type); `using` directives resolve to files or `package:` targets; the `.csproj` declares its package; the dependency audit and a project reference edge are present

#### Scenario AC-10: A rescan keeps one import per target
- **GIVEN:** A scanned C# project
- **WHEN:** The project is scanned again with nothing changed
- **THEN:** All files are reused and each file has the same imports as in the first scan

#### Scenario AC-11: A malformed project file is recorded and the scan goes on
- **GIVEN:** An MSBuild project with a `.csproj` whose XML is invalid
- **WHEN:** A scan runs
- **THEN:** `summary.failed` holds that file with `Invalid XML at line N: ...`; the other project files are mapped with their packages (name, version, dev flag)

#### Scenario AC-12: The dependency audit finds dormant packages and counts every use
- **GIVEN:** A `package.json` with dependencies and dev dependencies; sources that import or `require` some of them (also `zod/v4`, `node:fs`)
- **WHEN:** A scan runs
- **THEN:** Each declared package has its import count and file list; an unused runtime package is `dormant`, an unused dev dependency (`typescript`, `@types/node`) is not; subpath imports count for their package; `node:` modules count for none

#### Scenario AC-13: Dart 3 syntax is read
- **GIVEN:** Dart files with records, patterns, switch expressions and class modifiers
- **WHEN:** A scan runs
- **THEN:** The file has no error and all its declarations are mapped

#### Scenario AC-14: A bare `&` in JSX text and a tagged template with type arguments are read; real errors stay errors
- **GIVEN:** TSX and TypeScript files that use these forms, and files with a broken element or a missing token
- **WHEN:** A scan runs
- **THEN:** The valid files have no error and their declarations are mapped; the broken files still report `Syntax error at line N`

#### Scenario AC-15: Atlas scans its own source without a dropped file
- **GIVEN:** The `src/` folder of this repository
- **WHEN:** A scan runs
- **THEN:** `summary.failed` is empty and a file that is read with a grammar gap keeps its declarations (`scan/audit.ts` has symbols)

### Group B: FR-02 Layered Zoom Map & AST Signals

#### Scenario AC-16: `--zoom 0` shows folders, file counts and role tags
- **GIVEN:** A scanned project with controllers, repositories, services and test files
- **WHEN:** The map is rendered at zoom 0
- **THEN:** Folders show their file counts and dominant roles (`src/ (3 files) [http, db, auth]`); test files are left out; with `includeTests` they are counted

#### Scenario AC-17: `--zoom 1` shows files and top-level symbols only
- **GIVEN:** The same project
- **WHEN:** `faber-atlas map --zoom 1` runs, with and without `--include-tests`
- **THEN:** Each file shows its top-level symbols and role tags and no method lists; test files appear only with `--include-tests`

#### Scenario AC-18: `--zoom 2` is the default method-level map
- **GIVEN:** The same project
- **WHEN:** `map --zoom 2` and `map` run
- **THEN:** The outputs are equal and list the methods (`class AlbumController { getAlbum(), deleteAlbum() }`)

#### Scenario AC-19: An invalid zoom is rejected
- **GIVEN:** A scanned project
- **WHEN:** `map --zoom 3` runs
- **THEN:** The command fails with `map --zoom must be 0, 1, or 2`

#### Scenario AC-20: A subfolder map honours `--fields`, `--depth`, `--full` and `--folders`
- **GIVEN:** A scanned project with a deep folder tree
- **WHEN:** `map src/orders` runs with `--fields --depth 2`, then `--full`, a single file, and `--folders --depth 1`
- **THEN:** The output lists only that subfolder to the depth given, with public fields when `--fields` is given and full signatures with `--full`; private members are left out

#### Scenario AC-21: A path that is not in the map is named
- **GIVEN:** A scanned project
- **WHEN:** `map src/missing.ts` runs
- **THEN:** The command fails with `Not in the code map: src/missing.ts`

#### Scenario AC-22: TypeScript entrypoints, thrown exceptions and roles are extracted
- **GIVEN:** TypeScript files with a controller, a worker, a repository and a TSX component
- **WHEN:** A scan runs
- **THEN:** Files get roles from the closed vocabulary (`http`, `auth`, `event`, `job`, `io`, `db`, `ui`); classes and methods get entrypoints (`route:albums`, `GET /:id`, `event:...`, `job:...`, `cron:...`); methods list the exceptions they throw; `brief` prints the roles, entrypoints and `throws:`

#### Scenario AC-23: C# attribute entrypoints, thrown exceptions and roles are extracted
- **GIVEN:** C# files with an API controller, a database context and a background worker
- **WHEN:** A scan runs
- **THEN:** Roles are `http, auth`, `db, io` and `job`; the controller has `route:api/[controller]` and its methods `GET /{id}` and `POST /`, with their thrown exceptions; the worker method has `job:SyncOrders`

### Group C: FR-03 Briefs & Token-Budgeted Neighborhoods

#### Scenario AC-24: A long enum shows its first members and counts the rest
- **GIVEN:** An enum of 20 members and an enum of 2
- **WHEN:** `brief` skeletons are made
- **THEN:** The long enum shows its first 8 members with values and `... +12 more`; the short one is whole

#### Scenario AC-25: A long run of constants keeps its first ten
- **GIVEN:** A file with 25 top-level constants and a function
- **WHEN:** The skeleton is made
- **THEN:** The first 10 constants are kept, `// ... +15 more constants` counts the rest, and the function follows

#### Scenario AC-26: A large data file is shaped
- **GIVEN:** A JSON list of 5000 objects and a YAML dictionary of 30 keys
- **WHEN:** The skeleton is made
- **THEN:** The JSON is one item shape with the list count; the YAML is a folded dictionary with the key count and the first keys

#### Scenario AC-27: A neighborhood within a token budget lists reasons and is deterministic
- **GIVEN:** A scanned project and a target file
- **WHEN:** `neighborhood` runs with a wide budget, then a tight one, twice
- **THEN:** The target is tier 3; importers and imports are tier 2 and the next ring tier 1, each with the reason; the selection stays within the budget, `omitted` counts the rest and both runs are equal

#### Scenario AC-28: Without a budget the neighborhood is every direct import and importer
- **GIVEN:** The same project
- **WHEN:** `neighborhood` runs without a budget, and with `contents`
- **THEN:** Direct imports and importers come with their brief, the next ring is only counted, and with `contents` files are counted at full size and carry no brief

#### Scenario AC-29: The CLI prints the neighborhood and the brief
- **GIVEN:** A scanned project
- **WHEN:** `neighborhood` runs in the default, `--contents` and `--list` forms, and `brief` runs
- **THEN:** The output has `## tier` headings with briefs, the count of files left out and how to include them, full file text with `--contents`, one line per file with `--list`, and the brief of a file with its token count

#### Scenario AC-30: A neighborhood of a file that is not in the map is rejected
- **GIVEN:** A scanned project
- **WHEN:** `neighborhood` runs for `src/missing.ts`
- **THEN:** It fails with `Not in the code map: src/missing.ts`

### Group D: FR-04 Execution Flow & Impact

#### Scenario AC-31: Flow follows calls, implementations, events and jobs in TypeScript
- **GIVEN:** TypeScript services with inherited constructor dependencies, an interface and its implementation, an emitted event and a queued job
- **WHEN:** `flow` runs from a controller method
- **THEN:** The chain shows `calls`, `impl`, `emits`/`handles` and `queues`/`handles` edges, the entrypoint, the thrown exception and the external boundary tag (`[db]`); calls to the standard library are left out

#### Scenario AC-32: Impact finds the upstream callers across the event bridge
- **GIVEN:** The same project
- **WHEN:** `impact` runs for an event handler with depth 5
- **THEN:** The result reaches the event, the method that emits it and the controller that calls that method

#### Scenario AC-33: A cycle ends the trace
- **GIVEN:** Two functions that call each other
- **WHEN:** `flow` runs with depth 6
- **THEN:** The trace ends cleanly with a `(cycle)` mark

#### Scenario AC-34: The depth limit bounds the trace
- **GIVEN:** A call chain longer than the depth given
- **WHEN:** `flow` or `impact` runs with that depth
- **THEN:** The trace holds that many calls after the start and stops there (4 by default)

#### Scenario AC-35: The CLI prints flow as text and impact as JSON
- **GIVEN:** A scanned project
- **WHEN:** `flow` runs in text form and `impact --json` runs
- **THEN:** The text holds the chain; the JSON has `direction: "upstream"` and the root label

#### Scenario AC-36: An unknown symbol is an error
- **GIVEN:** A scanned project
- **WHEN:** `flow` runs for `NoSuchSymbol`
- **THEN:** `UnknownSymbolError` is thrown

#### Scenario AC-37: C# flow resolves fields, implementations and MediatR sends
- **GIVEN:** C# controller, handler, interface and implementation
- **WHEN:** `flow` and `impact` run
- **THEN:** The chain shows `sends` to the command, `handles` by the request handler, `calls` of the interface and `impl` of its implementation; impact reaches the controller

#### Scenario AC-38: Dart flow resolves field calls
- **GIVEN:** Dart classes that call a dependency through a field set by a `this._repo` constructor parameter
- **WHEN:** `flow` runs
- **THEN:** The chain shows `calls` of the dependency method

### Group E: FR-05 Hubs & Code Health

#### Scenario AC-39: Hubs rank the most central files
- **GIVEN:** A scanned project in which files import each other
- **WHEN:** `hubs` runs
- **THEN:** Files are ranked by centrality score with in-degree, out-degree and PageRank, at most `--top` of them

#### Scenario AC-40: Comparing two health reports lists what crossed a limit
- **GIVEN:** A before and an after project: a file grows past the file limit, a method grows past the hard limit, and a block is copied into a second file
- **WHEN:** The two health reports are compared
- **THEN:** The result lists the file with its line count, the method with its lines and `hard`, and the new duplicated block with both locations; totals before and after differ; a file without a language pack is `notMeasured` with its reason

#### Scenario AC-41: A file already over the limit is not listed again
- **GIVEN:** The same projects and a stricter file limit that the before project already crossed and a higher hard function limit (50)
- **WHEN:** The reports are compared
- **THEN:** No file is listed, and the long method is classed `soft`

#### Scenario AC-42: The health command assumes no limit
- **GIVEN:** A scanned project and only `--max-file-lines` given
- **WHEN:** `health` runs
- **THEN:** It exits with 2 and names the missing limits; with all five limits and `--json` the report is printed, and `health-compare` of a report with itself is empty

#### Scenario AC-43: Every function records its nesting depth
- **GIVEN:** TypeScript, Dart and C# functions nested up to four levels, with an `else if` and a lambda
- **WHEN:** A scan runs
- **THEN:** Each function records its deepest nesting; an `else if` and a lambda add no level

#### Scenario AC-44: Health lists the functions nested deeper than the limit
- **GIVEN:** The same files and a nesting limit of 3
- **WHEN:** `health` runs
- **THEN:** The functions over the limit are listed with their lines and nesting, with the totals; a limit of 4 lists none

#### Scenario AC-45: The comparison lists only functions that newly crossed the nesting limit
- **GIVEN:** A function that is nested deeper after a change
- **WHEN:** The reports are compared
- **THEN:** Only that function is listed, with its nesting

#### Scenario AC-46: Health refuses outputs that predate the nesting depth
- **GIVEN:** A map whose functions have no nesting depth
- **WHEN:** `health` runs
- **THEN:** It fails with a message that names the function and asks for a new scan

#### Scenario AC-47: C# methods are measured and project files are not
- **GIVEN:** The C# fixture and small limits
- **WHEN:** `health` runs
- **THEN:** Long C# files and methods are listed; `.csproj` files are not listed and `notMeasured` is empty

#### Scenario AC-48: Import cycles are reported by health and comparison
- **GIVEN:** Files that import each other in a ring
- **WHEN:** `health` runs, and `health-compare` runs on a before and an after report
- **THEN:** The cycle is in `cycles`, and the comparison lists only the new cycles

### Group F: FR-06 Stdio MCP Server & Auto-Freshness

#### Scenario AC-49: The MCP server lists its tools
- **GIVEN:** A running handler
- **WHEN:** `initialize` and `tools/list` are sent
- **THEN:** The protocol version is echoed and the tools are `investigate`, `search`, `map`, `brief`, `neighborhood`, `flow`, `impact`, `hubs`, `health` in that order

#### Scenario AC-50: Each query tool answers over MCP
- **GIVEN:** A two-file project with automatic freshness
- **WHEN:** `search`, `map`, `flow`, `impact`, `brief`, `neighborhood`, `hubs` and `health` are called
- **THEN:** None is an error and each answer holds the expected symbol or file

#### Scenario AC-51: The server scans before the first query and after a change
- **GIVEN:** No scan was run, then a file gains a method
- **WHEN:** A tool is called, then called again after the change
- **THEN:** The first call works without a manual scan; the second sees the new method

#### Scenario AC-52: `--fresh` rescans on the CLI
- **GIVEN:** A project never scanned, then a changed file
- **WHEN:** `map --fresh` runs twice
- **THEN:** The first run works without a scan; the second shows the edit

#### Scenario AC-53: `faber-atlas mcp` speaks JSON-RPC over stdio
- **GIVEN:** A real child process of `faber-atlas mcp`
- **WHEN:** `initialize`, a notification and a `tools/call` are written to stdin and stdin is closed
- **THEN:** Two responses (ids 1 and 2) are written, the notification gets none, and the process exits 0

#### Scenario AC-54: `--no-fresh` answers from the stored index
- **GIVEN:** A stored index and a changed file
- **WHEN:** `faber-atlas mcp --no-fresh` gets a query
- **THEN:** The answer comes from the stored index without a scan

### Group G: FR-07 Versioned Schemas & Pack Contract

#### Scenario AC-55: Every JSON output carries its versions and follows its schema
- **GIVEN:** The fixture project of each pack
- **WHEN:** A scan runs
- **THEN:** `ast_code_map.json` and `topology.json` have `schemaVersion` and `generatorVersion` and validate against the files in `schema/`

#### Scenario AC-56: A schema changes only with a new version or a reviewed lock update
- **GIVEN:** The schema files and `schema/schema-lock.json`
- **WHEN:** The test runs
- **THEN:** A schema whose hash differs from the lock fails unless the schema version changed

#### Scenario AC-57: Every pack has fixtures and its outputs equal the golden files
- **GIVEN:** The pack folders and the pack list
- **WHEN:** The golden outputs are made for each pack
- **THEN:** Every pack folder is in the list and the other way round; each has a fixture project and its outputs equal `fixtures/expected/`

#### Scenario AC-58: A new language is added through the pack contract
- **GIVEN:** A pack defined outside the core for `.ini` files
- **WHEN:** A scan runs without it, then with it added to the list
- **THEN:** Without it `.ini` is unsupported; with it the file has language `ini` and its sections as symbols, and `unsupported` is empty

### Group K: FR-04 Module-aware call targets

#### Scenario AC-59: Two imported modules define the same name; a call goes to the module it names
- **GIVEN:** A Python project where `a.py` and `b.py` both define `create`, and `use.py` imports both modules and calls `a.create()` and, through `from b import create as make`, `make()`
- **WHEN:** `flow` runs on the caller and `impact` on each `create`
- **THEN:** The caller reaches `a.py#create` for the first call and `b.py#create` for the second; neither `create` shows the other call's edge; the output is the same after a rescan. The two modules are imported in separate statements (see `AC-66` for one statement)

#### Scenario AC-60: A function imported from an external package links to no project function of that name
- **GIVEN:** A Python file with `from vendor import render` calling `render()` where `vendor` is not a project module, and a project function `render` in another file
- **WHEN:** `flow` runs on the caller and `impact` on the project `render`
- **THEN:** The caller has no edge to the project `render`; `impact` of it does not list the caller

#### Scenario AC-61: A class imported from an external package links to no project class of that name
- **GIVEN:** A Python file with `from vendor import Client` calling `Client()` and `Client.connect()`, and a project class `Client` with `__init__` and `connect`
- **WHEN:** `flow` runs on the caller and `impact` on `Client.__init__` and `Client.connect`
- **THEN:** The caller has no edge to the project class or its methods

#### Scenario AC-62: The same three collisions in TypeScript
- **GIVEN:** TypeScript files with two modules that define `create` imported as `import * as a` and `import { create } from './b'`, a call of a function named like a project function imported from an npm package, and a static call `Client.connect()` on a class imported from an npm package and named like a project class; and a static call on a class imported from a project file when another project file has a class of that name
- **WHEN:** `flow` and `impact` run
- **THEN:** Each call links only to the module or class it goes through; the external calls link to no project symbol

#### Scenario AC-63: A re-exported function links to its file, and a call without `via` keeps the old lookup
- **GIVEN:** A package whose `__init__` re-exports a function defined in a submodule, imported and called by a user file; and a call from a map without `via`
- **WHEN:** `flow` runs
- **THEN:** The re-exported call still links to the function; the call without `via` links as before this change

#### Scenario AC-64: The call-site schema accepts the optional `via` and its lock is updated
- **GIVEN:** A map whose call sites carry `via`
- **WHEN:** The map is validated against `schema/ast_code_map.schema.json`
- **THEN:** It is valid; an empty `via` is not; `via` is not required and `SCHEMA_VERSION` is unchanged; `schema/schema-lock.json` holds the new hash; the Python and TypeScript golden files differ from before only by `via` and `binds` fields, the `receiverType` of a static call on a named import (`Result.ok()`), and the calls a `via` now makes visible (a call through an imported module that was dropped before)

#### Scenario AC-65: A call through an external or built-in import keeps its boundary node
- **GIVEN:** A Python file that calls a function of an imported external package that crosses a boundary, and a project function of the same name
- **WHEN:** `flow` runs on the caller
- **THEN:** The caller shows the external boundary node (for example `[http]`) and no edge to the project function

#### Scenario AC-66: An unresolved import links to nothing; a found class without the method gives no link; one name in several imported files gives no link
- **GIVEN:** (a) a call of a function imported from a module that exists nowhere, and a project function of that name; (b) a call on a class imported from `a.py` whose `Client` lacks the method, while `b.py` has a `Client` with it; (c) `from pkg import a, b` where both modules define `create`, then `a.create()`
- **WHEN:** `flow` runs on each caller
- **THEN:** None of the three callers has an edge to the project symbol

#### Scenario AC-67: An import inside a Python function counts only in that function
- **GIVEN:** A Python file with `from a import create` at module level, a function that imports `create` from `b`, a function that imports it from an external package, a nested function inside one that imports it from `b`, and a constructor that imports and constructs a class of `a` for a field
- **WHEN:** `flow` runs on each function
- **THEN:** The function without an own import reaches `a.py#create`; the function that imports from `b` and the nested one reach `b.py#create`; the one with the external import reaches nothing; a call on the field reaches the method of the class in `a.py`

#### Scenario AC-68: A method of an imported Python object links to no function; a function of an imported submodule does
- **GIVEN:** `client`, a variable of `app/services.py` and of `app/client.py`; functions `render` and `send` in those files and `refresh` in another one; callers inside and outside the package that import `client` and call `client.render()`, `client.refresh()` or `client.send()`; a caller with `from app import tools` and `tools.refresh()`; a caller that imports `client` and `render` in one statement; and a caller that gets `tools` through `app/services.py`
- **WHEN:** `flow` runs on each caller
- **THEN:** No call on `client` links to a function; `tools.refresh()` links to `app/tools.py#refresh`, also when `app/services.py` passes the module on; the plain call `render()` links to its function

#### Scenario AC-69: A TypeScript call through a package of the project itself keeps the name lookup
- **GIVEN:** A repository with the packages `@org/shared` and `@org/api`; a file of `@org/api` that imports a function and a class from `@org/shared` and a function from the npm package `vendor`; and a project function with the name of that external function
- **WHEN:** `impact` runs on the function and on the static method of `@org/shared`, and `flow` on the caller of the external function
- **THEN:** `impact` lists the caller in `@org/api` for both; the external call links to nothing; the import of `@org/shared` is a package marked `own`, the one of `vendor` is not

#### Scenario AC-70: An alias of the nearest `tsconfig.json` leads to its file
- **GIVEN:** Two packages that both use `@/util`, one with `paths` in its own `tsconfig.json`, one that gets them through a chain of relative `extends`; a third package without a config below a root `tsconfig.json` with an alias; `paths` entries `*` and one into `node_modules`; an exact entry next to longer specifiers, two patterns that both match, folders with a broken or an odd `tsconfig.json`, and a manifest that can no longer be read at a rescan
- **WHEN:** A scan and `flow` run
- **THEN:** Each call reaches the function of its own package, the third one the file of the root alias; an alias without a file is unresolved; packages that only match `*` or `node_modules` stay packages; the exact entry matches only its own specifier and the more specific pattern wins; the scan does not stop at a broken or unreadable file

#### Scenario AC-71: A Python import of a sibling package keeps the name lookup
- **GIVEN:** A package `shared` in another folder of the repository that is not above the importing file, a caller that imports a function and an object from it, and a file `stripe.py` inside a package next to a caller that imports the external `stripe`
- **WHEN:** `impact` runs on the function and `flow` on the callers
- **THEN:** `impact` lists the caller of the function; the method call on the object and the call of the external `stripe` link to nothing

#### Scenario AC-72: A call on a typed parameter or local variable links to the method
- **GIVEN:** TypeScript, Dart and C# functions that call a method on a typed parameter (also inside a closure), on a variable created with its constructor, on an annotated variable and on a loop variable; a local that hides a field; a name declared with two types; TypeScript parameters whose type is global or comes from a package while the project has a class of that name
- **WHEN:** `impact` runs on the method
- **THEN:** Every typed call is a caller; the hidden field, the name with two types, a member of another object, a name of another closure and the global or external types give no link

#### Scenario AC-73: Impact names the callers it cannot link
- **GIVEN:** A method that a function calls on a value of unknown type (`deps.store.save()`), a method nobody calls, and a function of the same name
- **WHEN:** `impact` runs on each
- **THEN:** The first answer lists the function as a possible caller with file and line, up to 6 and the number of further ones; the second says that no callers were found and what is not listed; the third does not list the call on an object

#### Scenario AC-74: MCP answers stay under the limit
- **GIVEN:** A project whose folder map, class flow and neighborhood are each larger than 6,000 tokens
- **WHEN:** An agent calls `map`, `flow` and `neighborhood`
- **THEN:** Each answer fits, the map keeps every top folder, the flow keeps the direct calls, and each says what was left out and how to ask for less; a small answer is unchanged

#### Scenario AC-75: Search puts the class of the searched name first
- **GIVEN:** A class `OrderService` and fields `orderService` that hold it
- **WHEN:** `search` runs for `OrderService`
- **THEN:** The class is the first match

#### Scenario AC-76: Search answers a whole question
- **GIVEN:** A migration with a long call chain whose comments hold common words, and a class that removes expired sessions
- **WHEN:** `search` runs for a full sentence about removing expired sessions
- **THEN:** The class comes first and the migration is not next to it

#### Scenario AC-77: Search matches forms of a word
- **GIVEN:** A method `removeExpired`, a function `openDialog` and a function `writeLog`
- **WHEN:** `search` runs for `expire removing` and for `write log`
- **THEN:** The first finds `removeExpired`, and the second does not list `openDialog`

#### Scenario AC-78: One file does not fill the answer
- **GIVEN:** A class with nine methods named like the query and another file that also matches
- **WHEN:** `search` runs with room for five matches
- **THEN:** The other file is among them; when no other file is left, the remaining places go to the class

#### Scenario AC-79: A re-exported name links to the file it comes from
- **GIVEN:** A TypeScript folder whose `index.ts` has `export * from './client'` and a Python package whose `__init__` file has `from .client import Client, create`; each `client` file defines a class `Client` with a method and a function `create`; an earlier file in the alphabet defines the same names; a user file imports both names from the folder or package. A second `index.ts` passes the names on from the first
- **WHEN:** `flow` runs on functions of the user files that make these calls: in TypeScript, the function, a static method of the class and a method on a parameter typed with the class (imported with `import type`), through the first and through the second `index.ts`; in Python, the function, the construction of the class and a static method of the class
- **THEN:** Each of these calls links to the `client` file of that folder or package, and none to the other file

#### Scenario AC-80: A re-exported name that no imported file defines links to nothing
- **GIVEN:** A file with `export const { isArray } = Array` and a file with `export { make as create } from './impl'`, a user file that imports and calls `isArray` and `create` from them, and one unrelated project file that defines functions `isArray` and `create`
- **WHEN:** `flow` runs on the user's function and `impact` on the unrelated functions
- **THEN:** The calls link to no project function, and `impact` lists the user's function only as a possible caller

#### Scenario AC-81: A name passed on from a package of the project itself
- **GIVEN:** A workspace where a file re-exports `parse` and `format` from another package of the project by its package name; one project file defines `parse`, two define `format`; the same file re-exports a class `Reader` that one project file defines and a class `Writer` that two define
- **WHEN:** `flow` runs on a function that calls `parse`, `format` and a static method of each class through the re-exporting file
- **THEN:** The calls of `parse` and of `Reader` link to their only definition; the calls of `format` and of `Writer` link to nothing

#### Scenario AC-82: Several candidates, limits and circles
- **GIVEN:** An `index.ts` that re-exports from two files which both define `create`; a Python package whose `__init__` file takes `foo` from one module and `make` from another, where both modules define `make`; a name `far` defined 5 steps away; a re-exported class without the called method; two files that re-export everything from each other and define no `missing`
- **WHEN:** `flow` runs on functions that call each of them, and `impact` on `create`
- **THEN:** `make` links to the module it is taken from; the other calls link to no project function; `impact` lists the caller of `create` only as a possible caller; the command ends

#### Scenario AC-83: Platform and .NET folders are left out only next to the file of their tool
- **GIVEN:** A repository with code in `apps/web/src`, `apps/web/public`, `server/src/bin` and `packages/linux`; a Flutter app in `mobile` with a `pubspec.yaml` and the folders `mobile/web`, `mobile/ios` and `mobile/lib/web`; a React Native app in `native` with a `package.json` and the folders `native/ios` and `native/web`; .NET projects in `api` (a `.csproj` file) and `lib` (an `.fsproj` file), each with `bin` and `obj`; every folder holds a source file, and a document names a path in `mobile/web` and one in `apps/web`
- **WHEN:** A scan runs, and then a second scan after the `pubspec.yaml` was removed
- **THEN:** The first map holds the files of `apps/web/src`, `apps/web/public`, `server/src/bin`, `packages/linux`, `mobile/lib/web` and `native/web`, and none of `mobile/web`, `mobile/ios`, `native/ios`, nor of `bin` and `obj` in `api` and `lib`; the document's first path is marked as not scanned and its second as a file; the second map also holds the files of `mobile/web` and `mobile/ios`

#### Scenario AC-84: A `.contextignore` line takes a folder back in
- **GIVEN:** A project with code in `build`, `admin/build`, `Vendor`, `dist`, `out` and a Flutter `web` folder; a `.gitignore` with `dist/`; a `.contextignore` with `!/build/`, `!vendor/`, `!dist/`, `!out/` and `!/web/`; a dot file and a secret file in `build`
- **WHEN:** A scan runs with `out` as an excluded path
- **THEN:** The map holds the code of `build`, `Vendor` and `web`, and nothing of `admin/build`, `dist` or `out`, nor the dot file or the secret file

#### Scenario AC-85: Atlas names the folders it left out by name
- **GIVEN:** A project with 7 folders named `build` or `vendor` in different places, a `node_modules` folder, a `dist` folder that `.gitignore` covers and a Flutter `web` folder; and a project without such folders
- **WHEN:** `scan`, `scan --json` and `map --zoom 0` run on both, and the MCP map tool at zoom 0 on the first
- **THEN:** For the first project `scan`, `map --zoom 0` and the MCP tool show one line with the first 5 of the 7 folders by path, the number of the others and the `.contextignore` line for the first folder, and name none of `node_modules`, `dist` and `web`; `scan --json` lists all 7; for the second project there is no such line
