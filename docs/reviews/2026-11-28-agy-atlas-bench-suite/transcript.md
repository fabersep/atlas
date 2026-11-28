# p1-r1: author -> reviewer

# Round 1 — Atlas Claude Code benchmark suite v1

## Role
You are the second reviewer in a design discussion. Find what is wrong, missing, or unclear; do not agree to be polite. Read files from disk; do not edit files, run commands, or use subagents, workflows, schedules, or web search.

## Goal
Atlas (`@fabersep/atlas`, a local code-map + MCP server + Haiku "Scout" subagent for Claude Code) has been benchmarked ad hoc: task sets were written per study, arms changed between studies, correctness was checked by hand on one task ("4/4 processors"), and the rules text in the runner drifted from what `faber-atlas init` really installs. We want a **fixed, versioned benchmark suite** we can rerun after every Atlas change and compare against earlier results, so that only Atlas changes between runs.

## Decided so far
1. Start over: earlier results (`bench/results/*`) stay as history but are not compared with the new suite.
2. Projects are well-known open-source repos pinned to an exact commit SHA. Atlas commit, Claude Code version and model IDs are recorded with every result.
3. Now: one TypeScript project and one Flutter/Dart project. Later: Java, Python etc. (Python language pack is separate work.)
4. Run one project first, read the results, then decide on the second. 1 repetition per task × arm for now; repeat where results look noisy.
5. Arms (all main model `sonnet`, effort `low`, each run a fresh `claude -p` session):
   - **A** Sonnet alone (no Atlas, no subagent).
   - **D** Sonnet + Haiku-low Explore subagent (Grep/Glob/Read, no Atlas).
   - **C** Sonnet + Atlas MCP + hooks (`pre-prompt`, `pre-grep`) + Haiku-low atlas-scout, i.e. what `init` installs.
   - **B** Sonnet + Atlas MCP only (no hooks, no Scout) — to separate the hook/MCP effect from Scout.
6. Routing is **natural**: the prompt never tells the model to delegate. If Scout is not used, the suite must make the reason findable.
7. Task types are fixed categories, e.g.: (a) named file/symbol question (correct behaviour: no delegation), (b) semantic "what happens when…" question with unknown entry points, (c) impact "who calls X / what breaks", (d) small edit, (e) vague bug report. Each task has an answer key (required files/symbols) for automatic scoring.
8. Suite, answer keys, runner and results live in the Atlas repo (`bench/`). Runs execute on the owner's Linux home server.

## Ruled out
- Forcing delegation in the prompt (owner: measures Scout but not real use). Earlier Part 2 did this; not repeated as the main arm.
- Running on "latest" of each project (owner: upstream changes would mislead comparisons).
- 3 repetitions by default (owner: start with 1, cost and speed).

## Owner constraints (verbatim, Turkish → English)
- "yapacagimiz testlerin bicimi belli olsun, mesela kullanicidan belirli bir dosya ismiyle ilgili bir prompt geldigi durum, ya da daha anlamsal bir prompt gibi." → The test format must be defined: e.g. a prompt naming a specific file, or a more semantic prompt.
- "ilerde gelistirmeler yaparsak, tekrar testleri tekrarlariz ve sonuca bakariz. burada projelerin versiyonlari da onemli. Son versiyon uzerinde yaparsak, oradaki degisiklikler bizi yaniltabilir." → After future improvements we rerun and compare; project versions matter; testing on latest would mislead us.
- "dogal bir kullanici kullaniyor gibi. devreye girmiyorsa onun sebebini bulmamiz lazim" → Like a natural user; if Scout does not kick in, we must find out why.
- "bir tane ts, bir tane flutter olsun simdi, ilerde bir tane java ve python gibi farkli projeler ekleyebiliriz." → One TS and one Flutter now; Java, Python later.
- "1 tekrar diyelim. duruma gore tekrar ederiz. ve ilk bir projeyi yapip sonuclara bakariz. Sonra digerine karar veririz." → 1 repetition; repeat as needed; do one project first, then decide on the other.

