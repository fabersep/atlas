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
