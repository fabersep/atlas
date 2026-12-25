---
id: feature.bench-suite.acceptance_criteria
type: acceptance_criteria
feature: bench-suite
status: in_review
last_updated: 2026-12-25
---

# Benchmarks — Acceptance Criteria (BDD)

> **Purpose:** Defines the testable behavioural contract for the benchmarks using atomic **GIVEN / WHEN / THEN** scenarios.

---

## 1. Scenario Coverage & Traceability Matrix

| Scenario ID | Requirement | Group | Summary | Status |
| :--- | :--- | :--- | :--- | :--- |
| `AC-01` | `FR-01` | Happy Path | Suite file pins a project and records prices | `Pending` |
| `AC-02` | `FR-05` | Validation | Changed task under the same major version stops the suite | `Passing` (`bench/suite/test_suite.py`) |
| `AC-03` | `FR-02` | Happy Path | Ten tasks, two per category, each with expected routing | `Pending` |
| `AC-04` | `FR-03` | Validation | Task without a key stops the suite | `Passing` (`bench/suite/test_suite.py`) |
| `AC-05` | `FR-03` | Happy Path | Key names its author and checker models | `Pending` |
| `AC-06` | `FR-04` | Happy Path | Each run uses its own temporary home | `Pending` |
| `AC-07` | `FR-04` | Happy Path | Setup C has what default init installs, pointed at the local build | `Pending` |
| `AC-08` | `FR-04` | Happy Path | Setup B has Atlas tools and rules, no hooks, no Scout | `Pending` |
| `AC-09` | `FR-04` | Happy Path | Setups A and B cannot start a subagent | `Passing` (`bench/suite/test_suite.py`) |
| `AC-10` | `FR-04` | Happy Path | Setup D's routing rule matches Atlas's rule clause | `Pending` |
| `AC-11` | `FR-05` | Validation | Project off the pinned commit stops the suite | `Passing` (`bench/suite/test_suite.py`) |
| `AC-12` | `FR-05` | Validation | Missing or stale index stops the suite before any session | `Passing` (`bench/suite/test_suite.py`) |
| `AC-13` | `FR-05` | Validation | Atlas in setup A stops the session at start | `Passing` (`bench/suite/test_suite.py`) |
| `AC-14` | `FR-06` | Happy Path | Manifest holds versions, commits, home and fingerprints | `Pending` |
| `AC-15` | `FR-06` | Happy Path | Routing diagnostics recorded for a run without delegation | `Passing` (`bench/suite/test_suite.py`) |
| `AC-16` | `FR-07` | Happy Path | Key coverage scored | `Passing` (`bench/suite/test_suite.py`) |
| `AC-17` | `FR-07` | Happy Path | Delegation on a named-file task scores routing as wrong | `Passing` (`bench/suite/test_suite.py`) |
| `AC-18` | `FR-07` | Edge Case | Edit with no toolchain reports type check as not run | `Passing` (`bench/suite/test_suite.py`) |
| `AC-19` | `FR-07` | Happy Path | Real cost reported with tokens per model | `Passing` (`bench/suite/test_suite.py`) |
| `AC-20` | `FR-08` | Happy Path | Report lists runs and per-setup totals, labelled directional | `Pending` |
| `AC-21` | `FR-08` | Edge Case | Unexpected routing shows diagnostics next to the result | `Pending` |
| `AC-22` | `FR-04` | Edge Case | Edit run is reset and the index kept before the next run | `Pending` |
| `AC-23` | `FR-08` | Edge Case | Rerun skips finished valid runs and keeps their results | `Pending` |
| `AC-24` | `FR-09` | Happy Path | `init --no-scout` rules omit the Scout sentence | `Pending` |
| `AC-25` | `FR-09` | Happy Path | Default `init` rules keep the Scout sentence | `Pending` |
| `AC-26` | `FR-05` | Error Handling | Timed-out session is recorded as failed and the suite continues | `Pending` |
| `AC-27` | `FR-05` | Validation | Atlas missing in setup B stops the session at start | `Passing` (`bench/suite/test_suite.py`) |
| `AC-28` | `FR-07` | Happy Path | Cited-path validity scored | `Passing` (`bench/suite/test_suite.py`) |
| `AC-29` | `FR-06` | Happy Path | Completed run keeps its full transcript | `Pending` |
| `AC-30` | `FR-07` | Happy Path | Edit changed-file coverage scored | `Passing` (`bench/suite/test_suite.py`) |
| `AC-31` | `FR-07` | Error Handling | Failing type check after an edit is recorded as failed | `Passing` (`bench/suite/test_suite.py`) |
| `AC-32` | `FR-07` | Happy Path | Direct impact lookup on a category (c) task scores routing as correct | `Passing` (`bench/suite/test_suite.py`) |
| `AC-33` | `FR-08` | Edge Case | Failed or invalid run is run again on the next start | `Pending` |
| `AC-34` | `FR-07` | Happy Path | Cache-neutral cost uses base input price for all input tokens | `Passing` (`bench/suite/test_suite.py`) |
| `AC-35` | `FR-04` | Happy Path | Setups A and D load no tool servers | `Passing` (`bench/suite/test_suite.py`) |
| `AC-36` | `FR-03` | Edge Case | A path named by the question is not scored | `Verified` (`bench/suite/test_suite.py`) |
| `AC-37` | `FR-10` | Happy Path | Retrieval scores the place and number of key files | `Verified` (`test/bench.test.ts`) |
| `AC-38` | `FR-10` | Validation | Every task has its fixed query forms | `Verified` (`test/bench.test.ts`) |
| `AC-39` | `FR-10` | Validation | Retrieval stops on a project at another commit | `Verified` (`test/bench.test.ts`) |
| `AC-40` | `FR-11` | Happy Path | Real-use check counts searches, matches and Atlas calls once each | `Verified` (`test/bench.test.ts`) |
| `AC-41` | `FR-11` | Edge Case | Real-use output holds no prompt, path or command | `Verified` (`test/bench.test.ts`) |
| `AC-42` | `FR-08` | Happy Path | A changed Atlas starts a new set of results | `Verified` (`bench/suite/test_suite.py`) |
| `AC-43` | `FR-04` | Happy Path | Without a named setup only C runs | `Verified` (`bench/suite/test_suite.py`) |
| `AC-44` | `FR-10` | Validation | Small losses of the short form do not add up | `Pending` |
| `AC-45` | `FR-11` | Happy Path | Real-use check counts the sessions Atlas took part in | `Verified` (`test/bench.test.ts`) |
| `AC-46` | `FR-12` | Edge Case | A small or single difference is called directional | `Pending` |

