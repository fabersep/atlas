---
id: feature.bench-suite.prd
type: prd
feature: bench-suite
status: in_review
last_updated: 2026-12-25
---

# Benchmarks — Product Requirements Document (PRD)

> **Purpose:** The one place that says what Atlas benchmarks are for, which ones exist, how they run and what their results may be used for (**WHAT** and **WHY**). Whoever plans, runs or quotes an Atlas benchmark starts here. Verification scenarios live in [acceptance_criteria.md](acceptance_criteria.md); commands are in [bench/suite/README.md](../../../bench/suite/README.md).
>
> The benchmark tools are for maintainers and stay outside the published package. The task benchmark calls the configured agent CLI (`claude` or `agy`) and keeps transcripts by design; this does not change Atlas's own runtime guarantees (no network, no model calls, no logged paths or symbols).

**In short**

| Layer | Question it answers | Cost | When |
| :--- | :--- | :--- | :--- |
| **1. Retrieval check** (FR-10) | Does Atlas itself find the right files? | No model, about a minute | Every change to search, ranking, a pack or `investigate` |
| **2. Task benchmark** (FR-01 to FR-08) | Does an assistant work better with Atlas than without? | Model sessions | A release that changes what an assistant gets, after layers 1 and 3 |
| **3. Real use** (FR-11) | Does Atlas take part in daily work? | No model | Once a week, and before a benchmark is planned |

The same 20 questions serve layers 1 and 2. A new idea is tested with them first; a new question set needs a reason under FR-12.

---

## 1. Capability Scope Matrix

| Capability | Target Release | Priority | Primary User / Caller | Status |
| :--- | :--- | :--- | :--- | :--- |
| **Versioned suite: pinned projects, categorized tasks, answer keys** | `v0.2` | `P0 (Must Have)` | Atlas maintainer | `Implemented` |
| **Four setups in isolated, installed-as-shipped homes** | `v0.2` | `P0 (Must Have)` | Atlas maintainer | `Implemented` |
| **Results kept per Atlas commit, setup C first** | `v0.3` | `P0 (Must Have)` | Atlas maintainer | `Implemented` |
| **Full run record and routing diagnostics** | `v0.2` | `P0 (Must Have)` | Atlas maintainer | `Implemented` |
| **Deterministic scoring and comparison report** | `v0.2` | `P0 (Must Have)` | Atlas maintainer | `Implemented` |
| **Retrieval check without a model** | `v0.3` | `P0 (Must Have)` | Atlas maintainer | `Implemented` |
| **Real-use check on stored sessions** | `v0.3` | `P1 (Should Have)` | Atlas maintainer | `Implemented` |
| **Rules text without Scout when Scout is not installed** | `v0.2` | `P0 (Must Have)` | Claude Code user running `faber-atlas init --no-scout` | `Implemented` |

---

## 2. Problem Statement & Value

### 2.1 Problem
Earlier benchmarks were written per study: task sets changed, setups changed, correctness was checked by hand on a single task, the routing text in the runner drifted from what `faber-atlas init` installs, and runs kept only final totals. When the Scout was never used (0 of 8 runs), nothing recorded why. After the suite existed, studies outside it went on, and none of them asked whether Atlas's own search finds the right file. Results from different studies cannot be compared, and testing on the latest commit of a project would let upstream changes masquerade as Atlas changes.

### 2.2 What benchmarks are for
1. **Find what to fix.** A result names the layer that fails: the search, the way an assistant uses it, or daily work that never reaches it.
2. **Stop a change that makes Atlas worse.**
3. **Support public claims** with a number, its method and its limits.

They are not for proving that Atlas is good. A result without a gain is published the same way.

### 2.3 Expected Outcome
A maintainer asks a question about Atlas, uses the cheapest layer that answers it and gets a result that can be compared with the earlier ones, because the project commits and the questions are the same every time. The task benchmark reports, for each setup that was run, what it answered correctly, at what cost and speed, and, for every run, whether the Scout was used and the evidence for why not.