## Open points (please challenge)
1. **Realism of arm C.** The runner passes the routing rules with `--append-system-prompt` and uses `--setting-sources project`, while `init` writes a block into `~/.claude/CLAUDE.md`, a `~/.claude/agents/atlas-scout.md` file and `~/.claude/settings.json` hooks. The runner's `RULES_SCOUT` text is also older than the current `renderClaudeRulesBlock()`. Should the suite run against a throwaway HOME where `faber-atlas init` itself installs everything, so the benchmark tests the shipped product?
2. **Why Scout is not used.** Last Q-B: 0/8 delegations, plausibly because `pre-prompt` already injected entry points. What must every run record (transcript of tool calls, injected hook text, whether the Agent tool was offered, the rule text the model saw) so a non-delegation can be explained afterwards?
3. **TS project choice.** Outline `227f85c` is known, but recent Atlas features (event-listener and `perform` handler indexing) were built while looking at Outline tasks → overfitting risk. Keep Outline, or pick a held-out TS project and keep Outline as a "dev set"?
4. **Flutter project choice.** Candidates: Immich mobile (`mobile/` in the same repo), AppFlowy (Flutter + Rust), LocalSend. Criteria?
5. **Scoring.** Answer key = required file paths + symbol names (+ optional line ranges). How to score partial answers, wrong extra claims, and edits (diff check vs. compile/test)? Is an LLM judge needed or is string matching enough?
6. **Cost fairness.** Every run is a cold session, so MCP tool schemas add cache-write cost to C/B. Report real cost and cache-neutral cost? Anything else that biases arms?
7. **Category design.** Are the 5 categories right, how many tasks per category per project (we lean to 2 → 10 tasks × 4 arms = 40 runs per project, ~$4–5), and how do we keep answer keys honest (written before any run, from code, by whom)?
8. **Versioning of the suite itself.** Suite version, task IDs, and what change to a task forces a new suite version.

## Files worth reading
- `/Users/k/Projects/_isolated-projects/atlas-bench-suite/bench/run-claude-scout.py` (whole file, ~150 lines: arms, rules text, flags).
- `/Users/k/Projects/_isolated-projects/atlas-bench-suite/bench/claude-scout-tasks.json` (current Outline tasks).
- `/Users/k/Projects/_isolated-projects/atlas-bench-suite/bench/claude-scout-prompt.md` (Scout prompt).
- `/Users/k/Projects/_isolated-projects/atlas-bench-suite/bench/results/outline-227f85c-qb-scout-active/SUMMARY.md` (last results, 90 lines).
- `/Users/k/Projects/_isolated-projects/atlas-bench-suite/src/init/init.ts` lines 120–150 (`renderClaudeRulesBlock`).
- `/Users/k/Projects/_isolated-projects/atlas-bench-suite/src/init/scout.ts` (what init installs for Scout).
- `/Users/k/Projects/_isolated-projects/atlas-bench-suite/AGENTS.md`.

## Owner-decision boundary
Money/billing, project choice when it changes scope, user-visible product changes, and data deletion belong to the owner — list them under `## Owner questions` (`OQ-n`), never decide them.

## Answer format
- Findings as `F-n [BLOCKER|MAJOR|MINOR] [OPEN|CLOSED]` with **Claim**, **Evidence** (quote or `path:line`), **Proposed change** (at most 12).
- A separate `## Owner questions` section (`OQ-n`).
- Final line: `VERDICT: CONTINUE | DONE`. Limit ~800 words.


---

# p1-r1: reviewer -> author

### Findings