---

## 2. BDD Authoring Rules

1. **Behavior Over Implementation:** observable runner, report and CLI outcomes only.
2. **Atomic Scenarios:** one outcome per scenario.
3. **Observable Assertions:** concrete files, fields and statuses.

---

## 3. Detailed BDD Scenarios

### Group A: Suite definition

#### Scenario AC-01: Suite file pins a project and records prices
- **GIVEN:** the suite file
- **WHEN:** the maintainer reads it
- **THEN:** it names the suite version, the public repository, an exact commit, the language, the folder to scan, and the per-model token prices of every engine profile that reports cost

#### Scenario AC-03: Ten categorized tasks
- **GIVEN:** a project of the suite
- **WHEN:** its tasks are listed
- **THEN:** there are ten tasks, two in each of the five categories, and each shows its expected routing

#### Scenario AC-05: Key names its models
- **GIVEN:** a committed answer key
- **WHEN:** the maintainer opens it
- **THEN:** it names the model that wrote it and the different model that checked it

### Group B: Setups

#### Scenario AC-06: Own temporary home per run
- **GIVEN:** two consecutive runs
- **WHEN:** both finish
- **THEN:** their manifests show two different temporary home folders, neither of them the maintainer's home

#### Scenario AC-07: Setup C as shipped
- **GIVEN:** setup C
- **WHEN:** the session starts
- **THEN:** it shows the Atlas tools, the default Atlas hooks and the Scout agent, and every installed Atlas command points to the local build

#### Scenario AC-08: Setup B without hooks and Scout
- **GIVEN:** setup B
- **WHEN:** the session starts
- **THEN:** it shows the Atlas tools and Atlas rules, no Atlas hooks and no Scout agent

#### Scenario AC-09: No subagent in A and B
- **GIVEN:** setup A or setup B
- **WHEN:** the session's available tools are listed
- **THEN:** no subagent tool is available

#### Scenario AC-35: No tool servers in A and D
- **GIVEN:** setup A or setup D
- **WHEN:** the session starts
- **THEN:** it reports no tool servers loaded

#### Scenario AC-10: D's routing rule derived from Atlas's rule
- **GIVEN:** setup D
- **WHEN:** its installed rule text is compared with Atlas's routing clause
- **THEN:** they match except for the agent name and the sentences about Atlas tools

