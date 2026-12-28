# FaberSEP Atlas — Feature Specs

Index of product feature specifications (PRD + BDD acceptance criteria).

| # | Feature | Status | PRD | Acceptance Criteria |
| :--- | :--- | :--- | :--- | :--- |
| 01 | Core Atlas (Scanner, Layered Map, Flow/Impact, Health, MCP) | in_review (re-exports, `AC-79` to `AC-82`) | [prd.md](01-core-atlas/prd.md) | [acceptance_criteria.md](01-core-atlas/acceptance_criteria.md) (draft; written from the existing tests) |
| 02 | Multi-Agent Init, Doctor & Privacy-First Stats/Share | in_review (safe setup, `02/AC-26` to `02/AC-31`) | [prd.md](02-init-stats-and-doctor/prd.md) | [acceptance_criteria.md](02-init-stats-and-doctor/acceptance_criteria.md) |
| 03 | Scout Tightening, One-Call `investigate`, Event-Listener Indexing & Claude Code `UserPromptSubmit` Hook | verified | [prd.md](03-scout-investigate-events/prd.md) | [acceptance_criteria.md](03-scout-investigate-events/acceptance_criteria.md) |
| 04 | Benchmarks: what they are for, the three layers (retrieval, tasks, real use), the fixed questions and the rules for running and quoting them | in_review (version 2 approved 2026-12-25) | [prd.md](04-bench-suite/prd.md) | [acceptance_criteria.md](04-bench-suite/acceptance_criteria.md) |
| 05 | Output Hygiene (Quiet Tests Skill, Lossless Log Wrapper & Cheap Log Scout) | in_review (owner approved 2026-12-15; implemented, `test/feature05.test.ts`) | [prd.md](05-output-hygiene/prd.md) | [acceptance_criteria.md](05-output-hygiene/acceptance_criteria.md) |
| 06 | Spec Links (Markdown pack, `search` by ID, spec lines in `investigate`) | verified (`test/feature06.test.ts`) | [prd.md](06-spec-links/prd.md) | [acceptance_criteria.md](06-spec-links/acceptance_criteria.md) |
| 07 | Python Language Pack | in_review (`GAP-01` follows feature 01 re-exports, `test/python.test.ts`) | [prd.md](07-python-pack/prd.md) | [acceptance_criteria.md](07-python-pack/acceptance_criteria.md) |
