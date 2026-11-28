### Findings

**F-12 [MAJOR] [OPEN]**
- **Claim:** Setup-guard behavior contradicts D-4's fail-fast requirement and omits B/C coverage in BDD.
- **Evidence:** [decisions.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/reviews/2026-11-28-agy-atlas-bench-suite/decisions.md#L8) (D-4) requires: `"Fail fast when the session's init event shows Atlas missing in B/C or present in A/D."` [prd.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/prd.md#L74) (FR-05) drops fail-fast, and [acceptance_criteria.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/acceptance_criteria.md#L129-L132) (AC-13) waits until `WHEN: the run ends` (and only tests A, not Atlas missing in B/C).
- **Proposed change:** Specify immediate abort on the session init event in FR-05 and Section 6; update AC-13 to verify early abort on init and add a scenario for Atlas missing in B/C.

**F-13 [MAJOR] [OPEN]**
- **Claim:** Atlas index check timing contradicts itself across PRD and BDD.
- **Evidence:** [prd.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/prd.md#L73) (FR-05) and the flowchart ([prd.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/prd.md#L98)) check the index before any task runs (matching D-6's pre-run check), whereas [prd.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/prd.md#L116) and [acceptance_criteria.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/acceptance_criteria.md#L124-L127) (AC-12) stop only `"before setups B and C"` / `"WHEN: the suite reaches setup B or C"`, wasting A and D runs first.
- **Proposed change:** Align Section 6 and AC-12 to stop before any session starts when the index is missing or stale.

**F-14 [MAJOR] [OPEN]**
- **Claim:** Scoring contract is incomplete and ambiguous for edit file checks, aggregate score, and cache-neutral cost.
- **Evidence:** [prd.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/prd.md#L61) (FR-03) requires edit keys to list `"the files that must change"`, but [prd.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/prd.md#L81) (FR-07) never scores changed files. [prd.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/prd.md#L85) (FR-08) and [acceptance_criteria.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/acceptance_criteria.md#L176) (AC-20) total a single `"score"` without defining how FR-07's four metrics combine. [prd.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/prd.md#L82) and [acceptance_criteria.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/acceptance_criteria.md#L169) (AC-19) require `"cache-neutral cost"` without defining the calculation. BDD also lacks scenarios for passing/failing edit typechecks and category (c) routing.
- **Proposed change:** Add edit required-file scoring, the score aggregation rule (or separate report columns), and the plain-language cache-neutral cost definition to FR-07/FR-08; add ACs for edit scoring/typecheck and category (c) routing.

**F-15 [MAJOR] [OPEN]**
- **Claim:** Major-version drift enforcement in AC-02 is absent from the PRD.
- **Evidence:** [acceptance_criteria.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/acceptance_criteria.md#L65-L68) (AC-02) requires the runner to reject a changed task under an unchanged major version against recorded results, but [prd.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/prd.md#L51) (FR-01) and Section 6 never require automated drift detection or cover keys, commits, and setup definitions (D-11).
- **Proposed change:** Add automated drift detection to FR-01/FR-05 and Section 6 covering all four major-version triggers in D-11.

**F-16 [MAJOR] [OPEN]**
- **Claim:** Key D-4 isolation constraints are missing from FR-04.
- **Evidence:** [decisions.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/reviews/2026-11-28-agy-atlas-bench-suite/decisions.md#L8) (D-4) requires running `init` as-shipped for B/C while rewriting *only* the published package invocation to the local build, and blocking external MCP servers in A/D. [prd.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/prd.md#L69) states only `"Setups B and C use the local Atlas build"`, leaving room for hand-edited configs and omitting A/D MCP isolation.
- **Proposed change:** State both constraints in FR-04 in plain product terms and reflect them in Group B scenarios.

**F-17 [MINOR] [OPEN]**
- **Claim:** Manifest schema disagrees between AC-06 and FR-06/AC-14, and normal-run transcript saving has no AC.
- **Evidence:** [acceptance_criteria.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/acceptance_criteria.md#L90) (AC-06) asserts `"each manifest shows a different temporary home folder"`, which is missing from [prd.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/prd.md#L77) (FR-06) and [acceptance_criteria.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/acceptance_criteria.md#L144) (AC-14). Full transcript persistence (D-5, FR-06) is only tested on timeout (AC-26).
- **Proposed change:** Include the temporary home path in FR-06/AC-14 (or test isolation without it), and add an AC for full transcript persistence on completed runs.

**F-18 [MINOR] [OPEN]**
- **Claim:** Several agreed boundaries and units from D-1, D-3, D-8, and D-9 are dropped.
- **Evidence:** [decisions.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/reviews/2026-11-28-agy-atlas-bench-suite/decisions.md#L5-L13): D-1 (prior benchmark results remain untouched as history, never compared), D-3 (no 5th arm; C−B measures hooks + Scout together), D-8 (no forced waits between runs), and D-9 (hook text measured in **tokens**) are missing or imprecise in [prd.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/prd.md#L37-L45) and [prd.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/prd.md#L78) (`"how much text"`).
- **Proposed change:** Add D-1, D-3, and D-8 to Section 3/FR-08, and specify tokens in FR-06 and AC-15.

**F-19 [MINOR] [OPEN]**
- **Claim:** Relationship to `AGENTS.md` Rule 1 (zero network / zero LLM / no paths in logs) is unstated.
- **Evidence:** [AGENTS.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/AGENTS.md#L25) forbids Atlas from network/LLM calls or logging paths/symbols; the benchmark harness necessarily invokes Claude Code and saves full transcripts.
- **Proposed change:** Note in Section 1 or Section 3 that the benchmark harness is a maintainer-only tool outside the shipped `@fabersep/atlas` runtime and does not alter Atlas's runtime guarantees.

**F-20 [MINOR] [OPEN]**
- **Claim:** Non-atomic BDD scenarios, brittle hook count, and ambiguous resume behavior on failed/invalid runs.
- **Evidence:** Per [documentation-rules.md](file:///Users/k/.claude/skills/faber-spec/rules/documentation-rules.md#L38-L40), AC-16 ([acceptance_criteria.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/acceptance_criteria.md#L151-L154)) tests two outcomes (coverage and cited-path validity). AC-07 ([acceptance_criteria.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/acceptance_criteria.md#L95)) hardcodes `"the two Atlas hooks"` (not in PRD). [prd.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/prd.md#L120) and AC-23 ([acceptance_criteria.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/acceptance_criteria.md#L183-L186)) skip `"finished runs"` without stating whether failed/invalid runs are retried or skipped.
- **Proposed change:** Split AC-16; change AC-07 to `"the default Atlas hooks"`; state explicitly whether failed/invalid runs are retried on resume.

## Owner questions
- **OQ-01** and **OQ-02** (TypeScript and Flutter project selection) remain open for the owner. No new owner questions raised.

VERDICT: CONTINUE