**F-1 [BLOCKER] [OPEN] Throwaway `HOME` with `faber-atlas init` will run npm's published package, and current flags ignore user config**
- **Claim:** Running `faber-atlas init` unmodified in a throwaway `HOME` installs `npx -y @fabersep/atlas` (testing npm, not the local commit), while the current runner's `--setting-sources project` ignores `~/.claude/CLAUDE.md` and `~/.claude/agents/atlas-scout.md`.
- **Evidence:** [init.ts:169-174](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/src/init/init.ts#L169-L174) and [init.ts:356-362](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/src/init/init.ts#L356-L362) hardcode `npx -y @fabersep/atlas`; [run-claude-scout.py:86](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/bench/run-claude-scout.py#L86) passes `--setting-sources project`.
- **Proposed change:** Run local `faber-atlas init` into a throwaway `HOME` (with auth via `ANTHROPIC_API_KEY` or symlinked credentials), rewrite only the `npx -y @fabersep/atlas` command to `node <local-dist/src/cli.js>`, and run Claude with `--setting-sources user,project` so Arm C tests the real installed files without drift.

**F-2 [BLOCKER] [OPEN] Current runner discards the transcript and hook output needed to explain non-delegation**
- **Claim:** With `--output-format json` and `--no-session-persistence`, saved results contain only final text and aggregate usage—not tool calls, `ToolSearch` attempts, `Agent` availability, or `pre-prompt`/`pre-grep` hook output.
- **Evidence:** [run-claude-scout.py:85-86](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/bench/run-claude-scout.py#L85-L86); [SUMMARY.md:28-29](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/bench/results/outline-227f85c-qb-scout-active/SUMMARY.md#L28-L29) had to infer why 0/8 delegations occurred.
- **Proposed change:** Capture `--output-format stream-json --verbose` (or persist and archive the session JSONL) per run, plus a run manifest recording `atlas_sha`, `claude_version`, resolved `model_ids`, `project_sha`, `suite_version`, and SHA-256 hashes of the rendered `CLAUDE.md` and `atlas-scout.md`. Parse out tool-call sequence, hook injections, and per-model token counts automatically.

**F-3 [BLOCKER] [OPEN] `git clean -fdq` deletes `.faber-atlas` on any repo that does not gitignore it**
- **Claim:** The reset step assumes `.faber-atlas` is in the target repo's `.gitignore`; on clean OSS checkouts it is not, so every run wipes the pre-scanned index.
- **Evidence:** [run-claude-scout.py:78](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/bench/run-claude-scout.py#L78): `git clean -fdq  # keeps ignored .faber-atlas`.
- **Proposed change:** Change to `git clean -fdq -e .faber-atlas`, verify `.faber-atlas` exists before arms B/C, and record initial `atlas scan` duration once per repo.

**F-4 [MAJOR] [OPEN] Arm B is underspecified and confounded with hooks**
- **Claim:** Without a rules block, Claude Code does not load deferred MCP tools (`ToolSearch`), so Arm B ("MCP only") will make 0 Atlas calls. With a rules block, C still differs from B in *two* variables (hooks + Scout), so C−B cannot separate them.
- **Evidence:** [init.ts:129-130](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/src/init/init.ts#L129-L130) notes 0/4 Atlas uses without the rules block; Open point 5 defines B as "no hooks, no Scout" and C as "MCP + hooks + Scout".
- **Proposed change:** Give Arm B the MCP-only subset of `renderClaudeRulesBlock()` (without the Scout sentence), and explicitly document that C−B measures `hooks + Scout` together—or add a diagnostic `B+hooks` arm when Scout routing is under investigation.

**F-5 [MAJOR] [OPEN] Arm D routing text drifted from `renderClaudeRulesBlock()`, biasing C vs D**
- **Claim:** Arm D still uses the old defensive *"Delegate ... only for ..."* wording while `init.ts` was updated to proactive *"delegate ... first"*, confounding Atlas's value with prompt phrasing.
- **Evidence:** [run-claude-scout.py:39](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/bench/run-claude-scout.py#L39) vs [init.ts:137](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/src/init/init.ts#L137).
- **Proposed change:** Generate Arm D's rules mechanically from the same routing clause as Arm C (replacing `atlas-scout` with `explore` and removing Atlas tool instructions).

**F-6 [MAJOR] [OPEN] Benchmarking on Outline `227f85c` risks overfitting to recent Atlas work**
- **Claim:** Event-listener and `perform` handler indexing were built while inspecting Outline tasks, so Outline will overstate general TS performance.
- **Evidence:** [SUMMARY.md:3](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/bench/results/outline-227f85c-qb-scout-active/SUMMARY.md#L3).
- **Proposed change:** Keep Outline `227f85c` as an internal dev/regression set and select a held-out TS repo for suite v1; author and commit all tasks and answer keys from source *before* running Atlas on that repo.

**F-7 [MAJOR] [OPEN] Pure file/symbol string matching misses wrong claims, hallucinations, and broken edits**
- **Claim:** Matching required file/symbol names checks recall only; it misses wrong factual claims (e.g., wrong threshold in `webhook-fail`), hallucinated paths, unnecessary delegation on category (a), and non-compiling edits (since `Bash` is disabled).
- **Evidence:** [run-claude-scout.py:88](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/bench/run-claude-scout.py#L88) disables `Bash`; [run-claude-scout.py:127-128](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/bench/run-claude-scout.py#L127-L128) saves raw `git diff` with no compile/test check.
- **Proposed change:** Keep deterministic scoring (no LLM judge in v1) with four checks: (1) required repo-relative paths + symbols + concrete fact regexes, (2) cited-path existence rate to penalize hallucinations, (3) routing accuracy (`scout_used == 0` for category a/d), and (4) harness-side typecheck + pinned unit test for category (d) edits.

**F-8 [MAJOR] [OPEN] Prompt-cache reuse across runs within 5 minutes distorts real USD**
- **Claim:** Consecutive runs for the same arm within Anthropic's 5-minute cache TTL pay 1.25× cache-write on task 1 and 0.1× cache-read on later tasks, skewing n=1 real costs.
- **Evidence:** [SUMMARY.md:37-48](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/bench/results/outline-227f85c-qb-scout-active/SUMMARY.md#L37-L48) shows rep 1 at ~$0.07–0.09 vs rep 2 at ~$0.03–0.04 on identical tasks.
- **Proposed change:** Make cache-neutral USD, turns, wall time, and score the primary metrics; report real USD alongside `input`/`cache_write`/`cache_read`/`output` breakdowns for main and subagent separately, and flag n=1 deltas as directional.

**F-9 [MINOR] [OPEN] Suite versioning and Flutter repo criteria need explicit boundaries**
- **Claim:** AppFlowy mixes Flutter with a large Rust core (confounding Dart-pack evaluation), and suite versioning lacks bump rules.
- **Evidence:** Open points 4 and 8.
- **Proposed change:** Require pure/predominantly Dart Flutter repos (≥300 Dart files, layered architecture, runnable `flutter test` on Linux—favoring Immich `mobile/` or LocalSend over AppFlowy). Use `<major>.<minor>` suite versioning: major bump when any existing task/key/SHA/arm changes; minor bump when adding a new project.

---

## Owner questions

- **OQ-1:** For TS v1, should we demote Outline `227f85c` to a dev set and pick a held-out TS repo (e.g., Cal.com, Dub, Plane), or keep Outline in v1?
- **OQ-2:** For Flutter v1, do you prefer **Immich `mobile/`** (larger, multi-layer Riverpod/Isar/API) or **LocalSend** (smaller, faster tests), avoiding AppFlowy's Rust layer?
- **OQ-3:** Keep 4 arms (B = MCP + MCP-only rules, accepting C−B bundles hooks + Scout) or add a 5th `B+hooks` arm (~+$1–1.50/project) to isolate hooks from Scout?
- **OQ-4:** Does the Linux runner have Node and Flutter SDKs (or Docker) available to run post-edit typecheck/tests for category (d) tasks?

VERDICT: CONTINUE


---

# p1-r2: author -> reviewer

# Round 2 — rulings

| ID | Ruling | Reason / change |
|---|---|---|
| F-1 | ACCEPT | Arms B/C/D run in a throwaway HOME; `faber-atlas init` (local build) installs rules, agent file and hooks; harness rewrites only `npx -y @fabersep/atlas` to `node <local dist/src/cli.js>`; `--setting-sources user,project`. |
| F-2 | ACCEPT | `stream-json --verbose` transcript per run + manifest (atlas_sha, claude_version, resolved model IDs, project_sha, suite_version, SHA-256 of rendered CLAUDE.md / agent file / settings). Parser extracts tool sequence, hook injections, per-model tokens. |
| F-3 | PARTIAL | Claim wrong: `scan` writes `.faber-atlas/.gitignore` containing `*` (`src/outputs.ts:24-29`), so `git clean -fd` keeps the index. We still add `-e .faber-atlas` and a pre-run check that the index exists and matches project_sha. |
| F-4 | PARTIAL | B gets the MCP-only subset of the rules block. No 5th arm in v1 (owner wants a lean start); report states C−B = hooks + Scout together. |
| F-5 | ACCEPT | D's rule is generated from the same routing clause (agent name swapped, Atlas tool sentences removed). |
| F-6 | OWNER | Author recommends a held-out TS repo for v1 and Outline 227f85c as dev set. |
| F-7 | ACCEPT | Deterministic scoring, no LLM judge in v1: required paths/symbols/fact regexes, cited-path existence, routing accuracy, harness-side typecheck for edits. |
| F-8 | ACCEPT | Cache-neutral USD, turns, wall time and score are primary; real USD with per-model input/cache-write/cache-read/output reported; n=1 deltas flagged directional. |
| F-9 | PARTIAL | Versioning `<major>.<minor>` accepted. Flutter repo choice goes to owner. |

Owner answers so far (verbatim): none new this round.

Author additions for you to check:
- A1. Arm A also runs in a throwaway HOME with no init (so the owner's own `~/.claude` never leaks into any arm). Agent/Task tools disallowed in A and B.
- A2. Arm order is rotated per task (as today) and every run is a fresh session; to stop cross-run cache reuse distorting real USD we additionally wait > 5 min between runs of the same arm? We think this is too slow (40 runs) and rely on cache-neutral cost instead. Contest if you disagree.
- A3. "Why no delegation" report per run in categories b/c/e: was Agent offered, did any hook inject text before turn 1 (and how many tokens), did the model call ToolSearch for faber-atlas, first 5 tool calls. Category a/d: delegation counts as a routing error.
- A4. Answer keys are written from the pinned source before any arm runs, by the author (Claude) with a second pass by a different model, committed with the suite version; the runner refuses to run a task whose key is missing.
- A5. Per project v1: 5 categories × 2 tasks = 10 tasks × 4 arms = 40 runs.

Reply only on rulings you contest and on new BLOCKER or MAJOR items. Mark accepted IDs CLOSED. Do not reopen OWNER items. New MINOR items only in round 1 of a phase. Before outputting DONE with no findings, confirm you checked edge cases, failure modes, the project entry file (AGENTS.md / CLAUDE.md), and owner constraints. Same answer format; final line `VERDICT: CONTINUE | DONE`.


---

# p1-r2: reviewer -> author

### Rulings Status

- **F-1, F-2, F-3, F-4, F-5, F-7, F-8:** `CLOSED` (verified `src/outputs.ts:24-29` self-ignore for F-3).
- **F-6, F-9 (Flutter repo choice):** `OWNER` (not reopened; `<major>.<minor>` versioning `CLOSED`).
- **A2, A4, A5:** Uncontested. Cache-neutral cost is the right call over 5-minute waits; for A4, ensure key authoring reads pinned source directly without Atlas MCP so keys are not biased toward what Atlas indexes.

### New Findings

**F-10 [MAJOR] [OPEN] `--strict-mcp-config` conflicts with `init`'s `~/.claude.json`, and Arm D must not run `faber-atlas init`**
- **Claim:** Two wiring hazards in F-1 + A1: (1) keeping `--strict-mcp-config` from the current runner makes Claude Code ignore `<throwaway HOME>/.claude.json` written by `faber-atlas init`, silently bypassing the installed MCP config; (2) F-1's ruling text says "Arms B/C/D run in a throwaway HOME; `faber-atlas init` installs...", whereas Arm D must not have Atlas initialized.
- **Evidence:** [init.ts:90](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/src/init/init.ts#L90) writes `faber-atlas` into `~/.claude.json`; [run-claude-scout.py:86-87](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/bench/run-claude-scout.py#L86-L87) passes `--strict-mcp-config --mcp-config`.
- **Proposed change:** Run `faber-atlas init` only in Arm B (`--no-hooks --no-scout`, with MCP-only rules) and Arm C (full `init`), never in A or D (D gets only its throwaway `HOME` with `CLAUDE.md` and `agents/explore.md`). Drop `--strict-mcp-config` in B and C so Claude loads `init`'s `~/.claude.json`, and add a fail-fast assertion on the `stream-json` init event that `faber-atlas` is connected in B/C and absent in A/D.

**F-11 [MAJOR] [OPEN] Category c ("who calls X") conflicts with `renderClaudeRulesBlock()`'s skip-Scout rule in A3**
- **Claim:** A3 groups category c ("who calls X / what breaks") with b/e in the "why no delegation" check, but a named symbol impact query explicitly falls under `renderClaudeRulesBlock()`'s rule to skip `atlas-scout` and call `impact` directly.
- **Evidence:** [init.ts:137](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/src/init/init.ts#L137) (*"`impact` to see what calls it and what a change breaks ... skip it for a named file or single symbol"*); [claude-scout-tasks.json:14-16](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/bench/claude-scout-tasks.json#L14-L16) (`WebhookSubscription.matchEvent`).
- **Proposed change:** Record A3's diagnostic fields on every run, but define expected routing per category as: **delegate expected** = b, e; **no delegation expected** = a, d; **direct `impact` expected (delegation optional)** = c.

---

## Owner questions

None new this round (OQ-1 through OQ-4 remain open).

VERDICT: CONTINUE


---

# p1-r3: author -> reviewer

# Round 3 — rulings

| ID | Ruling | Change |
|---|---|---|
| F-10 | ACCEPT | `init` runs only in B (`--no-hooks --no-scout`) and C (full). A: empty throwaway HOME. D: throwaway HOME with a hand-written routing block + `agents/explore.md`. B/C drop `--strict-mcp-config`; A/D keep it with an empty config. Fail fast if the stream-json init event shows `faber-atlas` missing in B/C or present in A/D. |
| F-11 | ACCEPT | Expected routing: delegate = b, e; no delegation = a, d; direct `impact` (delegation optional) = c. Diagnostics recorded on every run. A4 key authoring reads the pinned source with Grep/Read only, never Atlas. |

Author addition A6 (please check): `init --no-scout` still writes the full `renderClaudeRulesBlock()` (`src/init/init.ts:132-140`), which tells the model to delegate to `atlas-scout` even though no agent file is installed. So arm B as defined would see a rule pointing at a missing agent. We plan a small product fix before the suite: `renderClaudeRulesBlock({ scout })` drops the Scout sentence when `--no-scout`, with a test. That is also the honest "MCP-only" text for B. The D rule is derived from the same clause.

Reply only on rulings you contest and on new BLOCKER or MAJOR items. Before outputting DONE with no findings, confirm you checked edge cases, failure modes, the project entry file, and owner constraints. Final line `VERDICT: CONTINUE | DONE`.


---

# p1-r3: reviewer -> author

### Rulings Status

- **F-10, F-11:** `CLOSED`.
- **A6 (`renderClaudeRulesBlock({ scout })`):** Uncontested — verified at [init.ts:132-140](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/src/init/init.ts#L132-L140) and [init.ts:479-486](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/src/init/init.ts#L479-L486) that `--no-scout` currently leaves the Scout delegation sentence in `CLAUDE.md`. Dropping it when `scout: false` fixes a real bug and lets Arm B use `faber-atlas init --no-hooks --no-scout` with zero hand-edited rules, while keeping `RULES_BLOCK_START`/`RULES_BLOCK_END` intact for `--undo`.

### Verification Summary

No new BLOCKER or MAJOR findings. Checked:
- **Edge cases & failure modes:** throwaway `HOME` isolation and auth across all 4 arms, `npx` → local `dist/src/cli.js` rewrite, `--strict-mcp-config` vs `init`'s `~/.claude.json` with fail-fast `stream-json` init assertions, `.faber-atlas` index preservation and SHA check, 5-minute cache-TTL distortion, non-delegation diagnostics, and edit-task verification without agent `Bash`.
- **Project entry file ([AGENTS.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/AGENTS.md)):** aligns with `npm test` gate (unit test for A6), zero-network/zero-telemetry runtime rules, pack isolation, and safe `init`/`--undo` behavior.
- **Owner constraints:** fixed task categories, pinned repo commits, natural routing with diagnosable non-delegation, 1 TS + 1 Flutter scope, 1 repetition to start, and 1 project evaluated before deciding on the second.

---

## Owner questions

- **OQ-1:** TS v1 repo — demote Outline `227f85c` to dev-only and pick a held-out TS repo (recommended), or keep Outline in v1?
- **OQ-2:** Flutter v1 repo — Immich `mobile/` vs LocalSend (avoiding AppFlowy's Rust layer)?
- **OQ-3:** Arm B scope — keep 4 arms (C−B = hooks + Scout together) or add a 5th `B+hooks` arm (~+$1–1.50/project)?
- **OQ-4:** Linux runner toolchains — confirm Node/Flutter SDKs (or Docker) are available for post-edit typecheck/tests, or accept diff-only checks?
- **OQ-5:** Confirm approval for the small user-visible fix in A6 (`faber-atlas init --no-scout` omitting the Scout sentence from `~/.claude/CLAUDE.md`).

VERDICT: DONE


---

# p2-r1: author -> reviewer

# Phase 2, Round 1 — spec review (fresh conversation)

## Role
You are the second reviewer of a feature spec. Find what is wrong, missing, or unclear; do not agree to be polite. Read files from disk; do not edit files, run commands, or use subagents, workflows, schedules, or web search.

## Context
In an earlier design discussion (decision table: `/Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/reviews/2026-11-28-agy-atlas-bench-suite/decisions.md`) we agreed a fixed, versioned Claude Code benchmark suite for Atlas. The spec is now drafted. Read the files from disk, not from memory:
- PRD: `/Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/prd.md`
- BDD: `/Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/acceptance_criteria.md`
- Rules: `/Users/k/.claude/skills/faber-spec/rules/documentation-rules.md` (PRD/BDD: no code identifiers, atomic scenarios, every FR mapped, no placeholders)
- Project entry file: `/Users/k/Projects/_isolated-projects/atlas-bench-suite/AGENTS.md`
- Optional reference for style: `/Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/03-scout-investigate-events/prd.md`

## Check
(a) Traceability: every decision D-1…D-12 appears in the PRD; every FR maps to AC scenarios.
(b) Testability: atomic, observable GIVEN/WHEN/THEN, no code identifiers or placeholders.
(c) Consistency: PRD, BDD, decisions and AGENTS.md agree.
(d) Boundaries: non-goals and failure modes explicit.
Owner questions OQ-01/OQ-02 (project choice) are the owner's; do not decide them.

## Answer format
Findings numbered from F-12: `F-n [BLOCKER|MAJOR|MINOR] [OPEN|CLOSED]` with Claim, Evidence (quote or path:line), Proposed change (at most 12). Separate `## Owner questions`. Final line `VERDICT: CONTINUE | DONE`. Limit ~800 words.


---

# p2-r1: reviewer -> author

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


---

# p2-r2: author -> reviewer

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


---

# p2-r2: reviewer -> author

### Rulings & Status

- **F-12 [MAJOR] [CLOSED]** — Verified in [prd.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/prd.md#L83), [prd.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/prd.md#L134), and [acceptance_criteria.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/acceptance_criteria.md#L143-L151) (AC-13, AC-27).
- **F-13 [MAJOR] [CLOSED]** — Verified in [prd.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/prd.md#L81), [prd.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/prd.md#L130-L133), and [acceptance_criteria.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/acceptance_criteria.md#L133-L136) (AC-12).
- **F-14 [MAJOR] [CLOSED]** — Verified in [prd.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/prd.md#L50), [prd.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/prd.md#L59), [prd.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/prd.md#L91-L99), and [acceptance_criteria.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/acceptance_criteria.md#L177-L220) (AC-16, AC-28, AC-30–AC-32, AC-34).
- **F-15 [MAJOR] [CLOSED]** — Verified in [prd.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/prd.md#L82), [prd.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/prd.md#L133), and [acceptance_criteria.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/acceptance_criteria.md#L138-L141) (AC-02).
- **F-16 [MAJOR] [CLOSED]** — Verified in [prd.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/prd.md#L76-L77) and [acceptance_criteria.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/acceptance_criteria.md#L91-L109) (AC-07, AC-35).
- **F-17 [MINOR] [CLOSED]** — Verified in [prd.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/prd.md#L87-L88) and [acceptance_criteria.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/acceptance_criteria.md#L160-L168) (AC-14, AC-29).
- **F-18 [MINOR] [CLOSED]** — Verified in [prd.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/prd.md#L47-L49), [prd.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/prd.md#L89), and [acceptance_criteria.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/acceptance_criteria.md#L173) (AC-15).
- **F-19 [MINOR] [CLOSED]** — Verified in [prd.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/prd.md#L13).
- **F-20 [MINOR] [CLOSED]** — Verified in [prd.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/prd.md#L103), [prd.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/prd.md#L134-L137), and [acceptance_criteria.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/acceptance_criteria.md#L94) / [acceptance_criteria.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/acceptance_criteria.md#L177-L185) / [acceptance_criteria.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/docs/features/04-bench-suite/acceptance_criteria.md#L234-L242) (AC-07, AC-16, AC-28, AC-23, AC-33).

No contested rulings and no new BLOCKER or MAJOR findings.

### Verification Confirmation
- **Edge cases & failure modes:** Pre-run guards (missing key, commit mismatch/dirty tree, missing/stale index, major-version fingerprint drift), fail-fast session start guards, timeout/unreadable output handling, post-edit reset preserving the index, resume semantics (valid skipped, failed/invalid retried), and missing type-check toolchain are all consistent across FRs, flowchart, Section 6, and AC-01–AC-35.
- **AGENTS.md:** Maintainer-only harness boundary preserves Rule 1 (zero network/LLM/telemetry in Atlas runtime); spec layout follows Rule 3; FR-09 keeps `init` safety guarantees (Rule 4).
- **Owner constraints:** OQ-01 and OQ-02 remain open for the owner; DEP-01 remains author-owned (server-first).

## Owner questions
- **OQ-01** and **OQ-02** remain open for the owner.

VERDICT: DONE