### 2.4 Expected Scale
Today and in about a year (assumption): one maintainer with agents, two projects, 20 questions. Layer 1 runs a few times a week, layer 3 weekly over some hundred transcripts, and layer 2 about once per relevant release with 20 to 40 short sessions on the cheapest model.

---

## 3. Explicit Non-Goals

- **NG-01:** No forced delegation in prompts; routing is left to the model as for a real user.
- **NG-02:** No model-based judge in v1; scoring is deterministic.
- **NG-03:** No cross-engine mixing in a single report; each engine profile (`claude-code`, `antigravity`) writes to its own results directory and report.
- **NG-04:** No Python or Java projects in v1; they are added later as minor suite versions.
- **NG-05:** No default repetitions beyond one per task and setup; repeats are run on demand.
- **NG-06:** The benchmark never uses the maintainer's own agent configuration (rules, hooks, MCP servers or plugins).
- **NG-07:** Results from before the suite, or from another major version of it, stay as history (section 8) and are never compared with new ones.
- **NG-08:** No fifth setup separating hooks from the Scout; the difference between setups C and B measures hooks and Scout together.
- **NG-09:** No forced pauses between runs to defeat prompt caching; cache-neutral cost handles cache effects.
- **NG-10:** No single combined score; each metric is reported in its own column.
- **NG-11:** No semantic search. A question that shares no word with the code is the assistant's to translate into search words; the retrieval check reports this case (`plain`) and does not require it to pass.
- **NG-12:** The real-use check reads Claude Code transcripts only. Other engines have no layer 3 until daily work with them makes it worth the upkeep of a second reader.

---

## 4. Functional Requirements

### FR-01: Versioned suite definition
- The suite has a version `<major>.<minor>`. The major part changes whenever a task, answer key, retrieval query, project commit or setup definition is added, changed or removed in an existing project; the minor part changes when a project is added.
- Each project entry names a public repository, an exact commit, the language, and the folder to scan.
- The suite defines named engine profiles (`claude-code`, `antigravity`), each naming its CLI engine, `main` model (and effort), `subagent` model (and optional effort), and optional per-model token prices for cost figures.
- Two projects: n8n (TypeScript) and Immich `mobile/` (Dart).
- The default main model is the cheapest one of the engine at low effort. A stronger model is used only for a claim about that model.

### FR-02: Task categories
- Every task belongs to exactly one category: (a) question about a named file or symbol, (b) behavioural "what happens when" question with unknown entry points, (c) impact of changing a named symbol, (d) small edit, (e) vague bug report.
- Each project has two tasks per category (ten tasks).
- Each category states its expected routing: delegation expected for (b) and (e); no delegation for (a) and (d); for (c) a direct impact lookup or delegation both count as correct.

### FR-03: Answer keys
- Every task has an answer key committed before any setup runs on that project: required file paths, required symbol names, required facts as patterns, and, for edits, the files that must change.
- Keys are written from the pinned source without Atlas and checked by a second, different model; the key names both.
- The runner refuses to run a task that has no key.
- A key asks only for what the question asks for. A path the question names is recorded but not scored. In an impact task the file of a call site is required, the name of the function around it is not.
- A key item that every setup misses is checked against the stored answers before it is counted. Taking an item out needs no second model; adding or changing one does.
- After a key change, stored answers may be scored again to see what the change does. The result is a note, not a new benchmark.

