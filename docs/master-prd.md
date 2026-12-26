---
id: atlas.master_prd
type: master_prd
status: verified
last_updated: 2026-12-26
---

# FaberSEP Atlas — Master Product Requirements Document (PRD)

> **Purpose:** Defines the overarching vision, target users, core capabilities, end-to-end workflows, scope boundaries, and success criteria for **FaberSEP Atlas** (`@fabersep/atlas`). Low-level technical details live in `docs/architecture.md`.

---

## 1. Executive Summary & Vision

### 1.1 What is FaberSEP Atlas?
FaberSEP Atlas (`@fabersep/atlas`) is an open-source (Apache-2.0), local-only codebase intelligence engine, CLI (`faber-atlas`), and stdio MCP server for AI coding agents. It turns any supported repository into a deterministic, token-budgeted structural map: layered zoom views, declaration briefs, import neighborhoods, downstream execution flows, upstream impact trees, dependency hubs, code health reports, and privacy-first local efficiency stats. Alongside this code discovery, **Output Hygiene** keeps large command output (test runs, builds, CI logs, big query results) out of the agent's context: a deterministic wrapper saves it losslessly on disk and returns a one-line `PASS` or a short content-aware preview.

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

> End-to-end steps, state transitions, and decision ownership live in [docs/flows.md](flows.md).

- **Journey 1 — Setup & First Value (Onboarding):** One global install and setup serves every repository on the machine with backups and clean undo; the first agent query builds the index automatically. See [F-04](flows.md#f-04-set-up-customize-upgrade-or-remove-atlas) and [AI Tool Setup](flows.md#23-ai-tool-setup-automated-tools).
- **Journey 2 — Daily AI Coding Loop (Zero Prompt Overhead):** Developers ask normal coding, impact, and test questions while agents use Atlas structural tools, optional read-only scouts, enrich hooks, and Output Hygiene to keep context small and accurate. See [F-01](flows.md#f-01-ask-how-code-works-find-a-bug-or-look-up-a-spec-id), [F-02](flows.md#f-02-check-what-changing-a-symbol-breaks), and [F-03](flows.md#f-03-run-tests-builds-or-verbose-commands).
- **Journey 3 — Failure Modes, Diagnostics & Recovery:** Syntax errors, unsupported languages, corrupted indexes, unwritable log folders, and broken tool paths degrade safely without corrupting user files or hiding errors; `faber-atlas doctor`, incremental rescans, and `init --undo` handle recovery. See [States](flows.md#2-states) and the recovery notes in [docs/flows.md](flows.md).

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

- **NG-01 (No Embeddings or Vector Store):** Fuzzy semantic search belongs to dedicated search tools; Atlas provides deterministic structural graphs.
- **NG-02 (No LLM Inference):** Atlas never calls external or local LLM APIs during scanning or querying.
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
