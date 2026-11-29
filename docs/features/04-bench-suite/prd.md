---
id: feature.bench-suite.prd
type: prd
feature: bench-suite
status: in_review
last_updated: 2026-11-29
---

# Benchmark Suite v1 — Product Requirements Document (PRD)

> **Purpose:** Defines a fixed, versioned, repeatable benchmark that measures what Atlas changes for a coding-agent user (Claude Code or Antigravity), so every later Atlas change can be rerun against the same projects and tasks and compared (**WHAT** and **WHY**). Verification scenarios live in `acceptance_criteria.md`.
>
> The benchmark harness is a maintainer-only tool kept in the repository's benchmark folder, outside the published package. It calls the configured agent CLI (`claude` or `agy`) and keeps transcripts by design; it does not change Atlas's own runtime guarantees (no network, no model calls, no logged paths or symbols).

---

## 1. Capability Scope Matrix

| Capability | Target Release | Priority | Primary User / Caller | Status |
| :--- | :--- | :--- | :--- | :--- |
| **Versioned suite: pinned projects, categorized tasks, answer keys** | `v0.2` | `P0 (Must Have)` | Atlas maintainer | `Planned` |
| **Four setups in isolated, installed-as-shipped homes** | `v0.2` | `P0 (Must Have)` | Atlas maintainer | `Planned` |
| **Full run record and routing diagnostics** | `v0.2` | `P0 (Must Have)` | Atlas maintainer | `Planned` |
| **Deterministic scoring and comparison report** | `v0.2` | `P0 (Must Have)` | Atlas maintainer | `Planned` |
| **Rules text without Scout when Scout is not installed** | `v0.2` | `P0 (Must Have)` | Claude Code user running `faber-atlas init --no-scout` | `Planned` |

---

## 2. Problem Statement & Value

### 2.1 Problem
Earlier benchmarks were written per study: task sets changed, setups changed, correctness was checked by hand on a single task, the routing text in the runner drifted from what `faber-atlas init` installs, and runs kept only final totals. When the Scout was never used (0 of 8 runs), nothing recorded why. Results from different studies cannot be compared, and testing on the latest commit of a project would let upstream changes masquerade as Atlas changes.

### 2.2 Expected Outcome
A maintainer runs one command per project and gets a scored, comparable report for four setups, from the same pinned project commit and the same tasks every time. The report shows which setup answered correctly, at what cost and speed, and, for every run, whether the Scout was used and the evidence for why not.

---

## 3. Explicit Non-Goals

- **NG-01:** No forced delegation in prompts; routing is left to the model as for a real user.
- **NG-02:** No model-based judge in v1; scoring is deterministic.
- **NG-03:** No cross-engine mixing in a single report; each engine profile (`claude-code`, `antigravity`) writes to its own results directory and report.
- **NG-04:** No Python or Java projects in v1; they are added later as minor suite versions.
- **NG-05:** No default repetitions beyond one per task and setup; repeats are run on demand.
- **NG-06:** The benchmark never uses the maintainer's own agent configuration (rules, hooks, MCP servers or plugins).
- **NG-07:** Earlier benchmark results stay unchanged as history and are never compared with suite results.
- **NG-08:** No fifth setup separating hooks from the Scout; the difference between setups C and B measures hooks and Scout together.
- **NG-09:** No forced pauses between runs to defeat prompt caching; cache-neutral cost handles cache effects.
- **NG-10:** No single combined score; each metric is reported in its own column.

---

## 4. Functional Requirements

### FR-01: Versioned suite definition
- The suite has a version `<major>.<minor>`. The major part changes whenever an existing task, answer key, project commit or setup definition changes; the minor part changes when a project is added.
- Each project entry names a public repository, an exact commit, the language, and the folder to scan.
- The suite defines named engine profiles (`claude-code`, `antigravity`), each naming its CLI engine, `main` model (and effort), `subagent` model (and optional effort), and optional per-model token prices for cost figures.
- v1 holds one TypeScript project; a Flutter/Dart project is added after the first project's results are reviewed.

### FR-02: Task categories
- Every task belongs to exactly one category: (a) question about a named file or symbol, (b) behavioural "what happens when" question with unknown entry points, (c) impact of changing a named symbol, (d) small edit, (e) vague bug report.
- Each project has two tasks per category (ten tasks).
- Each category states its expected routing: delegation expected for (b) and (e); no delegation for (a) and (d); for (c) a direct impact lookup or delegation both count as correct.

### FR-03: Answer keys
- Every task has an answer key committed before any setup runs on that project: required file paths, required symbol names, required facts as patterns, and, for edits, the files that must change.
- Keys are written from the pinned source without Atlas and checked by a second, different model; the key names both.
- The runner refuses to run a task that has no key.

### FR-04: Four setups, installed as shipped
- All setups use the active engine profile's **main model** (at its configured effort), one fresh session per run.
- **A:** no Atlas, no subagent. **D:** an exploration subagent on the profile's **subagent model** (at its configured effort, when supported by the engine) with plain search and read tools, and a routing rule derived from Atlas's own rule text. **B:** Atlas as installed by `faber-atlas init --engine <engine> --no-hooks --no-scout`. **C:** everything `faber-atlas init --engine <engine>` installs by default (tools, rules, hooks, Scout on the profile's **subagent model**).
- Every run uses its own temporary home folder, so no setup sees the maintainer's configuration and no setup leaks into another.
- Setups B and C are installed by running `faber-atlas init --engine <engine>` from the local build; the only change the runner makes afterwards is pointing the installed commands at the local build instead of the published package.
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
- Differences from single runs are labelled directional.
- Runs whose routing did not match their category show their diagnostics next to the result.
- Invalid and failed runs are listed but left out of totals.
- When the suite is started again, finished valid runs are skipped and kept unchanged; failed and invalid runs are run again.

### FR-09: Init without Scout writes matching rules
- `faber-atlas init --no-scout` writes Atlas's rules block without the sentence that sends work to the Scout; the default `init` keeps it.

---

## 5. Primary User / Execution Flow

```mermaid
flowchart TD
    A["Maintainer runs the suite for a project"] --> B{"Pinned commit, clean tree, index, keys, fingerprints OK?"}
    B -->|No| C["Stop before any session, naming the failing check"]
    B -->|Yes| D["For each task and setup: fresh temporary home, install setup"]
    D --> E{"Session start: Atlas present exactly where expected?"}
    E -->|No| F["Stop session, run marked invalid"]
    E -->|Yes| G["Run one session, keep transcript and manifest"]
    G --> H["Score against the key, record routing diagnostics, reset project"]
    H --> I["Per-project comparison report"]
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
| **Rerun of a suite version** | Finished valid runs skipped and unchanged. |
| **Type-check toolchain unavailable** | Edit runs report the type check as not run, never as passed. |

---

## 7. Open Questions & Dependencies

| ID | Question / Dependency | Impact | Status |
| :--- | :--- | :--- | :--- |
| **OQ-01** | TypeScript project for v1: a held-out repository, keeping Outline at `227f85c` as a development set (recommended), or Outline itself. | Scope / validity | `Open (owner)` |
| **OQ-02** | Flutter project for the next minor version: Immich `mobile/` or LocalSend. | Scope | `Resolved (owner, 2026-11-29): Immich mobile/ at v3.4.2, suite 1.1` |
| **DEP-01** | Home server needs Node, the project's type-check toolchain and an authenticated Claude Code CLI. | Runs | `Open (author)` |
