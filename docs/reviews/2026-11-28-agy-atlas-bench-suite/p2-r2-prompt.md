# Phase 2, Round 2 — rulings and diff

All of F-12…F-20 ACCEPTED and applied:
| ID | Change |
|---|---|
| F-12 | FR-05: session stopped at start when Atlas presence is wrong; AC-13 rewritten, AC-27 added (missing in B). |
| F-13 | Index, commit, keys checked before any session (FR-05, §6, AC-12). |
| F-14 | NG-10 no combined score; FR-07 adds edit changed-file coverage, type-check pass/fail/not-run, cache-neutral definition; FR-01 records prices; AC-30, AC-31, AC-32, AC-34 added. |
| F-15 | FR-05 fingerprint drift check for tasks, keys, commits, setups; AC-02 moved to FR-05. |
| F-16 | FR-04: B/C installed by running init, only command repointing afterwards; A/D load no tool servers (AC-35). |
| F-17 | Temp home in FR-06 manifest and AC-14; AC-29 full transcript on a normal run. |
| F-18 | NG-07 (D-1), NG-08 (D-3), NG-09 (D-8); tokens in FR-06 and AC-15. |
| F-19 | Purpose note: harness is maintainer-only, outside the published package. |
| F-20 | AC-16 split (AC-28); AC-07 "default Atlas hooks"; FR-08 + AC-33: failed and invalid runs rerun on the next start. |

Re-read both files from disk. Reply only on rulings you contest and on new BLOCKER or MAJOR items. Mark accepted IDs CLOSED. Before DONE with no findings, confirm you checked edge cases, failure modes, AGENTS.md and owner constraints. Final line `VERDICT: CONTINUE | DONE`.

