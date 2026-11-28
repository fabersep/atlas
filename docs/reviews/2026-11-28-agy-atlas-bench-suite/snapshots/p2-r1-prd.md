---
id: feature.bench-suite.prd
type: prd
feature: bench-suite
status: draft
last_updated: 2026-11-28
---

# Benchmark Suite v1 (Claude Code) — Product Requirements Document (PRD)

> **Purpose:** Defines a fixed, versioned, repeatable benchmark that measures what Atlas changes for a Claude Code user, so every later Atlas change can be rerun against the same projects and tasks and compared (**WHAT** and **WHY**). Verification scenarios live in `acceptance_criteria.md`. Design record: `docs/reviews/2026-11-28-agy-atlas-bench-suite/decisions.md`.

---

## 1. Capability Scope Matrix

| Capability | Target Release | Priority | Primary User / Caller | Status |
| :--- | :--- | :--- | :--- | :--- |
| **Versioned suite: pinned projects, categorized tasks, answer keys** | `v0.2` | `P0 (Must Have)` | Atlas maintainer | `Planned` |
| **Four-arm runner in isolated, installed-as-shipped setups** | `v0.2` | `P0 (Must Have)` | Atlas maintainer | `Planned` |
| **Full run record and routing diagnostics** | `v0.2` | `P0 (Must Have)` | Atlas maintainer | `Planned` |
| **Deterministic scoring and comparison report** | `v0.2` | `P0 (Must Have)` | Atlas maintainer | `Planned` |
| **Rules text without Scout when Scout is not installed** | `v0.2` | `P0 (Must Have)` | Claude Code user running `faber-atlas init --no-scout` | `Planned` |

---

## 2. Problem Statement & Value

### 2.1 Problem
Earlier benchmarks were written per study: task sets changed, arms changed, correctness was checked by hand on a single task, the routing text in the runner drifted from what `faber-atlas init` installs, and runs kept only final totals. When the Scout was never used (0 of 8 runs), nothing recorded why. Results from different studies cannot be compared, and testing on the latest commit of a project would let upstream changes masquerade as Atlas changes.

### 2.2 Expected Outcome
A maintainer runs one command per project and gets a scored, comparable report for four setups, from the same pinned project commit and the same tasks every time. The report shows which setup answered correctly, at what cost and speed, and, for every run, whether the Scout was used and the evidence for why not.

---

## 3. Explicit Non-Goals

- **NG-01:** No forced delegation in prompts; routing is left to the model as for a real user.
- **NG-02:** No LLM judge in v1; scoring is deterministic.
- **NG-03:** No Antigravity or other engines in v1 (Claude Code only).
- **NG-04:** No Python or Java projects in v1; they are added later as minor suite versions.
- **NG-05:** No default repetitions beyond one per task and setup; repeats are run on demand.
- **NG-06:** The benchmark never uses the maintainer's own Claude Code configuration.

---

## 4. Functional Requirements

### FR-01: Versioned suite definition
- The suite has a version `<major>.<minor>`. The major part changes whenever an existing task, answer key, project commit or setup definition changes; the minor part changes when a project is added.
- Each project entry names a public repository, an exact commit, the language, and the folder to scan.
- v1 holds one TypeScript project; a Flutter/Dart project is added after the first project's results are reviewed.

### FR-02: Task categories
- Every task belongs to exactly one category: (a) question about a named file or symbol, (b) behavioural "what happens when" question with unknown entry points, (c) impact of changing a named symbol, (d) small edit, (e) vague bug report.
- Each project has two tasks per category (ten tasks).
- Each category states its expected routing: delegation expected for (b) and (e); no delegation for (a) and (d); for (c) a direct impact lookup or delegation both count as correct.

### FR-03: Answer keys
- Every task has an answer key committed before any setup runs on that project: required file paths, required symbol names, required facts as patterns, and, for edits, the files that must change.
- Keys are written from the pinned source without Atlas and checked by a second, different model.
- The runner refuses to run a task that has no key.

