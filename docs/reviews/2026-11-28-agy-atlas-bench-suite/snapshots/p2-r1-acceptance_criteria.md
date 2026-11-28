---
id: feature.bench-suite.acceptance_criteria
type: acceptance_criteria
feature: bench-suite
status: draft
last_updated: 2026-11-28
---

# Benchmark Suite v1 (Claude Code) — Acceptance Criteria (BDD)

> **Purpose:** Defines the testable behavioural contract for the benchmark suite using atomic **GIVEN / WHEN / THEN** scenarios.

---

## 1. Scenario Coverage & Traceability Matrix

| Scenario ID | Requirement | Group | Summary | Status |
| :--- | :--- | :--- | :--- | :--- |
| `AC-01` | `FR-01` | Happy Path | Suite file names version, project, commit, language, scan folder | `Pending` |
| `AC-02` | `FR-01` | Validation | Changed task under the same major version is rejected | `Pending` |
| `AC-03` | `FR-02` | Happy Path | Ten tasks, two per category, each with expected routing | `Pending` |
| `AC-04` | `FR-03` | Validation | Task without a key is refused | `Pending` |
| `AC-05` | `FR-03` | Happy Path | Key records its author and its second-model check | `Pending` |
| `AC-06` | `FR-04` | Happy Path | Each run uses its own temporary home | `Pending` |
| `AC-07` | `FR-04` | Happy Path | Setup C has what default init installs, from the local build | `Pending` |
| `AC-08` | `FR-04` | Happy Path | Setup B has Atlas tools and rules, no hooks, no Scout | `Pending` |
| `AC-09` | `FR-04` | Happy Path | Setups A and B cannot start a subagent | `Pending` |
| `AC-10` | `FR-04` | Happy Path | Setup D's routing rule matches Atlas's rule clause | `Pending` |
| `AC-11` | `FR-05` | Validation | Project off the pinned commit stops the suite | `Pending` |
| `AC-12` | `FR-05` | Validation | Missing or stale index stops B and C | `Pending` |
| `AC-13` | `FR-05` | Validation | Atlas present in A is marked invalid | `Pending` |
| `AC-14` | `FR-06` | Happy Path | Manifest holds versions, commits and fingerprints | `Pending` |
| `AC-15` | `FR-06` | Happy Path | Routing diagnostics recorded for a run without delegation | `Pending` |
| `AC-16` | `FR-07` | Happy Path | Key coverage and cited-path validity scored | `Pending` |
| `AC-17` | `FR-07` | Happy Path | Delegation on a named-file task scores routing as wrong | `Pending` |
| `AC-18` | `FR-07` | Edge Case | Edit with no toolchain reports type check as not run | `Pending` |
| `AC-19` | `FR-07` | Happy Path | Cache-neutral and real cost reported per model | `Pending` |
| `AC-20` | `FR-08` | Happy Path | Report lists runs and per-setup totals, labelled directional | `Pending` |
| `AC-21` | `FR-08` | Edge Case | Unexpected routing shows diagnostics next to the result | `Pending` |
| `AC-22` | `FR-04` | Edge Case | Edit run is reset and the index kept before the next run | `Pending` |
| `AC-23` | `FR-08` | Edge Case | Rerun skips finished runs and keeps earlier results | `Pending` |
| `AC-24` | `FR-09` | Happy Path | `init --no-scout` rules omit the Scout sentence | `Pending` |
| `AC-25` | `FR-09` | Happy Path | Default `init` rules keep the Scout sentence | `Pending` |
| `AC-26` | `FR-05` | Error Handling | Timed-out session is recorded as failed and the suite continues | `Pending` |

---

## 2. BDD Authoring Rules

1. **Behavior Over Implementation:** observable runner, report and CLI outcomes only.
2. **Atomic Scenarios:** one outcome per scenario.
3. **Observable Assertions:** concrete files, fields and statuses.

---

## 3. Detailed BDD Scenarios

### Group A: Suite definition

#### Scenario AC-01: Suite file pins a project
- **GIVEN:** the v1 suite file
- **WHEN:** the maintainer reads the project entry
- **THEN:** it names the suite version, the public repository, an exact commit, the language and the folder to scan

#### Scenario AC-02: Changed task under the same major version is rejected
- **GIVEN:** a recorded result for suite version 1.0 and a task whose prompt has since changed while the version still says 1.0
- **WHEN:** the maintainer starts the suite
- **THEN:** the runner stops and says the suite's major version must be raised

#### Scenario AC-03: Ten categorized tasks
- **GIVEN:** the v1 TypeScript project
- **WHEN:** its tasks are listed
- **THEN:** there are ten tasks, two in each of the five categories, and each shows its expected routing

#### Scenario AC-04: Task without a key is refused
- **GIVEN:** a task whose answer key is missing
- **WHEN:** the suite starts
- **THEN:** that task is refused before any session starts and the refusal names the task

#### Scenario AC-05: Key records its check
- **GIVEN:** a committed answer key
- **WHEN:** the maintainer opens it
- **THEN:** it names the model that wrote it and the different model that checked it