## Diff
```diff
--- docs/reviews/2026-11-28-agy-atlas-bench-suite/snapshots/p2-r1-prd.md	2026-11-28 21:18:17
+++ docs/features/04-bench-suite/prd.md	2026-11-28 21:21:22
@@ -9,6 +9,8 @@
 # Benchmark Suite v1 (Claude Code) — Product Requirements Document (PRD)
 
 > **Purpose:** Defines a fixed, versioned, repeatable benchmark that measures what Atlas changes for a Claude Code user, so every later Atlas change can be rerun against the same projects and tasks and compared (**WHAT** and **WHY**). Verification scenarios live in `acceptance_criteria.md`. Design record: `docs/reviews/2026-11-28-agy-atlas-bench-suite/decisions.md`.
+>
+> The benchmark harness is a maintainer-only tool kept in the repository's benchmark folder, outside the published package. It calls Claude Code and keeps transcripts by design; it does not change Atlas's own runtime guarantees (no network, no model calls, no logged paths or symbols).
 
 ---
 
@@ -17,7 +19,7 @@
 | Capability | Target Release | Priority | Primary User / Caller | Status |
 | :--- | :--- | :--- | :--- | :--- |
 | **Versioned suite: pinned projects, categorized tasks, answer keys** | `v0.2` | `P0 (Must Have)` | Atlas maintainer | `Planned` |
-| **Four-arm runner in isolated, installed-as-shipped setups** | `v0.2` | `P0 (Must Have)` | Atlas maintainer | `Planned` |
+| **Four setups in isolated, installed-as-shipped homes** | `v0.2` | `P0 (Must Have)` | Atlas maintainer | `Planned` |
 | **Full run record and routing diagnostics** | `v0.2` | `P0 (Must Have)` | Atlas maintainer | `Planned` |
 | **Deterministic scoring and comparison report** | `v0.2` | `P0 (Must Have)` | Atlas maintainer | `Planned` |
 | **Rules text without Scout when Scout is not installed** | `v0.2` | `P0 (Must Have)` | Claude Code user running `faber-atlas init --no-scout` | `Planned` |
@@ -27,7 +29,7 @@
 ## 2. Problem Statement & Value
 
 ### 2.1 Problem
-Earlier benchmarks were written per study: task sets changed, arms changed, correctness was checked by hand on a single task, the routing text in the runner drifted from what `faber-atlas init` installs, and runs kept only final totals. When the Scout was never used (0 of 8 runs), nothing recorded why. Results from different studies cannot be compared, and testing on the latest commit of a project would let upstream changes masquerade as Atlas changes.
+Earlier benchmarks were written per study: task sets changed, setups changed, correctness was checked by hand on a single task, the routing text in the runner drifted from what `faber-atlas init` installs, and runs kept only final totals. When the Scout was never used (0 of 8 runs), nothing recorded why. Results from different studies cannot be compared, and testing on the latest commit of a project would let upstream changes masquerade as Atlas changes.
 
 ### 2.2 Expected Outcome
 A maintainer runs one command per project and gets a scored, comparable report for four setups, from the same pinned project commit and the same tasks every time. The report shows which setup answered correctly, at what cost and speed, and, for every run, whether the Scout was used and the evidence for why not.
@@ -37,11 +39,15 @@
 ## 3. Explicit Non-Goals
 
 - **NG-01:** No forced delegation in prompts; routing is left to the model as for a real user.
-- **NG-02:** No LLM judge in v1; scoring is deterministic.
+- **NG-02:** No model-based judge in v1; scoring is deterministic.
 - **NG-03:** No Antigravity or other engines in v1 (Claude Code only).
 - **NG-04:** No Python or Java projects in v1; they are added later as minor suite versions.
 - **NG-05:** No default repetitions beyond one per task and setup; repeats are run on demand.
 - **NG-06:** The benchmark never uses the maintainer's own Claude Code configuration.
+- **NG-07:** Earlier benchmark results stay unchanged as history and are never compared with suite results.
+- **NG-08:** No fifth setup separating hooks from the Scout; the difference between setups C and B measures hooks and Scout together.
+- **NG-09:** No forced pauses between runs to defeat prompt caching; cache-neutral cost handles cache effects.
+- **NG-10:** No single combined score; each metric is reported in its own column.
 
 ---
 
@@ -50,6 +56,7 @@
 ### FR-01: Versioned suite definition
 - The suite has a version `<major>.<minor>`. The major part changes whenever an existing task, answer key, project commit or setup definition changes; the minor part changes when a project is added.
 - Each project entry names a public repository, an exact commit, the language, and the folder to scan.
+- The suite records the per-model token prices used for cost figures.
 - v1 holds one TypeScript project; a Flutter/Dart project is added after the first project's results are reviewed.
 
 ### FR-02: Task categories
@@ -59,32 +66,41 @@
 
 ### FR-03: Answer keys
 - Every task has an answer key committed before any setup runs on that project: required file paths, required symbol names, required facts as patterns, and, for edits, the files that must change.
-- Keys are written from the pinned source without Atlas and checked by a second, different model.
+- Keys are written from the pinned source without Atlas and checked by a second, different model; the key names both.
 - The runner refuses to run a task that has no key.
 
 ### FR-04: Four setups, installed as shipped
 - All setups use the main model Sonnet at low effort, one fresh session per run.
-- **A:** no Atlas, no subagent. **D:** an exploration subagent on Haiku at low effort with plain search and read tools, and a routing rule derived from Atlas's own rule text. **B:** Atlas tools installed by `faber-atlas init` without hooks and without Scout. **C:** everything `faber-atlas init` installs by default (tools, hooks, Scout on Haiku at low effort).
+- **A:** no Atlas, no subagent. **D:** an exploration subagent on Haiku at low effort with plain search and read tools, and a routing rule derived from Atlas's own rule text. **B:** Atlas as installed by `faber-atlas init` without hooks and without Scout. **C:** everything `faber-atlas init` installs by default (tools, rules, hooks, Scout on Haiku at low effort).
 - Every run uses its own temporary home folder, so no setup sees the maintainer's configuration and no setup leaks into another.
-- Setups B and C use the local Atlas build, not the published package.
-- Subagents are unavailable in A and B.
+- Setups B and C are installed by running `faber-atlas init` from the local build; the only change the runner makes afterwards is pointing the installed commands at the local build instead of the published package.
+- Setups A and D load no tool servers. Subagents are unavailable in A and B.
+- Between runs the project is reset to the pinned commit; the Atlas index is kept.
 
-### FR-05: Setup guards
-- Before a task runs, the runner checks the project is at the pinned commit with no local changes, and that Atlas's index exists and was built at that commit.
-- If a session reports Atlas tools missing in B or C, or present in A or D, the run is marked invalid and not scored.
+### FR-05: Guards
+- Before any session starts, the runner checks that the project is at the pinned commit with no local changes, that the Atlas index exists and was built at that commit, and that every task has a key.
+- Before any session starts, the runner compares the suite's fingerprints of tasks, keys, project commits and setup definitions with those recorded in existing results of the same major version; on a mismatch it stops and asks for a major version bump.
+- When a session starts, the runner reads which tool servers it loaded; if Atlas is missing in B or C, or present in A or D, the session is stopped at once and the run is marked invalid.
+- A session that exceeds the run time limit is stopped and marked failed; the suite continues.
 
 ### FR-06: Run record
-- Each run keeps the full event transcript and a manifest: Atlas commit, Claude Code version, resolved model identifiers, project commit, suite version, and fingerprints of the installed rules, agent and settings files.
-- Each run records routing diagnostics: whether a subagent was offered and used, how much text hooks added before the first turn, whether Atlas tools were loaded, and the first five tool calls.
+- Each run keeps the full event transcript, whether it finished, failed or was invalid.
+- Each run keeps a manifest: Atlas commit, Claude Code version, resolved model identifiers, project commit, suite version, the temporary home folder, and fingerprints of the installed rules, agent and settings files.
+- Each run records routing diagnostics: whether a subagent was offered and used, how many tokens hooks added before the first turn, whether Atlas tools were loaded, and the first five tool calls.
 
 ### FR-07: Scoring
-- Each run gets: key coverage (required paths, symbols and facts found), cited-path validity (share of cited paths that exist in the pinned project), routing correctness for its category, and for edits whether the project's type check passes after the change.
-- Cost is reported as cache-neutral cost (primary) and real cost, with input, cache-write, cache-read and output tokens per model.
+- Key coverage: share of required paths, symbols and facts found in the answer.
+- Cited-path validity: share of cited paths that exist in the pinned project.
+- Routing correctness: whether delegation matched the task's category.
+- Edits: share of the files that must change that were changed, and whether the project's type check passes after the change (passed, failed, or not run when the toolchain is unavailable).
+- Cost: cache-neutral cost prices every input token (fresh, cache write, cache read) at the model's base input price, plus output at the output price; it is the primary cost. Real cost is reported beside it, with input, cache-write, cache-read and output tokens per model.
 
-### FR-08: Comparison report
-- A report per project and suite version lists every run and per-setup totals for score, cache-neutral cost, real cost, turns and wall time.
+### FR-08: Comparison report and resume
+- A report per project and suite version lists every run and, per setup, separate totals for each scoring metric, cache-neutral cost, real cost, turns and wall time.
 - Differences from single runs are labelled directional.
-- Runs whose routing was not as expected list their diagnostics next to the result.
+- Runs whose routing did not match their category show their diagnostics next to the result.
+- Invalid and failed runs are listed but left out of totals.
+- When the suite is started again, finished valid runs are skipped and kept unchanged; failed and invalid runs are run again.
 
 ### FR-09: Init without Scout writes matching rules
 - `faber-atlas init --no-scout` writes Atlas's rules block without the sentence that sends work to the Scout; the default `init` keeps it.
@@ -95,13 +111,13 @@
 
 ```mermaid
 flowchart TD