#### Scenario AC-22: Edit run reset
- **GIVEN:** an edit run that changed project files
- **WHEN:** the next run starts
- **THEN:** the project is back at the pinned commit with no changes and the Atlas index is still present

### Group C: Guards

#### Scenario AC-04: Task without a key
- **GIVEN:** a task whose answer key is missing
- **WHEN:** the suite starts
- **THEN:** the suite stops before any session and names the task

#### Scenario AC-11: Project off the pinned commit
- **GIVEN:** the project checkout is at a different commit
- **WHEN:** the suite starts
- **THEN:** the suite stops before any session and names the expected and actual commits

#### Scenario AC-12: Missing or stale index
- **GIVEN:** no Atlas index, or one built at another commit
- **WHEN:** the suite starts
- **THEN:** the suite stops before any session and says the index must be rebuilt at the pinned commit

#### Scenario AC-02: Changed task under the same major version
- **GIVEN:** recorded results for a suite version, 1.0 for example, and a task whose prompt has since changed while the version still says 1.0
- **WHEN:** the suite starts
- **THEN:** the suite stops before any session and asks for a major version bump

#### Scenario AC-13: Atlas leaking into setup A
- **GIVEN:** a setup A session that reports Atlas tools when it starts
- **WHEN:** the runner reads the session start
- **THEN:** the session is stopped before the first turn and the run is marked invalid

#### Scenario AC-27: Atlas missing in setup B
- **GIVEN:** a setup B session that reports no Atlas tools when it starts
- **WHEN:** the runner reads the session start
- **THEN:** the session is stopped before the first turn and the run is marked invalid

#### Scenario AC-26: Timed-out session
- **GIVEN:** a session that exceeds the run time limit
- **WHEN:** the limit is reached
- **THEN:** the run is recorded as failed with its partial transcript and the next run starts

### Group D: Record

#### Scenario AC-14: Manifest contents
- **GIVEN:** a finished run
- **WHEN:** its manifest is opened
- **THEN:** it holds the Atlas commit, engine name and CLI version, configured main and subagent models, resolved model identifiers, project commit, suite version, temporary home folder and fingerprints of the installed rules, agent, hooks and MCP config files

#### Scenario AC-29: Full transcript kept
- **GIVEN:** a run that finished normally
- **WHEN:** its record is opened
- **THEN:** the full event transcript of the session is present

#### Scenario AC-15: Diagnostics without delegation
- **GIVEN:** a setup C run on a behavioural task where no subagent was used
- **WHEN:** its record is opened
- **THEN:** it shows whether a subagent was offered, how many tokens hooks added before the first turn, whether Atlas tools were loaded, and the first five tool calls

### Group E: Scoring

#### Scenario AC-16: Key coverage
- **GIVEN:** an answer that names two of three required files
- **WHEN:** it is scored
- **THEN:** file coverage is two of three

#### Scenario AC-28: Cited-path validity
- **GIVEN:** an answer citing four paths, one of which does not exist in the pinned project
- **WHEN:** it is scored
- **THEN:** cited-path validity is three of four

#### Scenario AC-17: Wrong routing on a named-file task
- **GIVEN:** a named-file task where the main model started a subagent
- **WHEN:** it is scored
- **THEN:** routing is marked wrong for that run

#### Scenario AC-32: Direct impact lookup on a category (c) task
- **GIVEN:** an impact task where the main model used Atlas's impact lookup without a subagent
- **WHEN:** it is scored
- **THEN:** routing is marked correct for that run

#### Scenario AC-30: Edit changed-file coverage
- **GIVEN:** an edit task whose key lists two files that must change, and a run that changed one of them
- **WHEN:** it is scored
- **THEN:** changed-file coverage is one of two

#### Scenario AC-31: Failing type check
- **GIVEN:** an edit run after which the project's type check reports an error
- **WHEN:** it is scored
- **THEN:** the type check is recorded as failed

#### Scenario AC-18: Type check unavailable
- **GIVEN:** an edit run on a machine without the project's type-check toolchain
- **WHEN:** it is scored
- **THEN:** the type check is recorded as not run, not as passed

#### Scenario AC-34: Cache-neutral cost
- **GIVEN:** a run whose input tokens are partly fresh, partly cache writes and partly cache reads
- **WHEN:** its cache-neutral cost is computed
- **THEN:** all of its input tokens are priced at the model's base input price and its output tokens at the output price