### FR-04: Four setups, installed as shipped
- **A and C are the default comparison.** Without a named setup only C runs; every other setup is asked for by name. B and D run only to explain a difference between them: B shows Atlas's tools without hooks and Scout, D shows a cheap exploration subagent without Atlas.
- All setups use the active engine profile's **main model** (at its configured effort), one fresh session per run.
- **A:** no Atlas, no subagent. **D:** an exploration subagent on the profile's **subagent model** (at its configured effort, when supported by the engine) with plain search and read tools, and a routing rule derived from Atlas's own rule text. **B:** Atlas as installed by `faber-atlas init --engine <engine> --no-hooks --no-scout`. **C:** everything `faber-atlas init --engine <engine>` installs by default (tools, rules, hooks, Scout on the profile's **subagent model**).
- Every run uses its own temporary home folder, so no setup sees the maintainer's configuration and no setup leaks into another.
- Setups B and C are installed by running `faber-atlas init --engine <engine>` from the local build; the only change the runner makes afterwards is pointing the installed commands at the local build instead of the published package.
- The task benchmark is not run on an engine profile whose sessions can run shell commands or reach the web. Today this excludes `antigravity`.
- Setups A and D load no tool servers. Subagents are unavailable in A and B where the engine supports disabling them.
- Between runs the project is reset to the pinned commit; the Atlas index is kept.

### FR-05: Guards
- Before any session starts, the runner checks that the project is at the pinned commit with no local changes, that the Atlas index exists and was built at that commit, and that every task has a key.
- Before any session starts, the runner compares the suite's fingerprints of tasks, keys, project commits and setup definitions with those recorded in existing results of the same major version; on a mismatch it stops and asks for a major version bump.
- When a session starts, the runner reads which tool servers it loaded; if Atlas is missing in B or C, or present in A or D, the session is stopped at once and the run is marked invalid.
- A session that exceeds the run time limit is stopped and marked failed; the suite continues.

### FR-06: Run record
- Each run keeps the full event transcript, whether it finished, failed or was invalid.
- Each run keeps a manifest: Atlas commit, engine and CLI version, configured `main` and `subagent` models, resolved model identifiers, project commit, suite version, the temporary home folder, and fingerprints of the installed rules, agent, hooks and MCP config files.
- Each run records routing diagnostics: whether a subagent was offered and used, how many tokens hooks added before the first turn, whether Atlas tools were loaded, and the first five tool calls.

### FR-07: Scoring
- Key coverage: share of required paths, symbols and facts found in the answer.
- Cited-path validity: share of cited paths that exist in the pinned project.
- Routing correctness: whether delegation matched the task's category.
- Edits: share of the files that must change that were changed, and whether the project's type check passes after the change (passed, failed, or not run when the toolchain is unavailable).
- Tokens and cost: token counts (input, cache-read, cache-write, output, thinking where reported) are recorded for every run. When the active engine profile lists per-model token prices, cache-neutral cost (all input tokens at base input price plus output at output price) and real CLI cost are reported beside them; when prices are not configured, token counts, turns and wall time are reported without dollar figures.

### FR-08: Comparison report and resume
- A report per project and suite version lists every run and, per setup, separate totals for each scoring metric, cache-neutral cost, real cost, turns and wall time.
- Results are kept per Atlas commit. A report holds the runs of one Atlas commit and names it; runs of different commits are never put into one table.
- The report calls every difference directional. Whether it counts as a difference is decided by FR-12.
- Runs whose routing did not match their category show their diagnostics next to the result.
- Invalid and failed runs are listed but left out of totals.
- When the suite is started again at the same Atlas commit, finished valid runs are skipped and kept unchanged; failed and invalid runs are run again. At another Atlas commit every run is new and the earlier results stay as they are.

### FR-09: Init without Scout writes matching rules
- `faber-atlas init --no-scout` writes Atlas's rules block without the sentence that sends work to the Scout; the default `init` keeps it.

### FR-10: Retrieval check (layer 1)
- For every task it asks Atlas's `search` and `investigate` directly and compares the files found with the files of the answer key. No model, no session, nothing written to the project.
- Three forms of the same question: `short` (what an assistant types), `prompt` (the whole question) and `plain` (a user who knows no code names; only for categories b and e).
- It reports per form: queries with a key file among the first five files, the mean reciprocal rank of the first key file, key files found, and answers of `investigate` that hold a key file.
- A kept index is deleted by hand after a change to a language pack or the scanner.
- **Ranking is tuned on n8n only.** Immich is measured after the tuning is finished and answers only "pass" or "fail". After a fail the change is dropped or worked on with n8n again; it is never adjusted to single Immich questions.
- **A change is accepted** when both of these hold in both projects, compared with the last recorded result:
  1. no measure falls for `short` and `prompt` taken together;
  2. `short`, the form an assistant really types, has at most one query fewer with a key file among the first five than the best recorded result of the same suite major version, so that small losses do not add up.
- `plain` is reported and does not decide (NG-11). Every query of `short` or `prompt` that loses its key file or drops out of the first five is named in the pull request.
- The accepted result is recorded in [bench/results/retrieval.md](../../../bench/results/retrieval.md) with the Atlas version and the suite version.

### FR-11: Real-use check (layer 3)
- It reads the Claude Code transcripts stored on the maintainer's computer and prints counts only: searches, searches that got Atlas matches, calls of Atlas tools or the Scout, **sessions with a code search or an Atlas call and how many of them Atlas took part in** (it added matches or was called), and the share of tool output by kind (code search, code reading, documents, tests and builds).
- It never prints a prompt, path, name or command, and its results stay private unless the maintainer publishes them.
- The sessions are counted for all projects and for the projects that have an Atlas index, because the two have different fixes: setting Atlas up, or making an installed Atlas useful.
- When Atlas takes part in less than half of the sessions of projects with an index, that is worked on before any task benchmark: a benchmark of a use that does not happen says nothing to a user.

### FR-12: Rules for running, changing and quoting
- **Before a run**, write down the question, the layer that answers it and the result that would prove the expectation wrong. The lowest layer that can answer is used.
- **Step by step:** first setup C once, read it and fix what is wrong with Atlas; then A once. A run is repeated only when the result is unclear and the answer matters.
- **What counts as a difference:** at least 10% in cost, tokens or time, or at least two key items, in the same direction in both projects or in two runs of one. Anything smaller or seen once is called directional. (Two runs of the same setup on n8n differed by 1% in cost, 6% in time and one key item.)
- **Questions stay fixed.** A task is added or replaced only when a kind of question that real use shows is missing, never to make a result better or because one result is surprising. It is a new major version.
- **A published number** names the Atlas version, date, model, method, sample size and at least one limit. Cost, time and correctness are given together. A number from a closed study (section 8) stays public only with its date and the limit that closed the study.
- **Quality has little room in this suite:** a strong model alone already gives most of the key. Equal correctness is therefore reported as "no loss", not as proof of quality.

---

## 5. Primary User / Execution Flow

```mermaid
flowchart TD
    A["Atlas change or a question about Atlas"] --> B{"Is the change accepted by layer 1?"}
    B -->|No| C["Fix search or packs"] --> B
    B -->|Yes| D{"Does Atlas take part in half of the real sessions? Layer 3"}
    D -->|No| E["Fix hooks, rules or setup"] --> D
    D -->|Yes| F{"Did the release change what an assistant gets?"}
    F -->|No| G["Done, no model run"]
    F -->|Yes| H["Layer 2: setup C once"]
    H --> I{"Something wrong with Atlas?"}
    I -->|Yes| C
    I -->|No| J["Setup A once, compare, publish with limits"]
```

---

## 6. Edge Cases & Failure Modes

| Condition | Expected System Response |
| :--- | :--- |
| **Task without an answer key** | Suite stops before any session and names the task. |
| **Project not at the pinned commit or with local changes** | Suite stops before any session and names the mismatch. |
| **Atlas index missing or built at another commit** | Suite stops before any session. |
| **Task, key, commit or setup changed under an existing major version** | Suite stops before any session and asks for a major version bump. |
| **Atlas tools missing in B/C or present in A/D** | Session stopped at start; run marked invalid, left out of totals, listed in the report, retried on the next start. |
| **Session times out or returns unreadable output** | Run marked failed with its partial transcript; the suite continues; retried on the next start. |
| **Edit run leaves the project changed** | Project reset to the pinned commit before the next run; the index is kept. |
| **Rerun at the same Atlas commit** | Finished valid runs skipped and unchanged. |
| **Run after Atlas was changed** | Every run is new; the earlier results stay under their own Atlas commit. |
| **Retrieval check on another commit of a project** | It stops and names both commits. |
| **Type-check toolchain unavailable** | Edit runs report the type check as not run, never as passed. |

---

## 7. Decisions & Rejected Alternatives

| Decision | Rejected option(s) | Reason | Link |
| :--- | :--- | :--- | :--- |
| Measure the search on its own, without a model | Only full sessions | Sessions hid that whole questions rarely found the right file, because a strong model finds it by other means | `private` |
| Keep the 20 questions and ask them in three forms | A new set of vague questions | New sets cannot be compared, and the form was what differed | `private` |
| A against C by default | All four setups every time | B and D explain a difference; without one they only cost | `private` |
| Immich passes or fails a change but gives no hints for tuning | Report Immich only, without effect | A gain on n8n that makes the other project worse is not a gain | `private` |
| Setup A runs again for every compared Atlas commit | Reuse the last A result | Models and the agent CLI change under the same name; A runs once, after C is accepted, so it costs little | `private` |

---

## 8. Earlier studies (closed)

| Study | Questions | Why it is closed |
| :--- | :--- | :--- |
| Immich server, Scout phases 1 and 2 | 4 | Main result counted the main model only; one run, checked by hand |
| Claude Code adoption, Immich server | 6 | Loose keyword scoring; also used for the multi-turn figures in `docs/benchmarks.md` |
| Outline, 48 and 28 runs | 4 | Own setups and routing text, different from what `init` installs |
| Suite 1.x, n8n and Immich `mobile/` | 20 | Same questions as 2.0. Its keys required names an answer could leave out: with the 2.0 keys, the difference in correctness on impact questions disappears (12 of 12 in every setup). Most of the cost saving on b and e also appears in D, without Atlas |

---

## 9. Open Questions & Dependencies

| ID | Question / Dependency | Impact | Status |
| :--- | :--- | :--- | :--- |
| **OQ-01** | TypeScript project of the suite | Scope / validity | `Resolved: n8n at n8n@2.49.8` |
| **OQ-03** | The task benchmark turns the shell tool off for safety, while assistants mostly search through it. Allow read-only shell searches? | Validity | `Open` |
| **OQ-02** | Flutter project for the next minor version: Immich `mobile/` or LocalSend. | Scope | `Resolved (owner, 2026-11-29): Immich mobile/ at v3.4.2, suite 1.1` |
| **DEP-01** | The benchmark computer needs Node, the project's type-check toolchain and an authenticated CLI of the engine profile. | Runs | `Open (author)` |

---

## 10. Review & Approval Record

| Date | Kind | Scope | Author model | Reviewer model | Outcome | Ledger |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 2026-11-28 | approval | whole spec, version 1 | — | — | owner | private |
| 2026-12-25 | waiver | whole spec, version 2 (purpose, three layers, FR-10 to FR-12, suite 2.0 keys) | claude-opus-5-6 | — | owner asked for one binding benchmark spec directly; approval is decided at the pull request | private |
| 2026-12-25 | discussion | whole spec | claude-opus-5-6 | gemini-4-neon-high | done | private |
| 2026-12-25 | waiver | FR-04 (engine profiles), FR-08 (repeats), FR-10 (kept index, repeated paths), FR-11 (unreadable transcripts), section 6, AC-42 to AC-46 | claude-opus-5-6 | — | owner cut the reviewed text down to what one maintainer needs; no second review for removals | private |
| 2026-12-25 | approval | whole spec, version 2 | — | — | owner | private |
