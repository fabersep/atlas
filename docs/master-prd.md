---
id: atlas.master_prd
type: master_prd
status: verified
last_updated: 2026-12-28
---

# FaberSEP Atlas — Master Product Requirements Document (PRD)

> **Purpose:** Defines the overarching vision, target users, core capabilities, end-to-end workflows, scope boundaries, and success criteria for **FaberSEP Atlas** (`@fabersep/atlas`). Low-level technical details live in `docs/architecture.md`.

---

## 1. Executive Summary & Vision

### 1.1 What is FaberSEP Atlas?
FaberSEP Atlas (`@fabersep/atlas`) is an open-source (Apache-2.0) set of local-only tools that keep unneeded reading out of an AI coding agent's context, delivered as one CLI (`faber-atlas`) and a stdio MCP server. It has two tools today. The **code map** turns any supported repository into a deterministic, token-budgeted structural map: layered zoom views, declaration briefs, import neighborhoods, downstream execution flows, upstream impact trees, dependency hubs, code health reports, and privacy-first local efficiency stats. **Output Hygiene** keeps large command output (test runs, builds, CI logs, big query results) out of the agent's context: a deterministic wrapper saves it losslessly on disk and returns a one-line `PASS` or a short content-aware preview.

### 1.2 Core Value Proposition
- **For AI Coding Agents & Developers:** Replaces noisy multi-turn grep loops and full-file reads with deterministic structural queries that cut primary-model token usage and latency while improving edit accuracy.
- **For Engineering Teams & Maintainers:** Provides repeatable architecture health checks (`health`, `health-compare`), instant impact analysis before refactors, and verifiable local performance metrics with zero telemetry.
- **Key Differentiator:** 100% deterministic Tree-sitter parsing (zero embeddings, zero LLM indexing cost, zero network calls) combined with progressive zoom (`--zoom 0|1|2`), cross-boundary execution flow/impact tracing, and millisecond incremental freshness.

---

## 2. Problem Statement & Value Pillars

### 2.1 The Core Problem
AI coding agents waste significant tokens and turns exploring medium-to-large codebases via raw text search and full-file reads. Dumping entire symbol maps bloats prompts and breaks prompt caching, while fuzzy vector search misses exact call chains, interface implementations, and event/job wiring. Meanwhile, developers have no privacy-safe way to measure whether their code-context tooling actually saves tokens locally.

### 2.2 Core Value Pillars
- **Pillar 1 (Progressive Structural Zoom):** Navigate from high-level folder roles (`--zoom 0`, ~200 tokens) to files & top-level declarations (`--zoom 1`) to compact method maps (`--zoom 2`), briefs, and token-budgeted neighborhoods.
- **Pillar 2 (Execution Flow & Impact Awareness):** Trace downstream calls, interface implementations, and async bridges (events, jobs, MediatR) with `flow`, and trace upstream callers and entrypoints with `impact`.
  Rule and scenario IDs in the project's own specs link to code and tests, both ways, only where a document or a test name says so.
- **Pillar 3 (Drop-In Multi-Agent MCP & Auto-Freshness):** One-command `faber-atlas init` wires the stdio MCP server across Claude Code, Antigravity, Cursor, and Claude Desktop; every MCP query incrementally rescans changed files in milliseconds.
- **Pillar 4 (Output Hygiene):** `faber-atlas hygiene run -- <command>` passes small output through, collapses passing check commands to one line, and replaces other large output with a Preview Card while the full redacted output is saved under `.faber-atlas/logs/`; a cheap read-only `atlas-log-scout` diagnoses large failures and an `atlas-quiet-tests` skill quiets runners at the source.
- **Pillar 5 (Privacy-First Local Measurement):** Built-in `doctor`, `stats`, and anonymized `stats --share` let users verify token reduction, scan speed, and MCP usage 100% locally with zero telemetry.

---

## 3. Target Audience & Ecosystem

```mermaid
flowchart LR
    Dev["Developer / Maintainer"] <--> Atlas["FaberSEP Atlas (CLI + MCP)"]
    Agent["AI Coding Agent (Claude Code, Antigravity, Cursor, Claude Desktop, Codex)"] <--> Atlas
    Atlas <--> Repo["Local Git Repository (.faber-atlas/)"]
```

| Persona / Role | Context / Environment | Primary Goal | Key Touchpoints |
| :--- | :--- | :--- | :--- |
| **AI-Assisted Developer** | Works daily in Claude Code, Antigravity, Cursor, or Claude Desktop | Give agents fast, accurate structural context without writing manual prompts | `faber-atlas init`, MCP tools (automatic), `faber-atlas stats`, `faber-atlas doctor` |
| **Tech Lead / Maintainer** | Reviews PRs, onboards to unfamiliar repos, enforces code health | Check refactor blast radius, catch import cycles and oversized functions | `faber-atlas impact`, `faber-atlas flow`, `faber-atlas health-compare` |
| **Language Pack Contributor** | Extends Atlas to a new programming language | Add a self-contained language pack with fixtures and tests | Language pack contract, `CONTRIBUTING.md`, `npm test` |

---

## 4. Core User Journeys

### Journey 1: Setup & First Value (Onboarding)
1. **Install / Run:** Developer runs `npm install -g @fabersep/atlas`, then `faber-atlas init` once per computer.
2. **Apply once:** `init` applies directly (with backups; `--preview` writes nothing) and serves every project from then on; the MCP server finds the project the tool has open.
3. **First Value:** Next agent session automatically has `faber-atlas` MCP tools (`map`, `brief`, `neighborhood`, `flow`, `impact`, `hubs`, `health`) and auto-scans on first query; developer can run `faber-atlas stats` to verify token reduction immediately.