#### Scenario AC-19: Real cost and tokens per model
- **GIVEN:** a setup C run that used the Scout
- **WHEN:** its cost and usage are reported
- **THEN:** input, cache-write, cache-read and output tokens are shown for the main model and subagent model separately (or session totals when the engine reports combined usage), with dollar cost whenever the active profile defines per-model prices

### Group F: Report and resume

#### Scenario AC-20: Comparison report
- **GIVEN:** a finished project suite
- **WHEN:** the report is generated
- **THEN:** it lists every run and, per setup, separate totals for each scoring metric, cache-neutral cost, real cost, turns and wall time, labelled directional

#### Scenario AC-21: Unexpected routing explained
- **GIVEN:** a run whose routing did not match its category
- **WHEN:** the report is generated
- **THEN:** that run's diagnostics appear next to its result

#### Scenario AC-23: Rerun keeps finished results
- **GIVEN:** a suite version with finished valid runs
- **WHEN:** the suite is started again
- **THEN:** those runs are skipped and their results are unchanged

#### Scenario AC-33: Failed run retried
- **GIVEN:** a suite version with one failed and one invalid run
- **WHEN:** the suite is started again
- **THEN:** both runs are run again

### Group G: Init rules

#### Scenario AC-24: Rules without Scout
- **GIVEN:** a fresh home folder
- **WHEN:** `faber-atlas init --no-scout` runs
- **THEN:** the Atlas rules block in Claude Code's instruction file does not tell the model to delegate to the Scout

#### Scenario AC-25: Default rules keep Scout
- **GIVEN:** a fresh home folder
- **WHEN:** `faber-atlas init` runs with defaults
- **THEN:** the Atlas rules block tells the model to delegate multi-file exploration to the Scout

### Group H: Retrieval check and real use

#### Scenario AC-36: Path named by the question
- **GIVEN:** a task whose question names the file it is about
- **WHEN:** an answer that does not repeat the path is scored
- **THEN:** the path is not part of its file coverage, and the task still counts as having a key

#### Scenario AC-37: Retrieval scoring
- **GIVEN:** a key with two files and search hits where one of them is in the second distinct file
- **WHEN:** the hits are scored
- **THEN:** the first place is 2, one of two key files is found, and several hits of one file count as one place

#### Scenario AC-38: Fixed query forms
- **GIVEN:** the suite's tasks
- **WHEN:** their retrieval queries are listed
- **THEN:** every task has a `short` form, every task of category b and e also has a `plain` form, and no query belongs to an unknown task

#### Scenario AC-39: Project at another commit
- **GIVEN:** a checkout that is not at the pinned commit
- **WHEN:** the retrieval check starts
- **THEN:** it stops before scanning and names the actual and the expected commit

#### Scenario AC-40: Counts of real use
- **GIVEN:** stored transcripts with a search that got Atlas matches, the same search repeated in a resumed session, a search without matches and one Atlas call
- **WHEN:** the real-use check runs
- **THEN:** it reports two searches, one with matches, and one Atlas call

#### Scenario AC-41: Counts only
- **GIVEN:** the transcripts of `AC-40`
- **WHEN:** the real-use check runs
- **THEN:** its output holds no prompt, path, symbol or command from them

### Group I: Rules of a run

#### Scenario AC-42: New results after Atlas changed
- **GIVEN:** finished setup C runs of one Atlas commit, and a newer Atlas commit
- **WHEN:** the suite is started for setup C at the newer commit
- **THEN:** every task runs again, and the results of the earlier commit are unchanged

#### Scenario AC-43: Setup C first
- **GIVEN:** a project without results
- **WHEN:** the suite is started without naming a setup
- **THEN:** only setup C runs

#### Scenario AC-44: Losses that add up
- **GIVEN:** a best recorded result with 10 of 10 `short` queries in the first five and a last recorded result with 9 of 10
- **WHEN:** a change brings 8 of 10
- **THEN:** it is not accepted

#### Scenario AC-45: Sessions Atlas took part in
- **GIVEN:** three stored sessions with a code search, two of them in a project with an Atlas index, and Atlas matches in one of these two
- **WHEN:** the real-use check runs
- **THEN:** it reports one of three sessions for all projects and one of two for projects with an index

#### Scenario AC-46: Difference too small
- **GIVEN:** one run of setups A and C in each project, with C 4% cheaper in both
- **WHEN:** the result is described in a report or document
- **THEN:** it is called directional, not a gain