### FR-04: Four setups, installed as shipped
- All setups use the main model Sonnet at low effort, one fresh session per run.
- **A:** no Atlas, no subagent. **D:** an exploration subagent on Haiku at low effort with plain search and read tools, and a routing rule derived from Atlas's own rule text. **B:** Atlas tools installed by `faber-atlas init` without hooks and without Scout. **C:** everything `faber-atlas init` installs by default (tools, hooks, Scout on Haiku at low effort).
- Every run uses its own temporary home folder, so no setup sees the maintainer's configuration and no setup leaks into another.
- Setups B and C use the local Atlas build, not the published package.
- Subagents are unavailable in A and B.

### FR-05: Setup guards
- Before a task runs, the runner checks the project is at the pinned commit with no local changes, and that Atlas's index exists and was built at that commit.
- If a session reports Atlas tools missing in B or C, or present in A or D, the run is marked invalid and not scored.

### FR-06: Run record
- Each run keeps the full event transcript and a manifest: Atlas commit, Claude Code version, resolved model identifiers, project commit, suite version, and fingerprints of the installed rules, agent and settings files.
- Each run records routing diagnostics: whether a subagent was offered and used, how much text hooks added before the first turn, whether Atlas tools were loaded, and the first five tool calls.

### FR-07: Scoring
- Each run gets: key coverage (required paths, symbols and facts found), cited-path validity (share of cited paths that exist in the pinned project), routing correctness for its category, and for edits whether the project's type check passes after the change.
- Cost is reported as cache-neutral cost (primary) and real cost, with input, cache-write, cache-read and output tokens per model.

### FR-08: Comparison report
- A report per project and suite version lists every run and per-setup totals for score, cache-neutral cost, real cost, turns and wall time.
- Differences from single runs are labelled directional.
- Runs whose routing was not as expected list their diagnostics next to the result.

### FR-09: Init without Scout writes matching rules
- `faber-atlas init --no-scout` writes Atlas's rules block without the sentence that sends work to the Scout; the default `init` keeps it.

---

## 5. Primary User / Execution Flow

```mermaid
flowchart TD
    A["Maintainer runs the suite for a project"] --> B{"Pinned commit, clean tree, index, keys present?"}
    B -->|No| C["Stop with the failing check named"]
    B -->|Yes| D["For each task and setup: fresh temporary home, install setup"]
    D --> E{"Setup guard passes?"}
    E -->|No| F["Run marked invalid"]
    E -->|Yes| G["Run one session, keep transcript and manifest"]
    G --> H["Score against the key, record routing diagnostics"]
    H --> I["Per-project comparison report"]
```

---

## 6. Edge Cases & Failure Modes

| Condition | Expected System Response |
| :--- | :--- |
| **Task without an answer key** | Task is refused before any session starts. |
| **Project not at the pinned commit or with local changes** | Suite stops and names the mismatch. |
| **Atlas index missing or built at another commit** | Suite stops before setups B and C. |
| **Atlas tools missing in B/C or present in A/D** | Run marked invalid, excluded from totals, listed in the report. |
| **Session times out or returns unreadable output** | Run marked failed with its partial transcript; the suite continues. |
| **Edit run leaves the project changed** | Project is reset to the pinned commit before the next run; the index is kept. |
| **Rerun of a finished suite version** | Finished runs are skipped unless a rerun is asked for; results are not overwritten. |
| **Type-check toolchain unavailable** | Edit runs report the type check as not run, never as passed. |

---

## 7. Open Questions & Dependencies

| ID | Question / Dependency | Impact | Status |
| :--- | :--- | :--- | :--- |
| **OQ-01** | TypeScript project for v1: a held-out repository, keeping Outline at `227f85c` as a development set (recommended), or Outline itself. | Scope / validity | `Open (owner)` |
| **OQ-02** | Flutter project for the next minor version: Immich `mobile/` or LocalSend. | Scope | `Open (owner)` |
| **DEP-01** | Home server needs Node, the project's type-check toolchain and an authenticated Claude Code CLI. | Runs | `Open (author)` |