### Journey 2: Daily AI Coding Loop (Zero Prompt Overhead)
1. **Trigger:** Developer asks their AI agent a normal task (bug fix, refactor, feature).
2. **Execution:** Agent (or an optional cheap read-only scout subagent) calls `map` (`zoom=0` then `zoom=1`), `flow`/`impact`, and `brief`/`neighborhood` via MCP; incremental freshness keeps results current after every edit.
3. **Outcome:** Agent locates exact `file:line` targets and callers with fewer tokens, lower latency, and fewer hallucinations.

### Journey 3: Failure Modes, Diagnostics & Recovery
1. **Degraded State:** Syntax error in a source file, unsupported file extension, missing index, or misconfigured `.gitignore`.
2. **Safe Behavior:** Broken files are recorded without aborting the scan; unsupported files are listed honestly without guessing; `faber-atlas doctor` reports clear `PASS / WARN / FAIL` checks.
3. **Recovery:** Re-running `faber-atlas scan` or querying with `--fresh` refreshes the index; `faber-atlas init --undo` cleanly reverts setup changes.

---

## 5. Capability Overview

| Capability | Status | Feature Spec | Summary |
| :--- | :--- | :--- | :--- |
| **Core Scanner, Layered Map, Flow/Impact, Health & MCP** | Implemented | `docs/features/01-core-atlas/prd.md` | Incremental Tree-sitter scan (8 packs), `--zoom 0|1|2`, AST signals, `brief`, `neighborhood`, `flow`, `impact`, `hubs`, `health`, `health-compare`, stdio MCP |
| **Multi-Agent Init, Doctor & Privacy-First Stats/Share** | In Progress | `docs/features/02-init-stats-and-doctor/prd.md` | Preview/apply/undo `init`, read-only `doctor`, local `metrics.jsonl`, `stats`, and anonymized `stats --share` card |
| **Output Hygiene (Wrapper, Log Scout, Quiet Tests)** | Implemented (spec in review) | `docs/features/05-output-hygiene/prd.md` | CLI-only `hygiene run` wrapper with lossless redacted logs, content-aware Preview Cards, `atlas-log-scout`, `atlas-quiet-tests`, opt-in Claude Code hook, `stats` savings and `doctor` checks |
| **Spec Links (Markdown Pack, `search` by ID, Spec Lines in `investigate`)** | Implemented | `docs/features/06-spec-links/prd.md` | IDs that documents declare, linked to the files they name and the tests that name them; only from explicit text, with ambiguous and missing links shown as such |
| **Python Language Pack** | Implemented (spec in review) | `docs/features/07-python-pack/prd.md` | Python declarations, package and relative import resolution, FastAPI/Flask routes, Celery tasks, raised exceptions, flow/impact |

---

## 6. Constraints & Operating Boundaries

- **Runtime / Platform Constraints:** Node.js `>=20`, macOS / Linux / Windows, 100% offline execution.
- **Privacy & Security Guarantees:** Zero telemetry, zero network calls, secret files excluded by default, zero code/paths/symbols/commands in local metrics or shareable cards; Output Hygiene redacts secrets before anything reaches disk, and command execution (`hygiene run`) is CLI-only, never an MCP tool.
- **Packaging / Distribution:** Published to npm as `@fabersep/atlas` (Apache-2.0) and released on GitHub under `fabersep/atlas`.

---

## 7. Explicit Non-Goals (Scope Containment)

A new main tool belongs in Atlas only when it reduces what an agent has to read, runs locally, and calls no model itself. Setup, health and measurement commands support these tools.

- **NG-01 (No Embeddings or Vector Store):** Fuzzy semantic search belongs to dedicated search tools; Atlas provides deterministic structural graphs.
- **NG-02 (No LLM Inference):** Atlas itself never calls an external or local model, in any command or hook. The optional Scouts are instructions that the user's own assistant runs with a model of its provider.
- **NG-03 (No Hosted Telemetry or Cloud Sync):** All artifacts and metrics stay local on the developer's machine; benchmark sharing is strictly manual copy-paste of an anonymized summary.

---

## 8. Success Metrics & Quality Signals

| Metric ID | Objective | Target / Signal | Measurement Method |
| :--- | :--- | :--- | :--- |
| **KPI-01** | Lower total cost of an assistant's work with Atlas | At least 10% lower total cost or tokens of all models than without Atlas, in both benchmark projects, with no loss of correctness | Task benchmark of `docs/features/04-bench-suite/prd.md` (setup C against A) |
| **KPI-02** | Skeleton compression ratio | >=75% token reduction vs raw source on typical repos | `faber-atlas stats` (measured 83% on 848-file real app) |
| **KPI-03** | Incremental rescan speed | <100 ms on unchanged ~800-file repo | `faber-atlas scan` / `stats` (measured 55 ms) |
| **KPI-04** | Determinism & schema integrity | 100% passing unit, golden, and schema tests | `npm test` in CI |

---

## 9. Context Gaps, Assumptions & Open Questions

- **GAP-01:** Go and Rust language packs are deferred. Seven packs exist: `typescript`, `dart`, `csharp`, `python`, `msbuild`, `json`, `yaml`.
- **GAP-02:** Codex keeps its MCP servers in TOML, which `init` cannot edit safely without a parser; it prints the exact `codex mcp add` command and TOML entry instead (`02/AC-34`).