### Group B: Setups

#### Scenario AC-06: Own temporary home per run
- **GIVEN:** two consecutive runs
- **WHEN:** both finish
- **THEN:** each manifest shows a different temporary home folder and neither contains the maintainer's own Claude Code settings

#### Scenario AC-07: Setup C as shipped
- **GIVEN:** setup C
- **WHEN:** the run starts
- **THEN:** the session shows the Atlas tools, the two Atlas hooks and the Scout agent, and the Atlas commands point to the local build

#### Scenario AC-08: Setup B without hooks and Scout
- **GIVEN:** setup B
- **WHEN:** the run starts
- **THEN:** the session shows the Atlas tools and Atlas rules, no Atlas hooks and no Scout agent

#### Scenario AC-09: No subagent in A and B
- **GIVEN:** setup A or setup B
- **WHEN:** the session's available tools are listed
- **THEN:** no subagent tool is available

#### Scenario AC-10: D's routing rule derived from Atlas's rule
- **GIVEN:** setup D
- **WHEN:** its installed rule text is compared with Atlas's routing clause
- **THEN:** they match except for the agent name and the sentences about Atlas tools

#### Scenario AC-22: Edit run reset
- **GIVEN:** an edit run that changed project files
- **WHEN:** the next run starts
- **THEN:** the project is back at the pinned commit with no changes and the Atlas index is still present

### Group C: Guards

#### Scenario AC-11: Project off the pinned commit
- **GIVEN:** the project checkout is at a different commit
- **WHEN:** the suite starts
- **THEN:** the suite stops and names the expected and actual commits

#### Scenario AC-12: Missing or stale index
- **GIVEN:** no Atlas index, or one built at another commit
- **WHEN:** the suite reaches setup B or C
- **THEN:** the suite stops and says the index must be rebuilt at the pinned commit

#### Scenario AC-13: Atlas leaking into setup A
- **GIVEN:** a setup A session that reports Atlas tools
- **WHEN:** the run ends
- **THEN:** the run is marked invalid, left out of totals and listed as invalid in the report

#### Scenario AC-26: Timed-out session
- **GIVEN:** a session that exceeds the run time limit
- **WHEN:** the limit is reached
- **THEN:** the run is recorded as failed with its partial transcript and the next run starts

### Group D: Record and scoring

#### Scenario AC-14: Manifest contents
- **GIVEN:** a finished run
- **WHEN:** its manifest is opened
- **THEN:** it holds the Atlas commit, Claude Code version, resolved model identifiers, project commit, suite version and fingerprints of the installed rules, agent and settings files

#### Scenario AC-15: Diagnostics without delegation
- **GIVEN:** a setup C run on a behavioural task where no subagent was used
- **WHEN:** its record is opened
- **THEN:** it shows whether a subagent was offered, how much text hooks added before the first turn, whether Atlas tools were loaded, and the first five tool calls

#### Scenario AC-16: Coverage and cited-path validity
- **GIVEN:** an answer that names two of three required files and cites one path that does not exist
- **WHEN:** it is scored
- **THEN:** file coverage is two of three and cited-path validity counts the missing path as invalid

#### Scenario AC-17: Wrong routing on a named-file task
- **GIVEN:** a named-file task where the main model started a subagent
- **WHEN:** it is scored
- **THEN:** routing is marked wrong for that run

#### Scenario AC-18: Type check unavailable
- **GIVEN:** an edit run on a machine without the project's type-check toolchain
- **WHEN:** it is scored
- **THEN:** the type check shows as not run, not as passed

#### Scenario AC-19: Cost per model
- **GIVEN:** a setup C run that used the Scout
- **WHEN:** its cost is reported
- **THEN:** cache-neutral and real cost are shown, with input, cache-write, cache-read and output tokens for Sonnet and Haiku separately

### Group E: Report

#### Scenario AC-20: Comparison report
- **GIVEN:** a finished project suite
- **WHEN:** the report is generated
- **THEN:** it lists every run and per-setup totals for score, cache-neutral cost, real cost, turns and wall time, and labels differences from single runs as directional

#### Scenario AC-21: Unexpected routing explained
- **GIVEN:** a run whose routing did not match its category
- **WHEN:** the report is generated
- **THEN:** that run's diagnostics appear next to its result

#### Scenario AC-23: Rerun keeps results
- **GIVEN:** a suite version with finished runs
- **WHEN:** the suite is started again without asking for a rerun
- **THEN:** finished runs are skipped and their results are unchanged

### Group F: Init rules

#### Scenario AC-24: Rules without Scout
- **GIVEN:** a fresh home folder
- **WHEN:** `faber-atlas init --no-scout` runs
- **THEN:** the Atlas rules block in Claude Code's instruction file does not tell the model to delegate to the Scout

#### Scenario AC-25: Default rules keep Scout
- **GIVEN:** a fresh home folder
- **WHEN:** `faber-atlas init` runs with defaults
- **THEN:** the Atlas rules block tells the model to delegate multi-file exploration to the Scout