-    A["Maintainer runs the suite for a project"] --> B{"Pinned commit, clean tree, index, keys present?"}
-    B -->|No| C["Stop with the failing check named"]
+    A["Maintainer runs the suite for a project"] --> B{"Pinned commit, clean tree, index, keys, fingerprints OK?"}
+    B -->|No| C["Stop before any session, naming the failing check"]
     B -->|Yes| D["For each task and setup: fresh temporary home, install setup"]
-    D --> E{"Setup guard passes?"}
-    E -->|No| F["Run marked invalid"]
+    D --> E{"Session start: Atlas present exactly where expected?"}
+    E -->|No| F["Stop session, run marked invalid"]
     E -->|Yes| G["Run one session, keep transcript and manifest"]
-    G --> H["Score against the key, record routing diagnostics"]
+    G --> H["Score against the key, record routing diagnostics, reset project"]
     H --> I["Per-project comparison report"]
 ```
 
@@ -111,13 +127,14 @@
 
 | Condition | Expected System Response |
 | :--- | :--- |
-| **Task without an answer key** | Task is refused before any session starts. |
-| **Project not at the pinned commit or with local changes** | Suite stops and names the mismatch. |
-| **Atlas index missing or built at another commit** | Suite stops before setups B and C. |
-| **Atlas tools missing in B/C or present in A/D** | Run marked invalid, excluded from totals, listed in the report. |
-| **Session times out or returns unreadable output** | Run marked failed with its partial transcript; the suite continues. |
-| **Edit run leaves the project changed** | Project is reset to the pinned commit before the next run; the index is kept. |
-| **Rerun of a finished suite version** | Finished runs are skipped unless a rerun is asked for; results are not overwritten. |
+| **Task without an answer key** | Suite stops before any session and names the task. |
+| **Project not at the pinned commit or with local changes** | Suite stops before any session and names the mismatch. |
+| **Atlas index missing or built at another commit** | Suite stops before any session. |
+| **Task, key, commit or setup changed under an existing major version** | Suite stops before any session and asks for a major version bump. |
+| **Atlas tools missing in B/C or present in A/D** | Session stopped at start; run marked invalid, left out of totals, listed in the report, retried on the next start. |
+| **Session times out or returns unreadable output** | Run marked failed with its partial transcript; the suite continues; retried on the next start. |
+| **Edit run leaves the project changed** | Project reset to the pinned commit before the next run; the index is kept. |
+| **Rerun of a suite version** | Finished valid runs skipped and unchanged. |
 | **Type-check toolchain unavailable** | Edit runs report the type check as not run, never as passed. |
 
 ---
--- docs/reviews/2026-11-28-agy-atlas-bench-suite/snapshots/p2-r1-acceptance_criteria.md	2026-11-28 21:18:17
+++ docs/features/04-bench-suite/acceptance_criteria.md	2026-11-28 21:21:22
@@ -16,32 +16,41 @@
 
 | Scenario ID | Requirement | Group | Summary | Status |
 | :--- | :--- | :--- | :--- | :--- |
-| `AC-01` | `FR-01` | Happy Path | Suite file names version, project, commit, language, scan folder | `Pending` |
-| `AC-02` | `FR-01` | Validation | Changed task under the same major version is rejected | `Pending` |
+| `AC-01` | `FR-01` | Happy Path | Suite file pins a project and records prices | `Pending` |
+| `AC-02` | `FR-05` | Validation | Changed task under the same major version stops the suite | `Pending` |
 | `AC-03` | `FR-02` | Happy Path | Ten tasks, two per category, each with expected routing | `Pending` |
-| `AC-04` | `FR-03` | Validation | Task without a key is refused | `Pending` |
-| `AC-05` | `FR-03` | Happy Path | Key records its author and its second-model check | `Pending` |
+| `AC-04` | `FR-03` | Validation | Task without a key stops the suite | `Pending` |
+| `AC-05` | `FR-03` | Happy Path | Key names its author and checker models | `Pending` |
 | `AC-06` | `FR-04` | Happy Path | Each run uses its own temporary home | `Pending` |
-| `AC-07` | `FR-04` | Happy Path | Setup C has what default init installs, from the local build | `Pending` |
+| `AC-07` | `FR-04` | Happy Path | Setup C has what default init installs, pointed at the local build | `Pending` |
 | `AC-08` | `FR-04` | Happy Path | Setup B has Atlas tools and rules, no hooks, no Scout | `Pending` |
 | `AC-09` | `FR-04` | Happy Path | Setups A and B cannot start a subagent | `Pending` |
 | `AC-10` | `FR-04` | Happy Path | Setup D's routing rule matches Atlas's rule clause | `Pending` |
 | `AC-11` | `FR-05` | Validation | Project off the pinned commit stops the suite | `Pending` |
-| `AC-12` | `FR-05` | Validation | Missing or stale index stops B and C | `Pending` |
-| `AC-13` | `FR-05` | Validation | Atlas present in A is marked invalid | `Pending` |
-| `AC-14` | `FR-06` | Happy Path | Manifest holds versions, commits and fingerprints | `Pending` |
+| `AC-12` | `FR-05` | Validation | Missing or stale index stops the suite before any session | `Pending` |
+| `AC-13` | `FR-05` | Validation | Atlas in setup A stops the session at start | `Pending` |
+| `AC-14` | `FR-06` | Happy Path | Manifest holds versions, commits, home and fingerprints | `Pending` |
 | `AC-15` | `FR-06` | Happy Path | Routing diagnostics recorded for a run without delegation | `Pending` |
-| `AC-16` | `FR-07` | Happy Path | Key coverage and cited-path validity scored | `Pending` |
+| `AC-16` | `FR-07` | Happy Path | Key coverage scored | `Pending` |
 | `AC-17` | `FR-07` | Happy Path | Delegation on a named-file task scores routing as wrong | `Pending` |
 | `AC-18` | `FR-07` | Edge Case | Edit with no toolchain reports type check as not run | `Pending` |
-| `AC-19` | `FR-07` | Happy Path | Cache-neutral and real cost reported per model | `Pending` |
+| `AC-19` | `FR-07` | Happy Path | Real cost reported with tokens per model | `Pending` |
 | `AC-20` | `FR-08` | Happy Path | Report lists runs and per-setup totals, labelled directional | `Pending` |
 | `AC-21` | `FR-08` | Edge Case | Unexpected routing shows diagnostics next to the result | `Pending` |
 | `AC-22` | `FR-04` | Edge Case | Edit run is reset and the index kept before the next run | `Pending` |
-| `AC-23` | `FR-08` | Edge Case | Rerun skips finished runs and keeps earlier results | `Pending` |
+| `AC-23` | `FR-08` | Edge Case | Rerun skips finished valid runs and keeps their results | `Pending` |
 | `AC-24` | `FR-09` | Happy Path | `init --no-scout` rules omit the Scout sentence | `Pending` |
 | `AC-25` | `FR-09` | Happy Path | Default `init` rules keep the Scout sentence | `Pending` |
 | `AC-26` | `FR-05` | Error Handling | Timed-out session is recorded as failed and the suite continues | `Pending` |
+| `AC-27` | `FR-05` | Validation | Atlas missing in setup B stops the session at start | `Pending` |
+| `AC-28` | `FR-07` | Happy Path | Cited-path validity scored | `Pending` |
+| `AC-29` | `FR-06` | Happy Path | Completed run keeps its full transcript | `Pending` |
+| `AC-30` | `FR-07` | Happy Path | Edit changed-file coverage scored | `Pending` |
+| `AC-31` | `FR-07` | Error Handling | Failing type check after an edit is recorded as failed | `Pending` |
+| `AC-32` | `FR-07` | Happy Path | Direct impact lookup on a category (c) task scores routing as correct | `Pending` |
+| `AC-33` | `FR-08` | Edge Case | Failed or invalid run is run again on the next start | `Pending` |
+| `AC-34` | `FR-07` | Happy Path | Cache-neutral cost uses base input price for all input tokens | `Pending` |
+| `AC-35` | `FR-04` | Happy Path | Setups A and D load no tool servers | `Pending` |
 
 ---
 
@@ -57,27 +66,17 @@
 
 ### Group A: Suite definition
 
-#### Scenario AC-01: Suite file pins a project
+#### Scenario AC-01: Suite file pins a project and records prices
 - **GIVEN:** the v1 suite file
-- **WHEN:** the maintainer reads the project entry
-- **THEN:** it names the suite version, the public repository, an exact commit, the language and the folder to scan
+- **WHEN:** the maintainer reads it
+- **THEN:** it names the suite version, the public repository, an exact commit, the language, the folder to scan, and the per-model token prices
 
-#### Scenario AC-02: Changed task under the same major version is rejected
-- **GIVEN:** a recorded result for suite version 1.0 and a task whose prompt has since changed while the version still says 1.0
-- **WHEN:** the maintainer starts the suite
-- **THEN:** the runner stops and says the suite's major version must be raised
-
 #### Scenario AC-03: Ten categorized tasks
 - **GIVEN:** the v1 TypeScript project
 - **WHEN:** its tasks are listed
 - **THEN:** there are ten tasks, two in each of the five categories, and each shows its expected routing
 
-#### Scenario AC-04: Task without a key is refused
-- **GIVEN:** a task whose answer key is missing
-- **WHEN:** the suite starts
-- **THEN:** that task is refused before any session starts and the refusal names the task
-
-#### Scenario AC-05: Key records its check
+#### Scenario AC-05: Key names its models
 - **GIVEN:** a committed answer key
 - **WHEN:** the maintainer opens it
 - **THEN:** it names the model that wrote it and the different model that checked it
@@ -87,23 +86,28 @@
 #### Scenario AC-06: Own temporary home per run
 - **GIVEN:** two consecutive runs
 - **WHEN:** both finish
-- **THEN:** each manifest shows a different temporary home folder and neither contains the maintainer's own Claude Code settings
+- **THEN:** their manifests show two different temporary home folders, neither of them the maintainer's home
 
 #### Scenario AC-07: Setup C as shipped
 - **GIVEN:** setup C
-- **WHEN:** the run starts
-- **THEN:** the session shows the Atlas tools, the two Atlas hooks and the Scout agent, and the Atlas commands point to the local build
+- **WHEN:** the session starts
+- **THEN:** it shows the Atlas tools, the default Atlas hooks and the Scout agent, and every installed Atlas command points to the local build
 
 #### Scenario AC-08: Setup B without hooks and Scout
 - **GIVEN:** setup B
-- **WHEN:** the run starts
-- **THEN:** the session shows the Atlas tools and Atlas rules, no Atlas hooks and no Scout agent
+- **WHEN:** the session starts
+- **THEN:** it shows the Atlas tools and Atlas rules, no Atlas hooks and no Scout agent
 
 #### Scenario AC-09: No subagent in A and B
 - **GIVEN:** setup A or setup B
 - **WHEN:** the session's available tools are listed
 - **THEN:** no subagent tool is available
 
+#### Scenario AC-35: No tool servers in A and D
+- **GIVEN:** setup A or setup D
+- **WHEN:** the session starts
+- **THEN:** it reports no tool servers loaded
+
 #### Scenario AC-10: D's routing rule derived from Atlas's rule
 - **GIVEN:** setup D
 - **WHEN:** its installed rule text is compared with Atlas's routing clause
@@ -116,77 +120,129 @@
 
 ### Group C: Guards
 
+#### Scenario AC-04: Task without a key
+- **GIVEN:** a task whose answer key is missing
+- **WHEN:** the suite starts
+- **THEN:** the suite stops before any session and names the task
+
 #### Scenario AC-11: Project off the pinned commit
 - **GIVEN:** the project checkout is at a different commit
 - **WHEN:** the suite starts
-- **THEN:** the suite stops and names the expected and actual commits
+- **THEN:** the suite stops before any session and names the expected and actual commits
 
 #### Scenario AC-12: Missing or stale index
 - **GIVEN:** no Atlas index, or one built at another commit
-- **WHEN:** the suite reaches setup B or C
-- **THEN:** the suite stops and says the index must be rebuilt at the pinned commit
+- **WHEN:** the suite starts
+- **THEN:** the suite stops before any session and says the index must be rebuilt at the pinned commit
 
+#### Scenario AC-02: Changed task under the same major version
+- **GIVEN:** recorded results for suite version 1.0 and a task whose prompt has since changed while the version still says 1.0
+- **WHEN:** the suite starts
+- **THEN:** the suite stops before any session and asks for a major version bump
+
 #### Scenario AC-13: Atlas leaking into setup A
-- **GIVEN:** a setup A session that reports Atlas tools
-- **WHEN:** the run ends
-- **THEN:** the run is marked invalid, left out of totals and listed as invalid in the report
+- **GIVEN:** a setup A session that reports Atlas tools when it starts
+- **WHEN:** the runner reads the session start
+- **THEN:** the session is stopped before the first turn and the run is marked invalid
 
+#### Scenario AC-27: Atlas missing in setup B
+- **GIVEN:** a setup B session that reports no Atlas tools when it starts
+- **WHEN:** the runner reads the session start
+- **THEN:** the session is stopped before the first turn and the run is marked invalid
+
 #### Scenario AC-26: Timed-out session
 - **GIVEN:** a session that exceeds the run time limit
 - **WHEN:** the limit is reached
 - **THEN:** the run is recorded as failed with its partial transcript and the next run starts
 
-### Group D: Record and scoring
+### Group D: Record
 
 #### Scenario AC-14: Manifest contents
 - **GIVEN:** a finished run
 - **WHEN:** its manifest is opened
-- **THEN:** it holds the Atlas commit, Claude Code version, resolved model identifiers, project commit, suite version and fingerprints of the installed rules, agent and settings files
+- **THEN:** it holds the Atlas commit, Claude Code version, resolved model identifiers, project commit, suite version, temporary home folder and fingerprints of the installed rules, agent and settings files
 
+#### Scenario AC-29: Full transcript kept
+- **GIVEN:** a run that finished normally
+- **WHEN:** its record is opened
+- **THEN:** the full event transcript of the session is present
+
 #### Scenario AC-15: Diagnostics without delegation
 - **GIVEN:** a setup C run on a behavioural task where no subagent was used
 - **WHEN:** its record is opened
-- **THEN:** it shows whether a subagent was offered, how much text hooks added before the first turn, whether Atlas tools were loaded, and the first five tool calls
+- **THEN:** it shows whether a subagent was offered, how many tokens hooks added before the first turn, whether Atlas tools were loaded, and the first five tool calls
 
-#### Scenario AC-16: Coverage and cited-path validity
-- **GIVEN:** an answer that names two of three required files and cites one path that does not exist
+### Group E: Scoring
+
+#### Scenario AC-16: Key coverage
+- **GIVEN:** an answer that names two of three required files
 - **WHEN:** it is scored
-- **THEN:** file coverage is two of three and cited-path validity counts the missing path as invalid
+- **THEN:** file coverage is two of three
 
+#### Scenario AC-28: Cited-path validity
+- **GIVEN:** an answer citing four paths, one of which does not exist in the pinned project
+- **WHEN:** it is scored
+- **THEN:** cited-path validity is three of four
+
 #### Scenario AC-17: Wrong routing on a named-file task
 - **GIVEN:** a named-file task where the main model started a subagent
 - **WHEN:** it is scored
 - **THEN:** routing is marked wrong for that run
 
+#### Scenario AC-32: Direct impact lookup on a category (c) task
+- **GIVEN:** an impact task where the main model used Atlas's impact lookup without a subagent
+- **WHEN:** it is scored
+- **THEN:** routing is marked correct for that run
+
+#### Scenario AC-30: Edit changed-file coverage
+- **GIVEN:** an edit task whose key lists two files that must change, and a run that changed one of them
+- **WHEN:** it is scored
+- **THEN:** changed-file coverage is one of two
+
+#### Scenario AC-31: Failing type check
+- **GIVEN:** an edit run after which the project's type check reports an error
+- **WHEN:** it is scored
+- **THEN:** the type check is recorded as failed
+
 #### Scenario AC-18: Type check unavailable
 - **GIVEN:** an edit run on a machine without the project's type-check toolchain
 - **WHEN:** it is scored
-- **THEN:** the type check shows as not run, not as passed
+- **THEN:** the type check is recorded as not run, not as passed
 
-#### Scenario AC-19: Cost per model
+#### Scenario AC-34: Cache-neutral cost
+- **GIVEN:** a run whose input tokens are partly fresh, partly cache writes and partly cache reads
+- **WHEN:** its cache-neutral cost is computed
+- **THEN:** all of its input tokens are priced at the model's base input price and its output tokens at the output price
+
+#### Scenario AC-19: Real cost per model
 - **GIVEN:** a setup C run that used the Scout
 - **WHEN:** its cost is reported
-- **THEN:** cache-neutral and real cost are shown, with input, cache-write, cache-read and output tokens for Sonnet and Haiku separately
+- **THEN:** real cost is shown with input, cache-write, cache-read and output tokens for Sonnet and Haiku separately
 
-### Group E: Report
+### Group F: Report and resume
 
 #### Scenario AC-20: Comparison report
 - **GIVEN:** a finished project suite
 - **WHEN:** the report is generated
-- **THEN:** it lists every run and per-setup totals for score, cache-neutral cost, real cost, turns and wall time, and labels differences from single runs as directional
+- **THEN:** it lists every run and, per setup, separate totals for each scoring metric, cache-neutral cost, real cost, turns and wall time, labelled directional
 
 #### Scenario AC-21: Unexpected routing explained
 - **GIVEN:** a run whose routing did not match its category
 - **WHEN:** the report is generated
 - **THEN:** that run's diagnostics appear next to its result
 
-#### Scenario AC-23: Rerun keeps results
-- **GIVEN:** a suite version with finished runs
-- **WHEN:** the suite is started again without asking for a rerun
-- **THEN:** finished runs are skipped and their results are unchanged
+#### Scenario AC-23: Rerun keeps finished results
+- **GIVEN:** a suite version with finished valid runs
+- **WHEN:** the suite is started again
+- **THEN:** those runs are skipped and their results are unchanged
 
-### Group F: Init rules
+#### Scenario AC-33: Failed run retried
+- **GIVEN:** a suite version with one failed and one invalid run
+- **WHEN:** the suite is started again
+- **THEN:** both runs are run again
 
+### Group G: Init rules
+
 #### Scenario AC-24: Rules without Scout
 - **GIVEN:** a fresh home folder
 - **WHEN:** `faber-atlas init --no-scout` runs
```
